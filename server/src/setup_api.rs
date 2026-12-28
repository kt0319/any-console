//! ブラウザの初回設定が使う API（`/setup/*`）。処理の本体は `setup_tasks.rs` と `tailscale.rs`。
//!
//! 「設定済み」の印は保存せず、`GET /setup/status` が実際の状態から返す（ADR 43）。

use std::path::PathBuf;
use std::sync::Arc;

use axum::extract::State;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::RequireAuth;
use crate::errors::{bad_request, server_error, ApiError};
use crate::state::AppState;
use crate::subprocess::{resolve_tailscale_bin, which};
use crate::system_info::detect_full_disk_access;
use crate::tailscale::{self, Published};
use crate::tmux::{connect_bind_host, resolve_effective_bind};
use crate::util::{JsonBody, IS_MACOS};
use crate::{jobs_common, setup_tasks};

const MAX_WORKSPACE_PATHS: usize = 200;

/// GET /setup/status
pub async fn status(State(state): State<Arc<AppState>>, _auth: RequireAuth) -> Json<Value> {
    let jobs = jobs_common::load_common_jobs_data(&state);
    let agents: Vec<Value> = setup_tasks::AGENT_COMMANDS
        .iter()
        .map(|command| {
            let job = setup_tasks::find_job_by_command(&jobs, command).map(|key| &jobs[key]);
            json!({
                "command": command,
                "label": setup_tasks::agent_label(command),
                "detected": which(command).is_some(),
                "registered": job.is_some(),
                "default": job.is_some_and(|j| j["default"] == true),
            })
        })
        .collect();
    let settings_path = setup_tasks::claude_settings_path();
    let hooks_installed = settings_path
        .as_deref()
        .is_some_and(|path| setup_tasks::claude_hooks_installed(&state.paths.project_root, path));
    let mut body = json!({
        "workspaces": { "registered": state.config.list_workspace_entries().len() },
        "agents": agents,
        "claude_hooks": { "installed": hooks_installed, "settings_path": settings_path },
        "tailscale": tailscale_status(resolve_effective_bind(&state.config).1).await,
    });
    if let Some(granted) = detect_full_disk_access() {
        body["full_disk_access"] = json!(granted);
    }
    Json(body)
}

/// `suggested_https_port` は、他の公開を置き換えずに使える入口。空きが無い・状態を読めないときは null。
async fn tailscale_status(port: u16) -> Value {
    if resolve_tailscale_bin().is_none() {
        return json!({ "installed": false });
    }
    let (hostname, config) = tokio::join!(tailscale::hostname(), tailscale::serve_config());
    let suggested = config.as_ref().and_then(|config| {
        tailscale::SERVE_FRONT_PORTS
            .iter()
            .find(|front| !tailscale::front_port_in_use(config, **front))
    });
    json!({
        "installed": true,
        "hostname": hostname,
        "serve_url": config.as_ref().and_then(|c| tailscale::pick_serve_url(c, port)),
        "suggested_https_port": suggested,
    })
}

/// GET /setup/repositories
///
/// macOS では、許可ダイアログを出さないよう、フルディスクアクセスが無い間は保護フォルダを探さない。
pub async fn repositories(
    State(state): State<Arc<AppState>>,
    _auth: RequireAuth,
) -> Result<Json<Value>, ApiError> {
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .ok_or_else(|| server_error("HOME is not set"))?;
    let skipped: &'static [&'static str] = if IS_MACOS && detect_full_disk_access() != Some(true) {
        setup_tasks::MACOS_PROTECTED_DIRS
    } else {
        &[]
    };
    let found =
        tokio::task::spawn_blocking(move || setup_tasks::discover_git_repos(&home, skipped))
            .await
            .map_err(|e| server_error(format!("Repository scan failed: {e}")))?;
    let registered = crate::git_utils::registered_paths_by_resolved(&state.config);
    let repositories: Vec<Value> = found
        .into_iter()
        .map(|path| {
            json!({
                "name": path.rsplit('/').next().unwrap_or_default(),
                "path": path,
                "registered": registered.contains_key(&path),
            })
        })
        .collect();
    Ok(Json(json!({
        "repositories": repositories,
        "skipped_folders": skipped,
    })))
}

#[derive(Deserialize)]
pub struct WorkspacesBody {
    pub paths: Vec<String>,
}

/// POST /setup/workspaces
pub async fn add_workspaces(
    State(state): State<Arc<AppState>>,
    _auth: RequireAuth,
    JsonBody(body): JsonBody<WorkspacesBody>,
) -> Result<Json<Value>, ApiError> {
    if body.paths.len() > MAX_WORKSPACE_PATHS {
        return Err(bad_request(format!(
            "paths must have at most {MAX_WORKSPACE_PATHS} entries"
        )));
    }
    let added = setup_tasks::register_workspaces(&state.config, &body.paths)?;
    if !added.is_empty() {
        crate::git_watch::notify_workspaces_changed(&state);
        tracing::info!("setup registered workspaces count={}", added.len());
    }
    Ok(Json(json!({ "added": added })))
}

#[derive(Deserialize)]
pub struct AgentsBody {
    pub commands: Vec<String>,
    /// 既定のジョブにする command。無ければ既定は変えない。
    #[serde(default)]
    pub default: Option<String>,
}

/// POST /setup/agents
pub async fn add_agents(
    State(state): State<Arc<AppState>>,
    _auth: RequireAuth,
    JsonBody(body): JsonBody<AgentsBody>,
) -> Result<Json<Value>, ApiError> {
    if let Some(unknown) = body
        .commands
        .iter()
        .find(|c| !setup_tasks::AGENT_COMMANDS.contains(&c.as_str()))
    {
        return Err(bad_request(format!("Unknown agent: {unknown}")));
    }
    let mut added = Vec::new();
    jobs_common::update_common_jobs(&state.config, |jobs| {
        added = setup_tasks::add_agent_jobs(jobs, &body.commands);
        if let Some(command) = body.default.as_deref() {
            setup_tasks::set_default_agent(jobs, command)?;
        }
        Ok(())
    })?;
    state.jobs_cache.invalidate_all();
    Ok(Json(json!({ "added": added })))
}

/// POST /setup/claude-hooks
pub async fn install_claude_hooks(
    State(state): State<Arc<AppState>>,
    _auth: RequireAuth,
) -> Result<Json<Value>, ApiError> {
    let settings_path =
        setup_tasks::claude_settings_path().ok_or_else(|| server_error("HOME is not set"))?;
    let result = setup_tasks::install_claude_hooks(&state.paths.project_root, &settings_path)
        .map_err(server_error)?;
    if result.changed() {
        tracing::info!("setup installed claude hooks");
    }
    Ok(Json(json!({
        "changed": result.changed(),
        "settings_path": settings_path,
    })))
}

#[derive(Deserialize)]
pub struct TailscaleServeBody {
    pub https_port: u16,
}

/// POST /setup/tailscale-serve
pub async fn tailscale_serve(
    State(state): State<Arc<AppState>>,
    _auth: RequireAuth,
    JsonBody(body): JsonBody<TailscaleServeBody>,
) -> Result<Json<Value>, ApiError> {
    let (host, port) = resolve_effective_bind(&state.config);
    // Serve の転送先は 127.0.0.1 なので、特定のアドレスだけで待ち受けていると届かない。
    if !matches!(connect_bind_host(&host).as_str(), "127.0.0.1" | "localhost") {
        return Err(bad_request(format!(
            "any-console listens only on {host}, which Tailscale Serve cannot reach"
        ))
        .with_code("setup.bindNotLoopback", json!({ "host": host })));
    }
    Ok(Json(
        match tailscale::publish(body.https_port, port).await? {
            Published::Url(url) => json!({ "status": "published", "url": url }),
            Published::ConsentRequired(url) => {
                json!({ "status": "consent_required", "consent_url": url })
            }
        },
    ))
}

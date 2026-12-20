//! `manager` スコープのトークン向け API（開いているタブの状態取得とキー送信）。
//! 起動は `POST /dispatch`（direct と同じ制限）。
//!
//! 任意の文字を送れるため、範囲内のワークスペースではシェルへの入力と同等の権限になる。
//! 同じマシンからの直接接続に限り、`allowed_workspaces` の外は見えず送れず、
//! 送った内容はすべてログに残す（ADR 36 / ADR 37）。

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, FromRequestParts, Path, State};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::{bearer_from_headers, DirectTokenLimits, API_TOKEN_SCOPE_MANAGER};
use crate::dispatch::workspace_allowed;
use crate::errors::{bad_request, forbidden, not_found, server_error, unauthorized, ApiError};
use crate::state::AppState;
use crate::util::JsonBody;

const MAX_TEXT_LENGTH: usize = 2000;
const MAX_KEY_LENGTH: usize = 20;
const LOGGED_TEXT_LENGTH: usize = 200;

/// 認証済みの manager トークン。
pub struct RequireManager {
    name: String,
    limits: DirectTokenLimits,
}

impl RequireManager {
    /// `allowed_workspaces` が無ければ全セッション、あれば属するワークスペースが
    /// 範囲内のものだけ（ワークスペースの無いセッションは範囲外）。
    fn allows_session(&self, state: &AppState, session: &Value) -> bool {
        let Some(allowed) = &self.limits.allowed_workspaces else {
            return true;
        };
        ["workspace", "worktree_base"]
            .iter()
            .filter_map(|key| session[*key].as_str())
            .any(|name| workspace_allowed(state, name, allowed))
    }
}

/// 同じマシンからの直接接続か。Tailscale Serve などのリバースプロキシ経由も接続元は
/// loopback になるため、Host と転送ヘッダも確かめる。
pub(crate) fn is_direct_local(
    peer: Option<SocketAddr>,
    uri: &http::Uri,
    headers: &http::HeaderMap,
) -> bool {
    let local_peer = peer.is_some_and(|p| p.ip().to_canonical().is_loopback());
    // HTTP/2 には Host ヘッダが無く、宛先は URI 側に入る。
    let local_host = headers
        .get(http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .or_else(|| uri.authority().map(http::uri::Authority::as_str))
        .map(|host| match host.rsplit_once(':') {
            Some((name, port)) if port.chars().all(|c| c.is_ascii_digit()) => name,
            _ => host,
        })
        .is_some_and(|host| matches!(host, "127.0.0.1" | "localhost" | "[::1]"));
    let forwarded = ["forwarded", "x-forwarded-for", "x-forwarded-host"]
        .iter()
        .any(|name| headers.contains_key(*name));
    local_peer && local_host && !forwarded
}

impl FromRequestParts<Arc<AppState>> for RequireManager {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut http::request::Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|c| c.0);
        if !is_direct_local(peer, &parts.uri, &parts.headers) {
            return Err(ApiError::new(
                http::StatusCode::FORBIDDEN,
                "Manager tokens are only available from this machine",
            ));
        }
        let entry = state
            .auth
            .verify_and_touch_api_token(bearer_from_headers(&parts.headers))
            .filter(|e| e.get("scope").and_then(Value::as_str) == Some(API_TOKEN_SCOPE_MANAGER))
            .ok_or_else(|| unauthorized("Invalid token"))?;
        let name = entry.get("name").and_then(Value::as_str).unwrap_or("");
        Ok(RequireManager {
            name: name.to_string(),
            limits: DirectTokenLimits::from_entry(&entry),
        })
    }
}

pub async fn list_sessions(
    State(state): State<Arc<AppState>>,
    auth: RequireManager,
) -> Result<Json<Value>, ApiError> {
    let sessions = crate::terminal::session_entries(&state).await?;
    let states = crate::agent_watch::collect_states_on_demand(&state).await;
    let items: Vec<Value> = sessions
        .iter()
        .filter(|s| s["detached"] != json!(true))
        .filter(|s| auth.allows_session(&state, s))
        .map(|s| {
            let id = s["session_id"].as_str().unwrap_or_default();
            json!({
                "id": id,
                "workspace": s["workspace"],
                "job": if s["job_label"].is_null() { &s["job_name"] } else { &s["job_label"] },
                "state": states.get(id),
            })
        })
        .collect();
    Ok(Json(json!({ "sessions": items })))
}

#[derive(Deserialize)]
pub struct KeysRequest {
    /// そのまま入力する文字列。
    #[serde(default)]
    text: Option<String>,
    /// `Enter` `Escape` `C-c` などの tmux のキー名。
    #[serde(default)]
    key: Option<String>,
    /// `text` の後に Enter を送る。
    #[serde(default)]
    enter: bool,
}

fn is_key_name(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_KEY_LENGTH
        && !key.starts_with('-')
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

pub async fn send_keys(
    State(state): State<Arc<AppState>>,
    Path(session_id): Path<String>,
    auth: RequireManager,
    JsonBody(body): JsonBody<KeysRequest>,
) -> Result<Json<Value>, ApiError> {
    let ids = crate::tmux::list_session_ids(&state.paths.tmux_prefix)
        .await
        .ok_or_else(|| server_error("Failed to list tmux sessions"))?;
    if !ids.contains(&session_id) {
        return Err(not_found("Session not found"));
    }
    let sessions = crate::terminal::session_entries(&state).await?;
    let in_scope = sessions
        .iter()
        .find(|s| s["session_id"].as_str() == Some(session_id.as_str()))
        .is_some_and(|s| auth.allows_session(&state, s));
    if !in_scope {
        return Err(forbidden(
            "This token is not allowed to send keys to this session",
        ));
    }
    let tmux_name = state.paths.tmux_session_name(&session_id);
    let (sent, logged) = match (&body.text, &body.key) {
        (Some(text), None) if !text.is_empty() && text.chars().count() <= MAX_TEXT_LENGTH => {
            let shown: String = text.chars().take(LOGGED_TEXT_LENGTH).collect();
            (
                crate::tmux::send_literal_to_tmux(&tmux_name, text, body.enter).await,
                format!("text={shown:?} enter={}", body.enter),
            )
        }
        (None, Some(key)) if is_key_name(key) && !body.enter => (
            crate::tmux::send_key_to_tmux(&tmux_name, key).await,
            format!("key={key}"),
        ),
        _ => return Err(bad_request("Specify either text or key")),
    };
    let token_name = &auth.name;
    tracing::info!("manager keys token={token_name:?} session={session_id} {logged} ok={sent}");
    if !sent {
        return Err(server_error("Failed to send keys"));
    }
    Ok(Json(json!({"status": "ok"})))
}

pub const WORKSPACE_GUIDE_FILE_NAME: &str = "AGENTS.md";

/// 作成先ディレクトリと、この any-console の接続先・設定ファイルの場所を埋めた `AGENTS.md` の本文。
pub fn render_workspace_guide(
    paths: &crate::paths::Paths,
    workspace_dir: &std::path::Path,
    url: &str,
) -> String {
    let display = |p: &std::path::Path| p.to_string_lossy().into_owned();
    WORKSPACE_GUIDE_TEMPLATE
        .replace("@WORKSPACE_DIR@", &display(workspace_dir))
        .replace("@URL@", url)
        .replace("@CONFIG_FILE@", &display(&paths.config_file))
        .replace("@DATA_DIR@", &display(&paths.data_dir))
        .replace("@PROJECT_ROOT@", &display(&paths.project_root))
}

/// 管理ワークスペースの追加で、管理ワークスペースのディレクトリへ置く `AGENTS.md`（無い時だけ）の雛形。
/// トークンの値は含めず、`.env` を読むよう案内する。`@NAME@` は `render_workspace_guide` が埋める。
const WORKSPACE_GUIDE_TEMPLATE: &str = r#"# AGENTS.md

This directory is the workspace of an any-console manager ("Manage workspaces"). An agent running here drives the work of the allowed workspaces through the any-console API.

## Connection

`.env` holds the address and the token (do not commit it; never print the value or put it in logs or commit messages).

```bash
set -a; . ./.env; set +a
```

- `ANY_CONSOLE_URL`: the any-console address (loopback on this machine)
- `ANY_CONSOLE_TOKEN`: a token with the `manager` scope. Send it as `Authorization: Bearer`

## Environment

- This directory: `@WORKSPACE_DIR@`
- any-console address: `@URL@`
- Config file: `@CONFIG_FILE@` (workspaces, jobs, and settings). Read it to see what exists; change settings through the any-console UI or API, not by editing the file.
- Data directory: `@DATA_DIR@` (runtime state). It holds secrets such as `auth.json`: never read, print, or copy them.
- Install directory: `@PROJECT_ROOT@` (contains `agent_manifests/`, the agent definitions).

## What you can do

Only inside the token's `allowed_workspaces`. Anything outside returns 403.

```bash
# Open tabs and their state (working / blocked / idle)
curl -s "$ANY_CONSOLE_URL/manager/sessions" -H "Authorization: Bearer $ANY_CONSOLE_TOKEN"

# Send text to a tab (type text without a newline, then confirm with enter)
curl -s -X POST "$ANY_CONSOLE_URL/manager/sessions/<id>/keys" \
  -H "Authorization: Bearer $ANY_CONSOLE_TOKEN" -H "Content-Type: application/json" \
  -d '{"text": "continue", "enter": true}'

# Start a new agent job in a workspace (a worktree is required)
curl -s -X POST "$ANY_CONSOLE_URL/dispatch" \
  -H "Authorization: Bearer $ANY_CONSOLE_TOKEN" -H "Content-Type: application/json" \
  -d '{"workspace": "<name>", "worktree": "<worktree>", "job": "<job>", "text": "<instruction>"}'
```

## How to work

- Split the requested work into one job per workspace and start them.
- Check `/manager/sessions` regularly. `blocked` means a person has to decide: report it instead of approving on your own.
- Do not start destructive operations (deletion, force push, production changes) unless you are told to.
"#;

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> http::HeaderMap {
        pairs
            .iter()
            .map(|(k, v)| (http::HeaderName::from_static(k), v.parse().unwrap()))
            .collect()
    }

    #[test]
    fn only_direct_local_connections_are_accepted() {
        let local: SocketAddr = "127.0.0.1:5000".parse().unwrap();
        let lan: SocketAddr = "192.168.1.5:5000".parse().unwrap();
        let path: http::Uri = "/manager/sessions".parse().unwrap();
        let h2: http::Uri = "https://localhost:8888/manager/sessions".parse().unwrap();
        assert!(is_direct_local(Some(local), &h2, &headers(&[])));
        assert!(!is_direct_local(Some(local), &path, &headers(&[])));
        for host in ["127.0.0.1:8888", "localhost", "[::1]:8888"] {
            assert!(is_direct_local(
                Some(local),
                &path,
                &headers(&[("host", host)])
            ));
        }
        let ok = headers(&[("host", "localhost:8888")]);
        assert!(!is_direct_local(Some(lan), &path, &ok));
        assert!(!is_direct_local(None, &path, &ok));
        assert!(!is_direct_local(
            Some(local),
            &path,
            &headers(&[("host", "mini.example.ts.net")])
        ));
        assert!(!is_direct_local(
            Some(local),
            &path,
            &headers(&[("host", "localhost"), ("x-forwarded-for", "100.64.0.1")])
        ));
    }

    #[test]
    fn key_names_cannot_be_options() {
        assert!(is_key_name("Escape") && is_key_name("C-c"));
        for key in ["", "-X", "a b", "Enter;ls"] {
            assert!(!is_key_name(key), "{key:?}");
        }
    }
}

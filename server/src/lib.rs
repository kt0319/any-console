//! any-console Rust バックエンド（全ルートをネイティブ実装）。
//!
//! バイナリ（main.rs）と統合テストが共有するライブラリ部。

pub mod activity;
pub mod agent_hooks;
pub mod agent_watch;
pub mod auth;
pub mod cert_expiry;
pub mod cli;
pub mod config;
pub mod config_migrations;
pub mod config_schema;
pub mod devices;
pub mod dispatch;
pub mod docker;
pub mod errors;
pub mod fallback;
pub mod foreground;
pub mod git_branches;
pub mod git_diff;
pub mod git_files;
pub mod git_helpers;
pub mod git_history;
pub mod git_info;
pub mod git_lock;
pub mod git_utils;
pub mod git_watch;
pub mod git_worktree;
pub mod github;
pub mod github_watch;
pub mod groups;
pub mod icons;
pub mod job_match;
pub mod job_runner;
pub mod jobs;
pub mod jobs_common;
pub mod json_store;
pub mod logging;
pub mod manifest_update;
pub mod middleware;
pub mod pairing;
pub mod paths;
pub mod port_scan;
pub mod preview;
pub mod preview_tls;
pub mod pty;
pub mod push;
pub mod rate_limit;
pub mod rlimit;
pub mod screen_manifest;
pub mod screen_regions;
pub mod session_autotag;
pub mod session_watch;
pub mod settings;
pub mod setup_api;
pub mod setup_link;
pub mod setup_tasks;
pub mod state;
pub mod static_files;
pub mod status_stream;
pub mod subprocess;
pub mod system;
pub mod system_info;
pub mod system_update;
pub mod tailscale;
pub mod terminal;
pub mod terminal_session;
pub mod tmux;
#[cfg(test)]
mod tmux_test_isolation;
pub mod upload_file;
pub mod upload_image;
pub mod util;
pub mod workspaces;

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::Router;

use crate::state::AppState;

async fn index(State(state): State<Arc<AppState>>) -> Response {
    match &state.static_ctx {
        Some(ctx) => ctx.serve_index(),
        // dist 未ビルド時はフォールバック（= 404）へ落とす
        None => serve_static_or_404(state, "/").await,
    }
}

async fn sw_js(State(state): State<Arc<AppState>>) -> Response {
    match &state.static_ctx {
        Some(ctx) => ctx.serve_sw(),
        None => serve_static_or_404(state, "/sw.js").await,
    }
}

/// ハンドラ内からフォールバック（静的ファイル → 404）へ委譲するための
/// 最小 GET リクエスト組み立て。
async fn serve_static_or_404(state: Arc<AppState>, path: &str) -> Response {
    let req = axum::http::Request::builder()
        .method("GET")
        .uri(path)
        .body(axum::body::Body::empty())
        .expect("static fallback request");
    let addr: SocketAddr = "127.0.0.1:0".parse().expect("loopback addr");
    fallback::handle(State(state), axum::extract::ConnectInfo(addr), req)
        .await
        .into_response()
}

type AppRouter = Router<Arc<AppState>>;

/// 画像アップロード（dispatch 添付・ワークスペースへのファイル投入）の本文上限。
const UPLOAD_BODY_LIMIT_BYTES: usize = 12 * 1024 * 1024;

pub fn build_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/", get(index))
        // QRペアリング画面は "/" と同じ SPA シェル（解釈はフロント側が行う）
        .route("/pair/{pairing_id}", get(index))
        .route("/sw.js", get(sw_js))
        .merge(system_routes())
        .merge(settings_routes())
        .merge(setup_routes())
        .merge(git_routes())
        .merge(jobs_routes())
        .merge(workspace_routes())
        .merge(terminal_routes())
        .merge(auth_routes())
        .merge(push_routes())
        .fallback(fallback::handle)
        // 後着の layer が外殻になる: SecurityHeaders → RateLimit → ClientLog → ルート
        .layer(axum::middleware::from_fn(middleware::access_log))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            middleware::rate_limit,
        ))
        .layer(axum::middleware::from_fn(middleware::security_headers))
        .with_state(state)
}

fn system_routes() -> AppRouter {
    Router::new()
        .route("/system/info", get(system_info::info))
        .route("/system/processes", get(system::processes))
        .route("/system/process/kill", post(system::process_kill))
        .route("/system/tmux-info", get(system::tmux_info))
        .route("/system/tmux/kill", post(system::tmux_kill))
        .route("/system/tmux/adopt", post(system::tmux_adopt))
        .route("/system/update/check", get(system_update::update_check))
        .route("/system/update/apply", post(system_update::update_apply))
        .route("/client-errors", post(system::client_errors))
        .route(
            "/upload-image",
            post(upload_image::upload_image).layer(axum::extract::DefaultBodyLimit::max(
                UPLOAD_BODY_LIMIT_BYTES,
            )),
        )
        .route(
            "/upload-file",
            post(upload_file::upload_file).layer(axum::extract::DefaultBodyLimit::max(
                UPLOAD_BODY_LIMIT_BYTES,
            )),
        )
        .route("/preview/ports", get(preview::list_detected_ports))
        .route("/preview/ports/{port}", put(preview::put_preview_port))
        .route("/docker/containers", get(docker::list_detected_containers))
}

fn settings_routes() -> AppRouter {
    Router::new()
        .route("/settings/config-health", get(settings::get_config_health))
        .route("/settings/export", get(settings::export_settings))
        .route("/settings/import", post(settings::import_settings))
        .route(
            "/settings/editor",
            get(settings::get_editor).put(settings::put_editor),
        )
        .route(
            "/settings/notifications",
            get(settings::get_notifications).put(settings::put_notifications),
        )
        .route(
            "/settings/preview",
            get(settings::get_preview).put(settings::put_preview),
        )
        .route(
            "/settings/info-pills",
            get(settings::get_info_pills).put(settings::put_info_pills),
        )
        .route(
            "/settings/circle-keypad",
            get(settings::get_circle_keypad).put(settings::put_circle_keypad),
        )
        .route(
            "/settings/layout",
            get(settings::get_layout)
                .put(settings::put_layout)
                .delete(settings::delete_layout),
        )
        .route(
            "/snippets",
            get(settings::get_snippets).put(settings::put_snippets),
        )
        .route("/workspace-order", put(settings::put_workspace_order))
        .route(
            "/groups",
            get(groups::list_groups).post(groups::create_group),
        )
        .route(
            "/groups/{group_id}",
            put(groups::update_group).delete(groups::delete_group),
        )
        .route("/group-order", put(groups::update_group_order))
}

/// ブラウザの初回設定（`setup_api.rs`）。
fn setup_routes() -> AppRouter {
    Router::new()
        .route("/setup/status", get(setup_api::status))
        .route("/setup/repositories", get(setup_api::repositories))
        .route("/setup/workspaces", post(setup_api::add_workspaces))
        .route("/setup/agents", post(setup_api::add_agents))
        .route("/setup/claude-hooks", post(setup_api::install_claude_hooks))
        .route("/setup/tailscale-serve", post(setup_api::tailscale_serve))
}

/// `/workspaces/{name}/...` 配下の git 操作（履歴・差分・ブランチ・ファイル・worktree・GitHub）。
fn git_routes() -> AppRouter {
    Router::new()
        .route("/workspaces/{name}/git-log", get(git_history::git_log))
        .route(
            "/workspaces/{name}/unpulled-log",
            get(git_history::unpulled_log),
        )
        .route(
            "/workspaces/{name}/file-history",
            get(git_history::file_history),
        )
        .route(
            "/workspaces/{name}/commit-message",
            get(git_history::commit_message),
        )
        .route(
            "/workspaces/{name}/cherry-pick",
            post(git_history::cherry_pick),
        )
        .route("/workspaces/{name}/revert", post(git_history::revert))
        .route("/workspaces/{name}/merge", post(git_history::merge))
        .route("/workspaces/{name}/rebase", post(git_history::rebase))
        .route("/workspaces/{name}/reset", post(git_history::reset))
        .route("/workspaces/{name}/commit", post(git_history::commit))
        .route(
            "/workspaces/{name}/stash-list",
            get(git_history::stash_list),
        )
        .route(
            "/workspaces/{name}/stash-drop",
            post(git_history::stash_drop),
        )
        .route(
            "/workspaces/{name}/stash-pop-ref",
            post(git_history::stash_pop_ref),
        )
        .route("/workspaces/{name}/stash", post(git_history::stash))
        .route("/workspaces/{name}/stash-pop", post(git_history::stash_pop))
        .route("/workspaces/{name}/diff", get(git_diff::workspace_diff))
        .route(
            "/workspaces/{name}/diff/{commit_hash}",
            get(git_diff::commit_diff),
        )
        .route(
            "/workspaces/{name}/file-diff/{commit_hash}",
            get(git_diff::file_commit_diff),
        )
        .route("/workspaces/{name}/git/discard", post(git_diff::discard))
        .route(
            "/workspaces/{name}/mark-resolved",
            post(git_diff::mark_resolved),
        )
        .route(
            "/workspaces/{name}/abort-operation",
            post(git_history::abort_operation),
        )
        .route(
            "/workspaces/{name}/branches",
            get(git_branches::list_branches),
        )
        .route(
            "/workspaces/{name}/branches/remote",
            get(git_branches::list_remote_branches),
        )
        .route(
            "/workspaces/{name}/delete-branch",
            post(git_branches::delete_branch),
        )
        .route(
            "/workspaces/{name}/create-branch",
            post(git_branches::create_branch),
        )
        .route(
            "/workspaces/{name}/checkout",
            post(git_branches::checkout_branch),
        )
        .route("/workspaces/{name}/pull", post(git_branches::pull))
        .route("/workspaces/{name}/push", post(git_branches::push))
        .route(
            "/workspaces/{name}/push-branch",
            post(git_branches::push_branch),
        )
        .route(
            "/workspaces/{name}/set-upstream",
            post(git_branches::set_upstream),
        )
        .route(
            "/workspaces/{name}/push-upstream",
            post(git_branches::push_upstream),
        )
        .route("/workspaces/{name}/fetch", post(git_branches::fetch))
        .route("/workspaces/{name}/files", get(git_files::list_files))
        .route(
            "/workspaces/{name}/file-content",
            get(git_files::file_content),
        )
        .route(
            "/workspaces/{name}/upload",
            post(git_files::upload).layer(axum::extract::DefaultBodyLimit::max(
                UPLOAD_BODY_LIMIT_BYTES,
            )),
        )
        .route("/workspaces/{name}/rename", post(git_files::rename))
        .route("/workspaces/{name}/mkdir", post(git_files::mkdir))
        .route(
            "/workspaces/{name}/delete-file",
            post(git_files::delete_file),
        )
        .route("/workspaces/{name}/download", get(git_files::download))
        .route(
            "/workspaces/{name}/worktrees",
            get(git_worktree::list_worktrees)
                .post(git_worktree::create_worktree)
                .delete(git_worktree::delete_worktree),
        )
        .route("/workspaces/{name}/github/issues", get(github::list_issues))
        .route("/workspaces/{name}/github/pulls", get(github::list_pulls))
        .route("/workspaces/{name}/github/runs", get(github::list_runs))
}

fn jobs_routes() -> AppRouter {
    Router::new()
        .route("/jobs/workspaces", get(jobs::list_all_workspace_jobs))
        .route(
            "/workspaces/{name}/jobs",
            get(jobs::list_workspace_jobs).post(jobs::create_workspace_job),
        )
        .route(
            "/workspaces/{name}/job-order",
            put(jobs::reorder_workspace_jobs),
        )
        .route(
            "/workspaces/{name}/jobs/{job_name}",
            put(jobs::update_workspace_job).delete(jobs::delete_workspace_job),
        )
        .route(
            "/common/jobs",
            get(jobs::list_common_jobs).post(jobs::create_common_job),
        )
        .route(
            "/common/jobs/{job_name}",
            put(jobs::update_common_job).delete(jobs::delete_common_job),
        )
        .route("/common/job-order", put(jobs::reorder_common_jobs))
        .route(
            "/recent-jobs",
            get(settings::get_recent_jobs).put(settings::put_recent_jobs),
        )
}

/// ワークスペース一覧/登録/設定 + status stream。
fn workspace_routes() -> AppRouter {
    Router::new()
        .route(
            "/workspaces",
            get(workspaces::list_workspaces).post(workspaces::create_workspace),
        )
        .route(
            "/workspaces/statuses",
            get(workspaces::list_workspace_statuses),
        )
        .route(
            "/workspaces/statuses/ws",
            get(status_stream::status_stream_ws),
        )
        .route(
            "/workspaces/suggest",
            get(workspaces::suggest_workspace_dirs),
        )
        .route("/workspaces/{name}", delete(workspaces::delete_workspace))
        .route(
            "/workspaces/{name}/config",
            put(workspaces::update_workspace_config),
        )
}

/// ターミナル / dispatch / run + agent-hooks。
fn terminal_routes() -> AppRouter {
    Router::new()
        .route("/terminal/sessions", get(terminal::list_terminal_sessions))
        .route(
            "/terminal/sessions/{session_id}/history",
            get(terminal::get_terminal_history),
        )
        .route(
            "/terminal/sessions/{session_id}",
            delete(terminal::delete_terminal_session),
        )
        .route(
            "/terminal/sessions/{session_id}/cwd",
            get(terminal::get_terminal_session_cwd),
        )
        .route(
            "/terminal/sessions/{session_id}/files",
            get(terminal::list_terminal_session_files),
        )
        .route(
            "/terminal/sessions/{session_id}/upload",
            post(terminal::upload_terminal_session_file).layer(
                axum::extract::DefaultBodyLimit::max(UPLOAD_BODY_LIMIT_BYTES),
            ),
        )
        .route(
            "/terminal/sessions/{session_id}/rename",
            post(terminal::rename_terminal_session_file),
        )
        .route(
            "/terminal/sessions/{session_id}/mkdir",
            post(terminal::mkdir_terminal_session_dir),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path/exists",
            post(terminal::existing_terminal_session_open_paths),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path/upload",
            post(terminal::upload_terminal_session_open_path).layer(
                axum::extract::DefaultBodyLimit::max(UPLOAD_BODY_LIMIT_BYTES),
            ),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path/mkdir",
            post(terminal::mkdir_terminal_session_open_path),
        )
        .route(
            "/terminal/sessions/{session_id}/delete-file",
            post(terminal::delete_terminal_session_file),
        )
        .route(
            "/terminal/sessions/{session_id}/download",
            get(terminal::download_terminal_session_file),
        )
        .route(
            "/terminal/sessions/{session_id}/file-content",
            get(terminal::get_terminal_session_file_content),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path",
            get(terminal::open_terminal_session_path),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path/download",
            get(terminal::download_terminal_session_open_path),
        )
        .route(
            "/terminal/sessions/{session_id}/workspace",
            put(terminal::set_terminal_session_workspace),
        )
        .route(
            "/terminal/sessions/{session_id}/detached",
            put(terminal::set_terminal_detached),
        )
        .route(
            "/terminal/order",
            get(terminal::get_tab_order).put(terminal::put_tab_order),
        )
        .route("/terminal/ws/{session_id}", get(terminal::terminal_ws))
        .route("/run", post(job_runner::run_terminal_job))
        .route("/dispatch", post(dispatch::dispatch))
        .route(
            "/dispatch/{dispatch_id}/decision",
            post(dispatch::dispatch_decide),
        )
        .route(
            "/agent-hooks/events",
            post(agent_hooks::post_agent_hook_event),
        )
}

/// 認証ドメイン（devices.json / auth.json / pairing）。
fn auth_routes() -> AppRouter {
    Router::new()
        .route("/auth/check", get(auth::auth_check))
        .route("/auth/logout", post(auth::auth_logout))
        .route("/devices/register", post(devices::register))
        .route("/devices", get(devices::list))
        .route("/devices/{device_id}", delete(devices::revoke))
        .route(
            "/api-tokens",
            post(auth::create_api_token).get(auth::list_api_tokens),
        )
        .route(
            "/api-tokens/{token_id}",
            delete(auth::revoke_api_token).patch(auth::update_api_token),
        )
        .route(
            "/settings/auth",
            get(auth::get_auth_settings).put(auth::put_auth_settings),
        )
        .route("/auth/pairing/start", post(pairing::start_pairing))
        .route(
            "/auth/pairing/{pairing_id}/status",
            get(pairing::pairing_status),
        )
        .route(
            "/auth/pairing/{pairing_id}/claim",
            post(pairing::claim_pairing),
        )
}

fn push_routes() -> AppRouter {
    Router::new()
        .route("/push/vapid-public-key", get(push::vapid_public_key))
        .route(
            "/push/subscribe",
            post(push::subscribe).delete(push::unsubscribe),
        )
}

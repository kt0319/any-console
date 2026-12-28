//! 統合テスト共通ヘルパー（各 `test_*.rs` から `mod common;` で読み込む）。
//!
//! `AppState` の組み立ては全統合テストでほぼ同一のリテラルがコピーされていた
//! ため、ここへ一本化する。`AppState` にフィールドが増えた時の修正箇所を
//! 1箇所にするのが目的。テストごとに異なる値だけ `StateOptions` で上書きする。
#![allow(dead_code)] // 各テストクレートは必要なヘルパーだけを使う

#[path = "../../src/tmux_test_isolation.rs"]
mod tmux_test_isolation;

pub mod launcher;

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use any_console_server::auth::Auth;
use any_console_server::config::ConfigStore;
use any_console_server::paths::Paths;
use any_console_server::rate_limit::FixedWindowCounter;
use any_console_server::state::AppState;
use any_console_server::static_files::StaticCtx;

/// `test_app_state` のテスト別上書き。既定値は大半のテストが使う構成。
pub struct StateOptions {
    pub tmux_prefix: String,
    pub rate_limit: u32,
    pub static_ctx: Option<StaticCtx>,
    /// None なら `{dir}/dist`
    pub frontend_dir: Option<PathBuf>,
    /// None なら `{dir}/data/icons`
    pub icons_dir: Option<PathBuf>,
    /// None なら `{dir}/config.json` の素の ConfigStore（事前にワークスペース等を
    /// 書き込んだ store を使うテストは Some で渡す）
    pub config: Option<ConfigStore>,
}

impl Default for StateOptions {
    fn default() -> Self {
        Self {
            tmux_prefix: "ac-".to_string(),
            rate_limit: 10_000,
            static_ctx: None,
            frontend_dir: None,
            icons_dir: None,
            config: None,
        }
    }
}

/// tempdir 直下を project_root、`{dir}/data` を data_dir とした `AppState` を
/// 組み立てる。auth.json 等のファイルは呼び出し側が事前に書き込んでおく。
pub fn test_app_state(dir: &Path, opts: StateOptions) -> Arc<AppState> {
    tmux_test_isolation::isolate_tmux_server();
    let data_dir = dir.join("data");
    let config_file = dir.join("config.json");
    Arc::new(AppState {
        paths: Paths {
            project_root: dir.to_path_buf(),
            data_dir: data_dir.clone(),
            config_file: config_file.clone(),
            frontend_dir: opts.frontend_dir.unwrap_or_else(|| dir.join("dist")),
            icons_dir: opts.icons_dir.unwrap_or_else(|| data_dir.join("icons")),
            tmux_prefix: opts.tmux_prefix,
        },
        config: opts.config.unwrap_or_else(|| ConfigStore::new(config_file)),
        git_locks: any_console_server::git_lock::WorkspaceLocks::new(),
        gh_cache: any_console_server::github::new_gh_cache(),
        git_info_cache: any_console_server::git_info::GitInfoCache::new(),
        git_watch: any_console_server::git_watch::GitWatchState::new(),
        github_watch: std::sync::Arc::new(any_console_server::github_watch::GithubWatchState::new()),
        jobs_cache: any_console_server::jobs_common::new_jobs_cache(),
        terminal_registry: any_console_server::terminal_session::TerminalRegistry::new(),
        dispatch: any_console_server::dispatch::DispatchState::new(),
        agent_hooks: any_console_server::agent_hooks::AgentHookState::new(),
        agent_watch: any_console_server::agent_watch::AgentWatchState::new(),
        status_stream: any_console_server::status_stream::StatusStreamState::new(),
        manifest_store: any_console_server::screen_manifest::ManifestStore::new(
            dir.join("agent_manifests"),
            dir,
        ),
        preview: any_console_server::preview::PreviewState::new(),
        pairing: any_console_server::pairing::PairingState::new(),
        push: any_console_server::push::PushState::new(),
        static_ctx: opts.static_ctx,
        auth: Auth::new(data_dir).unwrap(),
        rate_counter: FixedWindowCounter::new(),
        rate_limit: opts.rate_limit,
    })
}

/// 実 tmux を使うテスト同士がセッション名で衝突しないためのユニークプレフィックスと、
/// そのプレフィックスのセッションを drop 時に終了するガード。ガードはテスト用サーバと
/// 同じ寿命で保持する（テストが途中で失敗しても、kill 漏れのセッションが残らないように）。
pub fn unique_tmux_prefix() -> (String, TmuxSessionCleanup) {
    tmux_test_isolation::isolate_tmux_server();
    let prefix = format!("test-{}-", any_console_server::util::token_hex(3));
    (prefix.clone(), TmuxSessionCleanup { prefix })
}

pub struct TmuxSessionCleanup {
    prefix: String,
}

impl Drop for TmuxSessionCleanup {
    fn drop(&mut self) {
        let Ok(out) = std::process::Command::new("tmux")
            .args(["list-sessions", "-F", "#{session_name}"])
            .output()
        else {
            // tmux 未導入の環境ではセッションも作られていない
            return;
        };
        let names = String::from_utf8_lossy(&out.stdout);
        for name in names.lines().filter(|n| n.starts_with(&self.prefix)) {
            // `=` で完全一致させる（tmux の -t は前方一致でも解決してしまうため）。
            // テスト内で既に終了済みなら失敗するだけなので結果は見ない。
            let _ = std::process::Command::new("tmux")
                .args(["kill-session", "-t", &format!("={name}")])
                .output();
        }
    }
}

/// Router を空きポートで起動してアドレスを返す。
pub async fn serve(router: axum::Router) -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    addr
}

/// プロキシ環境変数の影響を受けないテスト用 HTTP クライアント。
pub fn client() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().build().unwrap()
}

/// tmux が使えない環境（CI コンテナ等）でスキップするための共通ガード。
pub fn skip_if_no_tmux() -> bool {
    tmux_test_isolation::isolate_tmux_server();
    std::process::Command::new("tmux")
        .arg("-V")
        .output()
        .map(|o| !o.status.success())
        .unwrap_or(true)
}

/// `tmux new-session -c <dir>` 直後は pane_current_path がまだ tmux サーバの cwd の
/// ことがある（Linux）。cwd 基準で相対パスを解決するテストは確定を待ってから進める。
pub async fn wait_pane_cwd(tmux_name: &str, dir: &Path) {
    let expected = std::fs::canonicalize(dir).unwrap();
    for _ in 0..100 {
        let cwd = any_console_server::tmux::get_session_cwd(tmux_name).await;
        if cwd.as_deref().map(Path::new) == Some(expected.as_path()) {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    panic!("pane_current_path did not become {}", expected.display());
}

/// テスト用リポジトリで git コマンドを実行する（失敗は即 assert）。
/// コミット日時は固定し、時刻依存の表示（相対時刻等）を決定的にする。
pub fn sh_git(repo: &Path, args: &[&str]) {
    let out = std::process::Command::new("git")
        .args(args)
        .current_dir(repo)
        .env("GIT_AUTHOR_DATE", "2026-01-01T00:00:00+00:00")
        .env("GIT_COMMITTER_DATE", "2026-01-01T00:00:00+00:00")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
}

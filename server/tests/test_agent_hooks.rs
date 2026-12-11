//! `POST /agent-hooks/events` の統合テスト。
//!
//! hook 専用トークンでの認証が効いていること・agent_watch が読む `AgentHookState` へ
//! 実際に反映されることを検証する。

mod common;

use std::net::SocketAddr;
use std::sync::Arc;

use serde_json::{json, Value};

use any_console_server::agent_hooks::hook_state;
use any_console_server::build_router;
use any_console_server::json_store::save_json_file;
use any_console_server::state::AppState;

struct TestFront {
    addr: SocketAddr,
    state: Arc<AppState>,
    _dir: tempfile::TempDir,
}

const HOOK_TOKEN: &str = "hook-test-token-0123456789abcdef";

async fn spawn_front() -> TestFront {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path().join("data");
    save_json_file(&data_dir.join("auth.json"), &json!({"token": "main-token"})).unwrap();
    // get_hook_token は既存ファイルがあればそれを使う（無ければ新規発行する）ため、
    // テストからトークンを直接読めるよう事前に書いておく。
    std::fs::create_dir_all(&data_dir).unwrap();
    std::fs::write(data_dir.join("hook_token"), format!("{HOOK_TOKEN}\n")).unwrap();
    let state = common::test_app_state(dir.path(), common::StateOptions::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router_state = state.clone();
    tokio::spawn(async move {
        axum::serve(
            listener,
            build_router(router_state).into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    TestFront {
        addr,
        state,
        _dir: dir,
    }
}

#[tokio::test]
async fn missing_or_wrong_hook_token_is_rejected() {
    let front = spawn_front().await;
    let url = format!("http://{}/agent-hooks/events", front.addr);

    let resp = common::client()
        .post(&url)
        .json(&json!({"session": "s1", "event": "Notification"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 401);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["detail"], "Invalid hook token");

    let resp = common::client()
        .post(&url)
        .header("x-hook-token", "wrong-token")
        .json(&json!({"session": "s1", "event": "Notification"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 401);

    assert!(hook_state(&front.state, "s1").is_none());
}

#[tokio::test]
async fn valid_hook_event_updates_agent_hook_state() {
    let front = spawn_front().await;
    let url = format!("http://{}/agent-hooks/events", front.addr);

    let resp = common::client()
        .post(&url)
        .header("x-hook-token", HOOK_TOKEN)
        .json(&json!({"session": "ac-s1", "event": "PreToolUse"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");
    assert_eq!(body["recognized"], true);
    // tmux セッション名（プレフィックス付き）で送っても素の session_id で引ける
    assert_eq!(hook_state(&front.state, "s1").as_deref(), Some("working"));
}

#[tokio::test]
async fn unrecognized_event_is_not_an_error_but_not_recognized() {
    let front = spawn_front().await;
    let url = format!("http://{}/agent-hooks/events", front.addr);

    let resp = common::client()
        .post(&url)
        .header("x-hook-token", HOOK_TOKEN)
        .json(&json!({"session": "s1", "event": "SomeFutureEvent"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["recognized"], false);
    assert!(hook_state(&front.state, "s1").is_none());
}

/// `claude-code-hook.sh` を子プロセス実行し、スクリプトのクオート処理・
/// payload組み立てにリグレッションが無いことを検証する（reqwest直叩きでは
/// 担保できない範囲）。curlはバックグラウンドサブシェルで起動し即0終了する
/// ため、送信完了は `wait_for` でポーリングする。
async fn wait_for(cond: impl Fn() -> bool) -> bool {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    while tokio::time::Instant::now() < deadline {
        if cond() {
            return true;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    false
}

fn hook_script_path() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/claude-code-hook.sh")
}

#[tokio::test]
async fn real_hook_script_delivers_event_to_running_server() {
    let front = spawn_front().await;
    let url = format!("http://{}/agent-hooks/events", front.addr);
    let script = hook_script_path();
    assert!(
        script.exists(),
        "scripts/claude-code-hook.sh not found at {script:?}"
    );

    let output = std::process::Command::new(&script)
        .arg("Stop")
        .env("ANY_CONSOLE_HOOK_URL", &url)
        .env("ANY_CONSOLE_HOOK_TOKEN", HOOK_TOKEN)
        .env("ANY_CONSOLE_SESSION", "s1")
        .env("TMUX", "/tmp/tmux-test,1,0")
        .env_remove("CLAUDE_CODE_SESSION_KIND")
        .output()
        .expect("failed to spawn claude-code-hook.sh");
    assert!(
        output.status.success(),
        "claude-code-hook.sh exited non-zero: {:?}",
        output
    );

    assert!(
        wait_for(|| hook_state(&front.state, "s1").is_some()).await,
        "hook_state was not updated by the real hook script within the timeout"
    );
}

/// hookスクリプトの必須環境変数が欠けている場合は何も送らず0終了する
/// （any-console外のtmuxセッションで誤ってhookが有効化されていても無害である
/// ことの担保）。
#[tokio::test]
async fn real_hook_script_is_noop_without_env_vars() {
    let front = spawn_front().await;
    let script = hook_script_path();

    let output = std::process::Command::new(&script)
        .arg("Stop")
        .env_remove("ANY_CONSOLE_HOOK_URL")
        .env_remove("ANY_CONSOLE_HOOK_TOKEN")
        .env_remove("ANY_CONSOLE_SESSION")
        .output()
        .expect("failed to spawn claude-code-hook.sh");
    assert!(output.status.success());

    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    assert!(hook_state(&front.state, "s1").is_none());
}

#[tokio::test]
async fn real_hook_script_ignores_background_jobs_that_inherited_the_env() {
    let front = spawn_front().await;
    let url = format!("http://{}/agent-hooks/events", front.addr);

    for (tmux, kind) in [("", ""), ("/tmp/tmux-test,1,0", "bg")] {
        let output = std::process::Command::new(hook_script_path())
            .arg("PreToolUse")
            .env("ANY_CONSOLE_HOOK_URL", &url)
            .env("ANY_CONSOLE_HOOK_TOKEN", HOOK_TOKEN)
            .env("ANY_CONSOLE_SESSION", "s1")
            .env("TMUX", tmux)
            .env("CLAUDE_CODE_SESSION_KIND", kind)
            .output()
            .expect("failed to spawn claude-code-hook.sh");
        assert!(output.status.success());
    }

    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert!(hook_state(&front.state, "s1").is_none());
}

#[tokio::test]
async fn out_of_range_fields_are_rejected() {
    let front = spawn_front().await;
    let url = format!("http://{}/agent-hooks/events", front.addr);

    let resp = common::client()
        .post(&url)
        .header("x-hook-token", HOOK_TOKEN)
        .json(&json!({"session": "", "event": "Stop"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 422);
}

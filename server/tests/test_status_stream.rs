//! `/workspaces/statuses/ws`（status_stream）の統合テスト。
//!
//! このエンドポイントはまだ `build_router` に配線されていない（producer
//! 一式 — git_watch の FS 監視ループ・agent_watch のポーリングループ・dispatch の
//! 直接配信化 — が揃うまでは配信元が無いため）。ここではテスト専用の Router を
//! 直接組み立てて `status_stream::status_stream_ws` ハンドラを検証する。

mod common;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::routing::get;
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use tokio_tungstenite::tungstenite::Message as TgMsg;

use any_console_server::json_store::save_json_file;
use any_console_server::state::AppState;
use any_console_server::status_stream::{self};

const TOKEN: &str = "status-stream-test-token";

struct TestFront {
    addr: SocketAddr,
    state: Arc<AppState>,
    _dir: tempfile::TempDir,
    _tmux_cleanup: common::TmuxSessionCleanup,
}

fn status_stream_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route(
            "/workspaces/statuses/ws",
            get(status_stream::status_stream_ws),
        )
        .with_state(state)
}

async fn spawn_front() -> TestFront {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path().join("data");
    save_json_file(&data_dir.join("auth.json"), &json!({"token": TOKEN})).unwrap();

    let (tmux_prefix, tmux_cleanup) = common::unique_tmux_prefix();
    let state = common::test_app_state(
        dir.path(),
        common::StateOptions {
            tmux_prefix,
            ..Default::default()
        },
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let router_state = state.clone();
    tokio::spawn(async move {
        axum::serve(
            listener,
            status_stream_router(router_state).into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    TestFront {
        addr,
        state,
        _dir: dir,
        _tmux_cleanup: tmux_cleanup,
    }
}

async fn wait_for(cond: impl Fn() -> bool) -> bool {
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while tokio::time::Instant::now() < deadline {
        if cond() {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    false
}

type WsStream =
    tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// 接続直後は git_watch/agent_watch/dispatch の初期同期メッセージ（ping も）が
/// 混ざりうるため、単純に「次の1通」を見るのではなく `pred` に一致する最初の
/// メッセージが届くまで読み飛ばす。
async fn recv_json_until(
    ws: &mut WsStream,
    timeout: Duration,
    pred: impl Fn(&serde_json::Value) -> bool,
) -> serde_json::Value {
    let deadline = tokio::time::Instant::now() + timeout;
    while tokio::time::Instant::now() < deadline {
        let Ok(Some(Ok(msg))) = tokio::time::timeout(Duration::from_secs(1), ws.next()).await
        else {
            continue;
        };
        let TgMsg::Text(text) = msg else { continue };
        let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&text) else {
            continue;
        };
        if pred(&parsed) {
            return parsed;
        }
    }
    panic!("timed out waiting for a matching message");
}

#[tokio::test]
async fn rejects_connection_without_valid_token() {
    let front = spawn_front().await;
    let url = format!("ws://{}/workspaces/statuses/ws", front.addr);
    let err = tokio_tungstenite::connect_async(&url)
        .await
        .expect_err("should be rejected");
    match err {
        tokio_tungstenite::tungstenite::Error::Http(resp) => {
            assert_eq!(resp.status(), 403);
        }
        other => panic!("unexpected error: {other:?}"),
    }
}

#[tokio::test]
async fn subscriber_receives_broadcasts_and_disconnect_drops_count() {
    let front = spawn_front().await;
    let url = format!("ws://{}/workspaces/statuses/ws?token={TOKEN}", front.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(&url)
        .await
        .expect("ws connect");

    assert!(wait_for(|| front.state.status_stream.subscriber_count() == 1).await);

    front.state.status_stream.broadcast(json!({
        "type": "statuses",
        "statuses": [{"name": "proj", "branch": "main"}],
    }));

    // dispatch の初期同期スナップショットが先着しうるため type=="statuses" まで読み飛ばす。
    let parsed =
        recv_json_until(&mut ws, Duration::from_secs(5), |v| v["type"] == "statuses").await;
    assert_eq!(
        parsed,
        json!({"type": "statuses", "statuses": [{"name": "proj", "branch": "main"}]})
    );

    ws.close(None).await.unwrap();
    assert!(wait_for(|| front.state.status_stream.subscriber_count() == 0).await);
}

/// 接続すると、既存の pending dispatch があれば現在のキュー全量を即座に
/// 受け取ること（承認待ちを見逃さない）。
#[tokio::test]
async fn connecting_receives_current_dispatch_queue_snapshot() {
    let front = spawn_front().await;
    front.state.dispatch.pending.lock().await.insert(
        "d1".to_string(),
        json!({"workspace": "proj", "text": "hello"}),
    );

    let url = format!("ws://{}/workspaces/statuses/ws?token={TOKEN}", front.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(&url)
        .await
        .expect("ws connect");

    let parsed = recv_json_until(&mut ws, Duration::from_secs(5), |v| {
        v["type"] == "dispatch_queue"
    })
    .await;
    assert_eq!(parsed["items"][0]["id"], "d1");
}

#[tokio::test]
async fn multiple_subscribers_all_receive_the_same_broadcast() {
    let front = spawn_front().await;
    let url = format!("ws://{}/workspaces/statuses/ws?token={TOKEN}", front.addr);
    let (mut ws1, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    let (mut ws2, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    assert!(wait_for(|| front.state.status_stream.subscriber_count() == 2).await);

    front
        .state
        .status_stream
        .broadcast(json!({"type": "session_created", "session_id": "s1"}));

    for ws in [&mut ws1, &mut ws2] {
        let parsed = recv_json_until(ws, Duration::from_secs(5), |v| {
            v["type"] == "session_created"
        })
        .await;
        assert_eq!(
            parsed,
            json!({"type": "session_created", "session_id": "s1"})
        );
    }
}

/// 接続 → git_watch のタスク起動（`ensure_tasks`）→ 実ファイル変更の検知 →
/// `statuses` 配信、という一連が実際に end-to-end で動くことを検証する
/// （`notify`/`notify-debouncer-full` による実 FS イベントに依存する）。
#[tokio::test]
async fn connecting_starts_git_watch_and_detects_real_fs_changes() {
    let front = spawn_front().await;

    let ws_path = front._dir.path().join("repo");
    std::fs::create_dir_all(&ws_path).unwrap();
    common::sh_git(&ws_path, &["init", "-q", "-b", "main"]);
    common::sh_git(&ws_path, &["config", "user.email", "t@example.com"]);
    common::sh_git(&ws_path, &["config", "user.name", "tester"]);
    std::fs::write(ws_path.join("a.txt"), "hello\n").unwrap();
    common::sh_git(&ws_path, &["add", "-A"]);
    common::sh_git(&ws_path, &["commit", "-q", "-m", "first"]);

    let mut cfg = front.state.config.load_all();
    cfg.insert(
        "ws_repo".to_string(),
        json!({"name": "repo", "path": ws_path.to_string_lossy()}),
    );
    front.state.config.save_all(&cfg).unwrap();

    let url = format!("ws://{}/workspaces/statuses/ws?token={TOKEN}", front.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(&url)
        .await
        .expect("ws connect");
    assert!(wait_for(|| front.state.status_stream.subscriber_count() == 1).await);

    // 実ファイルを変更して FS イベントを発生させる（未追跡ファイルの追加 →
    // clean=false, changed_files>=1 になるはず）。
    std::fs::write(ws_path.join("new.txt"), "x\n").unwrap();

    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    let mut found = false;
    while tokio::time::Instant::now() < deadline {
        let Ok(Some(Ok(msg))) = tokio::time::timeout(Duration::from_secs(1), ws.next()).await
        else {
            continue;
        };
        let TgMsg::Text(text) = msg else { continue };
        let parsed: serde_json::Value = serde_json::from_str(&text).unwrap();
        if parsed["type"] == "statuses" {
            let statuses = parsed["statuses"].as_array().unwrap();
            if statuses
                .iter()
                .any(|s| s["name"] == "repo" && s["clean"] == false)
            {
                found = true;
                break;
            }
        }
    }
    assert!(
        found,
        "should have received a statuses push reflecting the new untracked file"
    );

    ws.close(None).await.unwrap();
    assert!(wait_for(|| front.state.status_stream.subscriber_count() == 0).await);
}

/// worktree の増減は、一覧の取り直しを促す `workspaces_changed` を配信する。
async fn assert_worktree_changes_are_broadcast(relative_wt_path: &str, delete_directly: bool) {
    let front = spawn_front().await;

    let ws_path = front._dir.path().join("repo");
    std::fs::create_dir_all(&ws_path).unwrap();
    common::sh_git(&ws_path, &["init", "-q", "-b", "main"]);
    common::sh_git(&ws_path, &["config", "user.email", "t@example.com"]);
    common::sh_git(&ws_path, &["config", "user.name", "tester"]);
    std::fs::write(ws_path.join("a.txt"), "hello\n").unwrap();
    common::sh_git(&ws_path, &["add", "-A"]);
    common::sh_git(&ws_path, &["commit", "-q", "-m", "first"]);

    let mut cfg = front.state.config.load_all();
    cfg.insert(
        "ws_repo".to_string(),
        json!({"name": "repo", "path": ws_path.to_string_lossy()}),
    );
    front.state.config.save_all(&cfg).unwrap();

    let url = format!("ws://{}/workspaces/statuses/ws?token={TOKEN}", front.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(&url)
        .await
        .expect("ws connect");
    assert!(wait_for(|| front.state.status_stream.subscriber_count() == 1).await);
    let is_changed = |v: &serde_json::Value| v["type"] == "workspaces_changed";
    // 監視の開始・再構築の前に操作すると検知できないため、少し待つ。
    tokio::time::sleep(Duration::from_secs(1)).await;

    let wt_path = ws_path.join(relative_wt_path);
    let wt = wt_path.to_str().unwrap();
    common::sh_git(&ws_path, &["worktree", "add", wt, "-b", "feat"]);
    // 受け取れなければ recv_json_until がパニックする。
    recv_json_until(&mut ws, Duration::from_secs(10), is_changed).await;
    tokio::time::sleep(Duration::from_secs(2)).await;
    // 作成に伴う後続の通知を読み捨てる。
    while let Ok(Some(_)) = tokio::time::timeout(Duration::from_millis(300), ws.next()).await {}

    if delete_directly {
        std::fs::remove_dir_all(&wt_path).unwrap();
    } else {
        common::sh_git(&ws_path, &["worktree", "remove", wt]);
    }
    recv_json_until(&mut ws, Duration::from_secs(10), is_changed).await;
    ws.close(None).await.unwrap();
}

#[tokio::test]
async fn worktree_remove_inside_repo_is_broadcast() {
    assert_worktree_changes_are_broadcast(".worktrees/feat", false).await;
}

#[tokio::test]
async fn worktree_directory_deletion_of_sibling_is_broadcast() {
    assert_worktree_changes_are_broadcast("../repo-feat", true).await;
}

#[tokio::test]
async fn worktree_remove_of_sibling_is_broadcast() {
    assert_worktree_changes_are_broadcast("../repo-feat", false).await;
}

#[tokio::test]
async fn worktree_directory_deletion_inside_repo_is_broadcast() {
    assert_worktree_changes_are_broadcast(".worktrees/feat", true).await;
}

/// 接続 → agent_watch のタスク起動（`ensure_tasks`）→ 実 tmux セッションの状態
/// ポーリング → `agent_states` 配信、という一連が実際に end-to-end で動くことを
/// 検証する。`TerminalRegistry` に未登録のセッションも tmux 環境変数だけから
/// 拾えることも合わせて確認する（cache-miss フォールバック）。
#[tokio::test]
async fn connecting_starts_agent_watch_and_reports_real_tmux_session() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let session_id = any_console_server::util::token_hex(4);
    let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
    let out = std::process::Command::new("tmux")
        .args([
            "new-session",
            "-d",
            "-s",
            &full_name,
            "-x",
            "80",
            "-y",
            "24",
        ])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    let url = format!("ws://{}/workspaces/statuses/ws?token={TOKEN}", front.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(&url)
        .await
        .expect("ws connect");
    assert!(wait_for(|| front.state.status_stream.subscriber_count() == 1).await);

    let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
    let mut found = false;
    while tokio::time::Instant::now() < deadline {
        let Ok(Some(Ok(msg))) = tokio::time::timeout(Duration::from_secs(1), ws.next()).await
        else {
            continue;
        };
        let TgMsg::Text(text) = msg else { continue };
        let parsed: serde_json::Value = serde_json::from_str(&text).unwrap();
        if parsed["type"] == "agent_states" {
            let states = parsed["states"].as_array().unwrap();
            if states.iter().any(|s| s["session_id"] == session_id) {
                found = true;
                break;
            }
        }
    }
    assert!(
        found,
        "should have received an agent_states push for the real tmux session"
    );

    any_console_server::subprocess::kill_tmux_by_name(&full_name).await;
    ws.close(None).await.unwrap();
    assert!(wait_for(|| front.state.status_stream.subscriber_count() == 0).await);
}

fn run_list(id: i64, status: &str) -> serde_json::Value {
    json!([{
        "databaseId": id, "status": status, "conclusion": "success",
        "displayTitle": "t", "workflowName": "CI", "headBranch": "main",
        "updatedAt": "2026-01-01T00:00:01Z", "url": "u",
    }])
}

#[tokio::test]
async fn watch_github_resets_a_client_ahead_of_the_server_and_stops_polling_on_disconnect() {
    let front = spawn_front().await;
    let watch = &front.state.github_watch;

    let holder = watch.next_conn_id();
    watch.set_watch(
        &front.state,
        holder,
        vec!["proj".into()],
        &Default::default(),
    );
    watch.apply_poll("proj", None, Some(&run_list(1, "in_progress")));
    watch
        .apply_poll("proj", None, Some(&run_list(1, "completed")))
        .expect("completion is reported");
    watch.remove_conn(holder);

    let url = format!("ws://{}/workspaces/statuses/ws?token={TOKEN}", front.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    ws.send(TgMsg::Text(
        json!({"type": "watch_github", "workspaces": ["proj"], "since": {"proj": 99}})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    assert!(wait_for(|| watch.is_polling()).await);

    let reset = recv_json_until(&mut ws, Duration::from_secs(5), |v| {
        v["type"] == "github_activity_reset" || v["type"] == "github_activity"
    })
    .await;
    assert_eq!(reset["type"], "github_activity_reset");
    assert_eq!(reset["workspace"], "proj");

    ws.close(None).await.unwrap();
    assert!(wait_for(|| !watch.is_polling()).await);
}

#[tokio::test]
async fn watch_github_resends_events_after_since() {
    let front = spawn_front().await;
    let watch = &front.state.github_watch;
    let holder = watch.next_conn_id();
    watch.set_watch(
        &front.state,
        holder,
        vec!["proj".into()],
        &Default::default(),
    );
    watch.apply_poll("proj", None, Some(&json!([])));
    watch.apply_poll("proj", None, Some(&run_list(7, "completed")));

    let url = format!("ws://{}/workspaces/statuses/ws?token={TOKEN}", front.addr);
    let (mut ws, _) = tokio_tungstenite::connect_async(&url).await.unwrap();
    ws.send(TgMsg::Text(
        json!({"type": "watch_github", "workspaces": ["proj"], "since": {"proj": 0}})
            .to_string()
            .into(),
    ))
    .await
    .unwrap();
    let event = recv_json_until(&mut ws, Duration::from_secs(5), |v| {
        v["type"] == "github_activity"
    })
    .await;
    assert_eq!(event["seq"], 1);
    assert_eq!(event["items"][0]["kind"], "run");
    assert_eq!(event["items"][0]["number"], 7);
    watch.remove_conn(holder);
}

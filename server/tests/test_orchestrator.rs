//! `orchestrator` スコープの API（タブの状態取得とキー送信）の統合テスト。

mod common;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::routing::{get, post};
use axum::Router;
use serde_json::{json, Value};

use any_console_server::auth::DirectTokenLimits;
use any_console_server::json_store::save_json_file;
use any_console_server::state::AppState;
use any_console_server::{orchestrator, subprocess};

struct Front {
    base: String,
    state: Arc<AppState>,
    _dir: tempfile::TempDir,
    _tmux_cleanup: common::TmuxSessionCleanup,
}

async fn spawn_front() -> Front {
    let dir = tempfile::tempdir().unwrap();
    // メイントークンが無いと認証が無効になり、権限の分離を確かめられない。
    save_json_file(
        &dir.path().join("data/auth.json"),
        &json!({"token": "main-token"}),
    )
    .unwrap();
    let (tmux_prefix, tmux_cleanup) = common::unique_tmux_prefix();
    let state = common::test_app_state(
        dir.path(),
        common::StateOptions {
            tmux_prefix,
            ..Default::default()
        },
    );
    let router = Router::new()
        .route("/orchestrator/sessions", get(orchestrator::list_sessions))
        .route(
            "/orchestrator/sessions/{session_id}/keys",
            post(orchestrator::send_keys),
        )
        .with_state(state.clone());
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
    Front {
        base: format!("http://{addr}/orchestrator/sessions"),
        state,
        _dir: dir,
        _tmux_cleanup: tmux_cleanup,
    }
}

fn far_future() -> i64 {
    i64::from(u32::MAX)
}

fn issue(front: &Front, name: &str, expires_at: i64) -> String {
    let limits = DirectTokenLimits::default();
    front
        .state
        .auth
        .create_orchestrator_api_token(name, &limits, expires_at)
        .1
}

#[tokio::test]
async fn only_unexpired_orchestrator_tokens_from_this_machine_are_accepted() {
    let front = spawn_front().await;
    let auth = &front.state.auth;
    let remote_token = issue(&front, "esp", far_future());
    let expired = issue(&front, "old", 1);
    let (_, dispatch) = auth.create_dispatch_api_token("ci", None);

    let get = |token: &str| common::client().get(&front.base).bearer_auth(token);
    assert_eq!(get(&remote_token).send().await.unwrap().status(), 200);
    assert_eq!(get(&expired).send().await.unwrap().status(), 401);
    assert_eq!(get(&dispatch).send().await.unwrap().status(), 401);
    // orchestrator の鍵は、ほかの API を開けられない。
    assert!(auth.authenticate("main-token", None).is_some());
    assert!(auth.authenticate(&remote_token, None).is_none());
    let proxied = get(&remote_token).header("x-forwarded-for", "100.64.0.1");
    assert_eq!(proxied.send().await.unwrap().status(), 403);
}

#[tokio::test]
async fn lists_tabs_and_types_into_them() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let token = issue(&front, "esp", far_future());
    let full_name = format!("{}tab1", front.state.paths.tmux_prefix);
    subprocess::run_subprocess_safe(
        &["tmux", "new-session", "-d", "-s", &full_name, "cat"],
        5.0,
        None,
    )
    .await;

    let body: Value = common::client()
        .get(&front.base)
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(body["sessions"][0]["id"], "tab1");
    assert_eq!(body["sessions"][0]["state"], "idle");

    let send = |id: &str, body: Value| {
        common::client()
            .post(format!("{}/{id}/keys", front.base))
            .bearer_auth(&token)
            .json(&body)
            .send()
    };
    // キー名と同じ文字列も、text ならそのまま入力される。
    for body in [
        json!({"text": "ls;", "enter": true}),
        json!({"text": "Escape -X", "enter": true}),
        json!({"key": "Enter"}),
    ] {
        assert_eq!(send("tab1", body).await.unwrap().status(), 200);
    }
    for body in [
        json!({}),
        json!({"key": "-X"}),
        json!({"text": "a", "key": "Up"}),
    ] {
        assert_eq!(send("tab1", body).await.unwrap().status(), 400);
    }
    assert_eq!(
        send("missing", json!({"key": "Enter"}))
            .await
            .unwrap()
            .status(),
        404
    );

    tokio::time::sleep(Duration::from_millis(500)).await;
    let screen =
        subprocess::run_cmd_safe(&["tmux", "capture-pane", "-p", "-t", &full_name], 5.0, None)
            .await
            .unwrap();
    assert!(screen.contains("ls;"), "{screen}");
    assert!(screen.contains("Escape -X"), "{screen}");
}

#[tokio::test]
async fn tokens_only_see_and_type_into_allowed_workspaces() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let limits = DirectTokenLimits {
        allowed_workspaces: Some(vec!["not-this-workspace".to_string()]),
        ..Default::default()
    };
    let (_, token) =
        front
            .state
            .auth
            .create_orchestrator_api_token("scoped", &limits, far_future());
    let full_name = format!("{}tab1", front.state.paths.tmux_prefix);
    subprocess::run_subprocess_safe(
        &["tmux", "new-session", "-d", "-s", &full_name, "cat"],
        5.0,
        None,
    )
    .await;

    let body: Value = common::client()
        .get(&front.base)
        .bearer_auth(&token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(body["sessions"], json!([]));
    let res = common::client()
        .post(format!("{}/tab1/keys", front.base))
        .bearer_auth(&token)
        .json(&json!({"key": "Enter"}))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 403);
}

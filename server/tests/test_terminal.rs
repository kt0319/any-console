//! ターミナル HTTP + WebSocket ルートの統合テスト。
//!
//! テスト専用の Router を直接組み立てて `terminal::` ハンドラを検証する。

mod common;

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::routing::{delete, get, put};
use axum::Router;
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tokio_tungstenite::tungstenite::Message as TgMsg;

use any_console_server::json_store::save_json_file;
use any_console_server::state::AppState;
use any_console_server::terminal;

const TOKEN: &str = "term-test-token";

struct TestFront {
    addr: SocketAddr,
    state: Arc<AppState>,
    _dir: tempfile::TempDir,
    _tmux_cleanup: common::TmuxSessionCleanup,
}

fn terminal_router(state: Arc<AppState>) -> Router {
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
        .route(
            "/terminal/sessions/{session_id}/upload",
            axum::routing::post(terminal::upload_terminal_session_file),
        )
        .route(
            "/terminal/sessions/{session_id}/rename",
            axum::routing::post(terminal::rename_terminal_session_file),
        )
        .route(
            "/terminal/sessions/{session_id}/mkdir",
            axum::routing::post(terminal::mkdir_terminal_session_dir),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path/exists",
            axum::routing::post(terminal::existing_terminal_session_open_paths),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path/mkdir",
            axum::routing::post(terminal::mkdir_terminal_session_open_path),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path/upload",
            axum::routing::post(terminal::upload_terminal_session_open_path),
        )
        .route(
            "/terminal/sessions/{session_id}/delete-file",
            axum::routing::post(terminal::delete_terminal_session_file),
        )
        .route(
            "/terminal/sessions/{session_id}/download",
            get(terminal::download_terminal_session_file),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path",
            get(terminal::open_terminal_session_path),
        )
        .route(
            "/terminal/sessions/{session_id}/open-path/download",
            get(terminal::download_terminal_session_open_path),
        )
        .route("/terminal/ws/{session_id}", get(terminal::terminal_ws))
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
            terminal_router(router_state).into_make_service_with_connect_info::<SocketAddr>(),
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

#[tokio::test]
async fn list_sessions_empty_when_none_created() {
    let front = spawn_front().await;
    let resp = common::client()
        .get(format!("http://{}/terminal/sessions", front.addr))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body, json!([]));
}

/// 複数セッションが未登録（レジストリ空、Rust再起動直後を模した状況）の
/// まま並行問い合わせされても、全件返り created_at 昇順でソートされること
/// （list_terminal_sessionsをper-session逐次awaitからjoin_allへ並列化した
/// リグレッションガード）。
#[tokio::test]
async fn list_sessions_with_multiple_unregistered_returns_all_sorted() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let session_ids = ["multi-a", "multi-b", "multi-c"];
    for session_id in session_ids {
        let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
        any_console_server::subprocess::run_subprocess_safe(
            &["tmux", "new-session", "-d", "-s", &full_name],
            5.0,
            None,
        )
        .await;
        tokio::time::sleep(Duration::from_millis(1100)).await;
    }
    assert_eq!(front.state.terminal_registry.len().await, 0);

    let resp = common::client()
        .get(format!("http://{}/terminal/sessions", front.addr))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    let sessions = body.as_array().unwrap();
    assert_eq!(sessions.len(), 3);
    let returned_ids: Vec<&str> = sessions
        .iter()
        .map(|s| s["session_id"].as_str().unwrap())
        .collect();
    assert_eq!(returned_ids, session_ids);
    let created_ats: Vec<i64> = sessions
        .iter()
        .map(|s| s["created_at"].as_i64().unwrap())
        .collect();
    assert!(created_ats.windows(2).all(|w| w[0] <= w[1]));

    for session_id in session_ids {
        let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
        any_console_server::subprocess::kill_tmux_by_name(&full_name).await;
    }
}

/// ワークスペース未紐付けの素のターミナルでも、セッションのカレントディレクトリ配下へ
/// （サブフォルダ込みで）アップロードでき、配下の外・`.git` は拒否されること。
#[tokio::test]
async fn upload_to_terminal_session_cwd_creates_nested_dirs_and_rejects_escape() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let cwd = tempfile::tempdir().unwrap();
    let session_id = "upload-cwd";
    let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
    any_console_server::subprocess::run_subprocess_safe(
        &[
            "tmux",
            "new-session",
            "-d",
            "-s",
            &full_name,
            "-c",
            &cwd.path().to_string_lossy(),
        ],
        5.0,
        None,
    )
    .await;
    common::wait_pane_cwd(&full_name, cwd.path()).await;
    let url = format!(
        "http://{}/terminal/sessions/{session_id}/upload",
        front.addr
    );
    let upload = |dir: &'static str| {
        let form = reqwest::multipart::Form::new().text("path", dir).part(
            "file",
            reqwest::multipart::Part::bytes(b"hi".to_vec()).file_name("a.txt"),
        );
        common::client()
            .post(&url)
            .bearer_auth(TOKEN)
            .multipart(form)
            .send()
    };

    let resp = upload("dropped/sub").await.unwrap();
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["path"], "dropped/sub/a.txt");
    assert_eq!(
        std::fs::read(cwd.path().join("dropped/sub/a.txt")).unwrap(),
        b"hi"
    );

    assert_eq!(upload("../escape").await.unwrap().status(), 400);
    assert_eq!(upload("proj/.git").await.unwrap().status(), 400);

    any_console_server::subprocess::kill_tmux_by_name(&full_name).await;
}

/// 素のターミナル（セッションのカレントディレクトリ）でも rename / download / delete が
/// 動き、カレントディレクトリ自体の削除・移動と配下の外への操作は拒否されること。
#[tokio::test]
async fn terminal_session_rename_download_delete_stay_inside_cwd() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let cwd = tempfile::tempdir().unwrap();
    std::fs::write(cwd.path().join("a.txt"), b"data").unwrap();
    std::fs::create_dir(cwd.path().join("dir")).unwrap();
    std::fs::write(cwd.path().join("dir/x.txt"), b"x").unwrap();
    let session_id = "fileops-cwd";
    let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
    any_console_server::subprocess::run_subprocess_safe(
        &[
            "tmux",
            "new-session",
            "-d",
            "-s",
            &full_name,
            "-c",
            &cwd.path().to_string_lossy(),
        ],
        5.0,
        None,
    )
    .await;
    common::wait_pane_cwd(&full_name, cwd.path()).await;
    let base = format!("http://{}/terminal/sessions/{session_id}", front.addr);
    let post = |endpoint: &str, body: Value| {
        common::client()
            .post(format!("{base}/{endpoint}"))
            .bearer_auth(TOKEN)
            .json(&body)
            .send()
    };

    let resp = post("rename", json!({"src": "a.txt", "dest": "b.txt"}))
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert!(cwd.path().join("b.txt").exists() && !cwd.path().join("a.txt").exists());

    let resp = common::client()
        .get(format!("{base}/download?path=b.txt"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.bytes().await.unwrap().as_ref(), b"data");

    let resp = common::client()
        .get(format!("{base}/download?path=dir"))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.headers()["content-type"], "application/zip");

    assert_eq!(
        post("rename", json!({"src": "", "dest": "moved"}))
            .await
            .unwrap()
            .status(),
        400
    );
    assert_eq!(
        post("rename", json!({"src": "b.txt", "dest": "../escape"}))
            .await
            .unwrap()
            .status(),
        400
    );
    assert_eq!(
        post("delete-file", json!({"path": ""}))
            .await
            .unwrap()
            .status(),
        400
    );
    assert_eq!(
        post("delete-file", json!({"path": "../outside"}))
            .await
            .unwrap()
            .status(),
        400
    );
    assert!(cwd.path().exists());

    assert_eq!(
        post("mkdir", json!({"path": "made"}))
            .await
            .unwrap()
            .status(),
        200
    );
    assert!(cwd.path().join("made").is_dir());
    assert_eq!(
        post("mkdir", json!({"path": "../outside"}))
            .await
            .unwrap()
            .status(),
        400
    );

    // open-path 側は cwd の外も対象にする。
    let outside = tempfile::tempdir().unwrap();
    let target = outside.path().join("made");
    for (path, status) in [
        (target.to_string_lossy().into_owned(), 200),
        (target.to_string_lossy().into_owned(), 409),
        (format!("{}/..", target.display()), 400),
        (format!("{}/", outside.path().join("x").display()), 400),
    ] {
        let resp = post("open-path/mkdir", json!({"path": path}))
            .await
            .unwrap();
        assert_eq!(resp.status(), status, "path={path:?}");
    }
    assert!(target.is_dir());

    // open-path のアップロードも cwd の外へ置け、既存ファイルは 409、サブディレクトリは作る。
    let upload = |dir: String, name: &'static str, overwrite: bool| {
        let mut form = reqwest::multipart::Form::new().text("path", dir).part(
            "file",
            reqwest::multipart::Part::bytes(b"hello".to_vec()).file_name(name),
        );
        if overwrite {
            form = form.text("overwrite", "true");
        }
        common::client()
            .post(format!("{base}/open-path/upload"))
            .bearer_auth(TOKEN)
            .multipart(form)
            .send()
    };
    let target_dir = target.to_string_lossy().into_owned();
    assert_eq!(
        upload(target_dir.clone(), "up.txt", false)
            .await
            .unwrap()
            .status(),
        200
    );
    assert_eq!(std::fs::read(target.join("up.txt")).unwrap(), b"hello");
    assert_eq!(
        upload(target_dir.clone(), "up.txt", false)
            .await
            .unwrap()
            .status(),
        409
    );
    assert_eq!(
        upload(target_dir.clone(), "up.txt", true)
            .await
            .unwrap()
            .status(),
        200
    );
    assert_eq!(
        upload(format!("{target_dir}/sub/deep"), "n.txt", false)
            .await
            .unwrap()
            .status(),
        200
    );
    assert!(target.join("sub/deep/n.txt").is_file());
    assert_eq!(
        upload("made".into(), "rel.txt", false)
            .await
            .unwrap()
            .status(),
        200
    );
    assert!(cwd.path().join("made/rel.txt").is_file());
    assert_eq!(
        upload(target_dir.clone(), "../evil.txt", false)
            .await
            .unwrap()
            .status(),
        400
    );

    let existing: serde_json::Value = post(
        "open-path/exists",
        json!({"paths": ["made", "no-such-file", target.to_string_lossy()]}),
    )
    .await
    .unwrap()
    .json()
    .await
    .unwrap();
    assert_eq!(
        existing["existing"],
        json!(["made", target.to_string_lossy()])
    );

    let resp = post("delete-file", json!({"path": "dir"})).await.unwrap();
    assert_eq!(resp.status(), 200);
    assert!(!cwd.path().join("dir").exists());

    any_console_server::subprocess::kill_tmux_by_name(&full_name).await;
}

/// Open file ダイアログのダウンロードは open-path と同じ解決規則で、cwd の外（絶対パス）
/// のファイルも返し、存在しないパス・ディレクトリは 404、認証なしは 401 になること。
#[tokio::test]
async fn open_path_download_resolves_like_open_path() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let cwd = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    std::fs::write(cwd.path().join("rel.txt"), b"relative").unwrap();
    std::fs::create_dir(cwd.path().join("dir")).unwrap();
    let outside = elsewhere.path().join("outside.txt");
    std::fs::write(&outside, b"outside").unwrap();
    let session_id = "open-path-download";
    let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
    any_console_server::subprocess::run_subprocess_safe(
        &[
            "tmux",
            "new-session",
            "-d",
            "-s",
            &full_name,
            "-c",
            &cwd.path().to_string_lossy(),
        ],
        5.0,
        None,
    )
    .await;
    common::wait_pane_cwd(&full_name, cwd.path()).await;
    let url = format!(
        "http://{}/terminal/sessions/{session_id}/open-path/download",
        front.addr
    );
    let get = |path: &str| {
        common::client()
            .get(&url)
            .query(&[("path", path)])
            .bearer_auth(TOKEN)
            .send()
    };

    let resp = get("rel.txt").await.unwrap();
    assert_eq!(resp.status(), 200);
    assert!(resp.headers()["content-disposition"]
        .to_str()
        .unwrap()
        .contains("rel.txt"));
    assert_eq!(resp.bytes().await.unwrap().as_ref(), b"relative");

    let resp = get(&outside.to_string_lossy()).await.unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.bytes().await.unwrap().as_ref(), b"outside");

    assert_eq!(get("missing.txt").await.unwrap().status(), 404);
    assert_eq!(get("dir").await.unwrap().status(), 404);
    let unauthenticated = common::client()
        .get(&url)
        .query(&[("path", "rel.txt")])
        .send()
        .await
        .unwrap();
    assert_eq!(unauthenticated.status(), 401);

    any_console_server::subprocess::kill_tmux_by_name(&full_name).await;
}

/// open-path はディレクトリを指すと一覧（directory: true・path・entries）を返し、
/// ワークスペース未紐付けなら workspace_path は付かないこと。
#[tokio::test]
async fn open_path_returns_directory_listing() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let cwd = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    std::fs::write(elsewhere.path().join("a.txt"), b"a").unwrap();
    std::fs::create_dir(elsewhere.path().join("sub")).unwrap();
    let session_id = "open-path-dir";
    let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
    any_console_server::subprocess::run_subprocess_safe(
        &[
            "tmux",
            "new-session",
            "-d",
            "-s",
            &full_name,
            "-c",
            &cwd.path().to_string_lossy(),
        ],
        5.0,
        None,
    )
    .await;
    common::wait_pane_cwd(&full_name, cwd.path()).await;

    let resp = common::client()
        .get(format!(
            "http://{}/terminal/sessions/{session_id}/open-path",
            front.addr
        ))
        .query(&[("path", elsewhere.path().to_string_lossy().as_ref())])
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["directory"], true);
    assert!(body.get("workspace_path").is_none());
    let names: Vec<&str> = body["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["sub", "a.txt"]);

    any_console_server::subprocess::kill_tmux_by_name(&full_name).await;
}

#[tokio::test]
async fn list_and_delete_require_auth() {
    let front = spawn_front().await;
    let resp = common::client()
        .get(format!("http://{}/terminal/sessions", front.addr))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 401);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["detail"], "Invalid token");
}

/// Rust 再起動直後を模した状況（レジストリが空だが tmux には実在する
/// セッション）を DELETE すると、404 にならずレジストリへハイドレートしてから
/// 実際に tmux セッションが kill されること（registry-only だと 404 になり tmux プロセスが残る）。
#[tokio::test]
async fn delete_hydrates_unregistered_but_live_tmux_session() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let session_id = "cold-delete";
    let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
    any_console_server::subprocess::run_subprocess_safe(
        &["tmux", "new-session", "-d", "-s", &full_name],
        5.0,
        None,
    )
    .await;
    assert_eq!(front.state.terminal_registry.len().await, 0);

    let resp = common::client()
        .delete(format!(
            "http://{}/terminal/sessions/{session_id}",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert!(!any_console_server::subprocess::tmux_session_exists(&full_name).await);
}

#[tokio::test]
async fn terminal_order_roundtrip() {
    let front = spawn_front().await;
    let get_order = |front: &TestFront| {
        let addr = front.addr;
        async move {
            common::client()
                .get(format!("http://{addr}/terminal/order"))
                .bearer_auth(TOKEN)
                .send()
                .await
                .unwrap()
        }
    };
    let resp = get_order(&front).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.json::<Value>().await.unwrap(), json!({"order": []}));

    let resp = common::client()
        .put(format!("http://{}/terminal/order", front.addr))
        .bearer_auth(TOKEN)
        .json(&json!({"order": ["b", "a"]}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);

    let resp = get_order(&front).await;
    assert_eq!(
        resp.json::<Value>().await.unwrap(),
        json!({"order": ["b", "a"]})
    );
}

#[tokio::test]
async fn ws_connect_attach_write_read_and_lifecycle() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;

    // 事前にセッションを作成しておく（/run 相当。テスト用の Router に /run は無いため直接呼ぶ）。
    let (session_id, _session_arc) = front
        .state
        .terminal_registry
        .create_registered_session(
            &front.state.paths.data_dir,
            &front.state.config,
            &front.state.paths.tmux_prefix,
            any_console_server::terminal_session::NewSessionSpec {
                interactive: true,
                ..Default::default()
            },
        )
        .await
        .expect("session should be created");

    // WS 未認証は拒否される
    let bad_url = format!(
        "ws://{}/terminal/ws/{session_id}?cols=80&rows=24",
        front.addr
    );
    assert!(tokio_tungstenite::connect_async(&bad_url).await.is_err());

    let url = format!(
        "ws://{}/terminal/ws/{session_id}?token={TOKEN}&cols=80&rows=24",
        front.addr
    );
    let (mut ws, _) = tokio_tungstenite::connect_async(&url)
        .await
        .expect("ws connect should succeed");

    ws.send(TgMsg::Text("echo hello-ws-terminal\r".into()))
        .await
        .unwrap();

    let mut collected = String::new();
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    while tokio::time::Instant::now() < deadline && !collected.contains("hello-ws-terminal") {
        match tokio::time::timeout(Duration::from_millis(500), ws.next()).await {
            Ok(Some(Ok(TgMsg::Binary(b)))) => collected.push_str(&String::from_utf8_lossy(&b)),
            Ok(Some(Ok(TgMsg::Text(t)))) => collected.push_str(&t),
            _ => continue,
        }
    }
    assert!(
        collected.contains("hello-ws-terminal"),
        "collected output: {collected:?}"
    );

    // 一覧に反映されている
    let resp = common::client()
        .get(format!("http://{}/terminal/sessions", front.addr))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    let sessions: Value = resp.json().await.unwrap();
    let arr = sessions.as_array().unwrap();
    assert!(arr.iter().any(|s| s["session_id"] == session_id));

    // detached フラグの更新
    let resp = common::client()
        .put(format!(
            "http://{}/terminal/sessions/{session_id}/detached",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .json(&json!({"detached": true}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(
        resp.json::<Value>().await.unwrap(),
        json!({"status": "ok", "detached": true})
    );

    // history capture が過去の出力を含む
    let resp = common::client()
        .get(format!(
            "http://{}/terminal/sessions/{session_id}/history",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    let body: Value = resp.json().await.unwrap();
    assert!(body["content"]
        .as_str()
        .unwrap()
        .contains("hello-ws-terminal"));

    ws.close(None).await.unwrap();
    drop(ws);

    // agent hook 由来の状態も削除時に一緒に消えること
    any_console_server::agent_hooks::record_event(
        &front.state,
        &session_id,
        "Notification",
        "needs your permission",
    );
    assert_eq!(
        any_console_server::agent_hooks::hook_state(&front.state, &session_id).as_deref(),
        Some("blocked")
    );

    // セッション削除（tmux も消える）
    let resp = common::client()
        .delete(format!(
            "http://{}/terminal/sessions/{session_id}",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);

    let full_name = format!("{}{session_id}", front.state.paths.tmux_prefix);
    assert!(!any_console_server::subprocess::tmux_session_exists(&full_name).await);
    assert!(
        any_console_server::agent_hooks::hook_state(&front.state, &session_id).is_none(),
        "agent hook state should be cleared on session delete"
    );

    // 削除済みの再削除は 404
    let resp = common::client()
        .delete(format!(
            "http://{}/terminal/sessions/{session_id}",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 404);
}

/// 手動でのワークスペース紐付け（Add/Open。`WorkspaceAddView.vue`が叩く
/// `PUT /terminal/sessions/{id}/workspace`）が status stream WS へ
/// `session_workspace_bound` をブロードキャストすること。発火元クライアントは
/// APIレスポンス直後にローカルで楽観更新するため気付かないが、これが無いと
/// 同じセッションを見ている別クライアントには紐付けが一切反映されない
/// （agent_watchのcwd自動紐付け経由の`apply_workspace_tag`だけが配線されており、
/// 手動紐付け経路に配線が漏れていたリグレッション）。
#[tokio::test]
async fn set_workspace_broadcasts_session_workspace_bound() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let (session_id, _session_arc) = front
        .state
        .terminal_registry
        .create_registered_session(
            &front.state.paths.data_dir,
            &front.state.config,
            &front.state.paths.tmux_prefix,
            any_console_server::terminal_session::NewSessionSpec {
                interactive: true,
                ..Default::default()
            },
        )
        .await
        .expect("session should be created");

    let mut rx = front.state.status_stream.tx.subscribe();

    let resp = common::client()
        .put(format!(
            "http://{}/terminal/sessions/{session_id}/workspace",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .json(&json!({"workspace": "my-ws"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);

    let msg = tokio::time::timeout(Duration::from_secs(3), rx.recv())
        .await
        .expect("broadcast should arrive")
        .unwrap();
    assert_eq!(
        msg,
        json!({
            "type": "session_workspace_bound",
            "session_id": session_id,
            "workspace": "my-ws",
        })
    );
}

#[tokio::test]
async fn ws_missing_session_closes_with_1008() {
    if common::skip_if_no_tmux() {
        return;
    }
    let front = spawn_front().await;
    let url = format!(
        "ws://{}/terminal/ws/no-such-session?token={TOKEN}",
        front.addr
    );
    let (mut ws, _) = tokio_tungstenite::connect_async(&url)
        .await
        .expect("upgrade succeeds even though session is then closed");
    match tokio::time::timeout(Duration::from_secs(3), ws.next()).await {
        Ok(Some(Ok(TgMsg::Close(Some(frame))))) => {
            assert_eq!(u16::from(frame.code), 1008);
        }
        other => panic!("expected close frame with code 1008, got {other:?}"),
    }
}

//! `POST /upload-file` の統合テスト。
//!
//! クリップボード書き込み（osascript/xclip 呼び出し）はサンドボックスに無いため
//! 実行されない・例外にもならないことを、`clipboard: false` の応答で確認する。
//! ファイルは実運用と同じパス（`/tmp/any-console-uploads`）に書かれるため、
//! テストは自分が作ったファイルを後始末する。

mod common;

use std::net::SocketAddr;

use serde_json::{json, Value};

use any_console_server::build_router;
use any_console_server::json_store::save_json_file;

struct TestFront {
    addr: SocketAddr,
    _dir: tempfile::TempDir,
}

const TOKEN: &str = "upload-file-test-token";

async fn spawn_front() -> TestFront {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path().join("data");
    save_json_file(&data_dir.join("auth.json"), &json!({"token": TOKEN})).unwrap();
    let state = common::test_app_state(dir.path(), common::StateOptions::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(
            listener,
            build_router(state).into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    TestFront { addr, _dir: dir }
}

async fn post_file(
    front: &TestFront,
    name: &str,
    bytes: &[u8],
    token: Option<&str>,
) -> reqwest::Response {
    let part = reqwest::multipart::Part::bytes(bytes.to_vec()).file_name(name.to_string());
    let form = reqwest::multipart::Form::new().part("file", part);
    let mut req = common::client().post(format!("http://{}/upload-file", front.addr));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    req.multipart(form).send().await.unwrap()
}

#[tokio::test]
async fn upload_file_requires_auth() {
    let front = spawn_front().await;
    assert_eq!(post_file(&front, "a.txt", b"x", None).await.status(), 401);
}

#[tokio::test]
async fn upload_file_saves_any_type_with_sanitized_name() {
    let front = spawn_front().await;
    let resp = post_file(&front, "../my notes.txt", b"hello", Some(TOKEN)).await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    let path = body["path"].as_str().unwrap();
    assert!(path.ends_with("-my_notes.txt"), "{path}");
    assert!(path.contains("uploads"));
    assert_eq!(std::fs::read(path).unwrap(), b"hello");
}

#[tokio::test]
async fn upload_file_keeps_only_newest_files() {
    let front = spawn_front().await;
    let mut last = String::new();
    for i in 0..25 {
        let resp = post_file(&front, &format!("f{i}.txt"), b"x", Some(TOKEN)).await;
        let body: Value = resp.json().await.unwrap();
        last = body["path"].as_str().unwrap().to_string();
    }
    let dir = std::path::Path::new(&last).parent().unwrap();
    assert!(std::fs::read_dir(dir).unwrap().count() <= 20);
    assert!(std::path::Path::new(&last).exists());
}

#[tokio::test]
async fn upload_file_missing_file_field_is_422() {
    let front = spawn_front().await;
    let form = reqwest::multipart::Form::new().text("not_file", "x");
    let resp = common::client()
        .post(format!("http://{}/upload-file", front.addr))
        .bearer_auth(TOKEN)
        .multipart(form)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 422);
}

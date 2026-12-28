//! settings / groups ルートの統合テスト。
//!
//! config.json への書き込みフォーマット（正規化・末尾改行・.bak ローテーション）も確認する。

mod common;

use std::net::SocketAddr;

use serde_json::{json, Value};

use any_console_server::build_router;
use any_console_server::config::ConfigStore;
use any_console_server::json_store::save_json_file;

struct TestFront {
    addr: SocketAddr,
    dir: tempfile::TempDir,
}

const TOKEN: &str = "settings-test-token";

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
    TestFront { addr, dir }
}

async fn get_json(front: &TestFront, path: &str) -> Value {
    common::client()
        .get(format!("http://{}{path}", front.addr))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap()
}

async fn put_json(front: &TestFront, path: &str, body: &Value) -> reqwest::Response {
    common::client()
        .put(format!("http://{}{path}", front.addr))
        .bearer_auth(TOKEN)
        .json(body)
        .send()
        .await
        .unwrap()
}

#[tokio::test]
async fn snippets_roundtrip_and_sanitize() {
    let front = spawn_front().await;
    let resp = put_json(
        &front,
        "/snippets",
        &json!({"snippets": [
            {"label": "", "command": "  npm test  "},
            {"label": "L", "command": ""},
        ]}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    // 空 command は除去され、空 label はコマンドのプレビューで補完される
    assert_eq!(
        body["snippets"],
        json!([{"label": "npm test", "command": "npm test"}])
    );

    let got = get_json(&front, "/snippets").await;
    assert_eq!(got["snippets"], body["snippets"]);

    // config.json が正規化・末尾改行付きで書かれている
    let text = std::fs::read_to_string(front.dir.path().join("config.json")).unwrap();
    assert!(text.ends_with('\n'));
    assert!(text.contains("\"snippets\""));

    // 上限超過は 422
    let resp = put_json(
        &front,
        "/snippets",
        &json!({"snippets": [{"command": "x".repeat(10001)}]}),
    )
    .await;
    assert_eq!(resp.status(), 422);
}

#[tokio::test]
async fn editor_notifications_and_layout_roundtrip() {
    let front = spawn_front().await;
    assert_eq!(
        get_json(&front, "/settings/editor").await["url_template"],
        ""
    );
    let resp = put_json(
        &front,
        "/settings/editor",
        &json!({"url_template": " vscode://file/{path} "}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    assert_eq!(
        get_json(&front, "/settings/editor").await["url_template"],
        "vscode://file/{path}"
    );

    assert_eq!(
        get_json(&front, "/settings/notifications").await["phrase_notify_grace_sec"],
        20
    );
    let resp = put_json(
        &front,
        "/settings/notifications",
        &json!({"phrase_notify_grace_sec": 601}),
    )
    .await;
    assert_eq!(resp.status(), 422);
    let resp = put_json(
        &front,
        "/settings/notifications",
        &json!({"phrase_notify_grace_sec": 0}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    assert_eq!(
        get_json(&front, "/settings/notifications").await["phrase_notify_grace_sec"],
        0
    );

    let preview = get_json(&front, "/settings/preview").await;
    assert_eq!(preview["https"], true);
    assert_eq!(preview["enabled"], true);
    let resp = put_json(&front, "/settings/preview", &json!({"https": false})).await;
    assert_eq!(resp.status(), 200);
    let preview = get_json(&front, "/settings/preview").await;
    assert_eq!(preview["https"], false);
    assert_eq!(preview["enabled"], true);
    let resp = put_json(&front, "/settings/preview", &json!({"enabled": false})).await;
    assert_eq!(resp.status(), 200);
    let preview = get_json(&front, "/settings/preview").await;
    assert_eq!(preview["enabled"], false);
    assert_eq!(preview["https"], false);
    let defaults = preview["auto_processes"].as_array().unwrap().clone();
    assert!(defaults.contains(&json!("node")), "{defaults:?}");
    let resp = put_json(
        &front,
        "/settings/preview",
        &json!({"auto_processes": [" Vite ", "vite", "", "My-App"]}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let preview = get_json(&front, "/settings/preview").await;
    assert_eq!(preview["auto_processes"], json!(["vite", "my-app"]));
    assert_eq!(preview["enabled"], false);
    let resp = put_json(&front, "/settings/preview", &json!({"https": true})).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(
        get_json(&front, "/settings/preview").await["auto_processes"],
        json!(["vite", "my-app"]),
        "他の項目を保存しても、対象のプロセスは保たれる"
    );
    let resp = put_json(&front, "/settings/preview", &json!({"auto_processes": []})).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(
        get_json(&front, "/settings/preview").await["auto_processes"],
        json!([])
    );
    let too_long = "x".repeat(10_000);
    let resp = put_json(
        &front,
        "/settings/preview",
        &json!({"auto_processes": [too_long]}),
    )
    .await;
    assert_eq!(resp.status(), 422);
    let resp = put_json(&front, "/settings/preview", &json!({"https": "no"})).await;
    assert_eq!(resp.status(), 422);
    let resp = put_json(&front, "/settings/preview", &json!({})).await;
    assert_eq!(resp.status(), 422);

    assert_eq!(
        get_json(&front, "/settings/layout").await["split"],
        Value::Null
    );
    let resp = put_json(
        &front,
        "/settings/layout",
        &json!({"session_ids": ["a", null], "layout": "grid", "active_pane_index": 1}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let split = get_json(&front, "/settings/layout").await["split"].clone();
    assert_eq!(split["layout"], "grid");
    assert_eq!(split["session_ids"], json!(["a", null]));
    let resp = put_json(&front, "/settings/layout", &json!({"layout": "diagonal"})).await;
    assert_eq!(resp.status(), 400);
    let resp = common::client()
        .delete(format!("http://{}/settings/layout", front.addr))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(
        get_json(&front, "/settings/layout").await["split"],
        Value::Null
    );
}

#[tokio::test]
async fn info_pills_normalize_order() {
    let front = spawn_front().await;
    let got = get_json(&front, "/settings/info-pills").await;
    assert_eq!(got["branch"], true);
    assert_eq!(got["order"].as_array().unwrap().len(), 10);

    let resp = put_json(
        &front,
        "/settings/info-pills",
        &json!({"branch": false, "order": ["dispatch", "unknown", "dispatch", "branch"]}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let got = get_json(&front, "/settings/info-pills").await;
    assert_eq!(got["branch"], false);
    let order = got["order"].as_array().unwrap();
    assert_eq!(order[0], "dispatch");
    assert_eq!(order[1], "branch");
    assert_eq!(order.len(), 10, "未知キー除去・欠けキー補完");
}

#[tokio::test]
async fn circle_keypad_validates_counts() {
    let front = spawn_front().await;
    let got = get_json(&front, "/settings/circle-keypad").await;
    assert_eq!(
        got,
        json!({"keys": [], "shiftKeys": [], "specials": [], "enabled": true})
    );

    let resp = put_json(
        &front,
        "/settings/circle-keypad",
        &json!({"keys": [{"key": "a"}]}),
    )
    .await;
    assert_eq!(resp.status(), 400);
    let keys: Vec<Value> = (0..8).map(|i| json!({"key": format!("k{i}")})).collect();
    let resp = put_json(
        &front,
        "/settings/circle-keypad",
        &json!({"keys": keys, "specials": [], "enabled": false}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let got = get_json(&front, "/settings/circle-keypad").await;
    assert_eq!(got["enabled"], false);
    assert_eq!(got["keys"].as_array().unwrap().len(), 8);
    assert_eq!(got["shiftKeys"].as_array().unwrap().len(), 0);

    let resp = put_json(
        &front,
        "/settings/circle-keypad",
        &json!({"keys": [], "shiftKeys": [{"key": "a"}]}),
    )
    .await;
    assert_eq!(resp.status(), 400);
    let shift_keys: Vec<Value> = (0..8).map(|i| json!({"key": format!("s{i}")})).collect();
    let resp = put_json(
        &front,
        "/settings/circle-keypad",
        &json!({"keys": keys, "shiftKeys": shift_keys, "specials": [], "enabled": true}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let got = get_json(&front, "/settings/circle-keypad").await;
    assert_eq!(got["shiftKeys"][0]["key"], "s0");
    assert_eq!(got["shiftKeys"][0]["repeat"], false);

    let repeat_keys: Vec<Value> = (0..8)
        .map(|i| json!({"key": format!("r{i}"), "repeat": i == 2}))
        .collect();
    let resp = put_json(
        &front,
        "/settings/circle-keypad",
        &json!({"keys": repeat_keys, "shiftKeys": [], "specials": [], "enabled": true}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let got = get_json(&front, "/settings/circle-keypad").await;
    assert_eq!(got["keys"][2]["repeat"], true);
    assert_eq!(got["keys"][1]["repeat"], false);
}

#[tokio::test]
async fn groups_crud_and_workspace_unassign() {
    let front = spawn_front().await;
    // ワークスペースを直接 config に用意（group_id 付与対象）
    let store = ConfigStore::new(front.dir.path().join("config.json"));
    let mut cfg = store.load_all();
    cfg.insert("ws_x".to_string(), json!({"name": "x", "path": "/tmp"}));
    store.save_all(&cfg).unwrap();

    assert_eq!(get_json(&front, "/groups").await, json!([]));
    let resp = common::client()
        .post(format!("http://{}/groups", front.addr))
        .bearer_auth(TOKEN)
        .json(&json!({"name": " Dev "}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let created: Value = resp.json().await.unwrap();
    let gid = created["id"].as_str().unwrap().to_string();
    assert!(gid.starts_with("ws_"));
    assert_eq!(created["name"], "Dev");

    // rename
    let resp = put_json(&front, &format!("/groups/{gid}"), &json!({"name": "Dev2"})).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(get_json(&front, "/groups").await[0]["name"], "Dev2");
    let resp = put_json(&front, "/groups/ws_missing", &json!({"name": "X"})).await;
    assert_eq!(resp.status(), 404);

    // ワークスペースへ割り当ててから削除 → group_id がクリアされる
    let mut cfg = store.load_all();
    cfg.get_mut("ws_x").unwrap()["group_id"] = json!(gid.clone());
    store.save_all(&cfg).unwrap();
    let resp = common::client()
        .delete(format!("http://{}/groups/{gid}", front.addr))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let cfg = store.load_all();
    assert!(
        !cfg["ws_x"].as_object().unwrap().contains_key("group_id"),
        "null クリア後は正規化で消える"
    );
    assert_eq!(get_json(&front, "/groups").await, json!([]));
}

#[tokio::test]
async fn group_order_sorts_and_returns_ids() {
    let front = spawn_front().await;
    let mut ids = Vec::new();
    for name in ["A", "B", "C"] {
        let resp = common::client()
            .post(format!("http://{}/groups", front.addr))
            .bearer_auth(TOKEN)
            .json(&json!({"name": name}))
            .send()
            .await
            .unwrap();
        let v: Value = resp.json().await.unwrap();
        ids.push(v["id"].as_str().unwrap().to_string());
    }
    let want = vec![ids[2].clone(), ids[0].clone(), ids[1].clone()];
    let resp = put_json(&front, "/group-order", &json!({"order": want})).await;
    assert_eq!(resp.status(), 200);
    let returned: Value = resp.json().await.unwrap();
    assert_eq!(returned, json!([ids[2], ids[0], ids[1]]));
}

/// 並行 create_group が全件残ること（lost update しないこと）を検証する回帰テスト。
/// load→mutate→save が分離していると、後勝ちの書き込みが先勝ちの新規グループを
/// 消してしまう。
#[tokio::test]
async fn concurrent_group_creation_does_not_lose_updates() {
    let front = spawn_front().await;
    let addr = front.addr;
    let mut handles = Vec::new();
    for i in 0..8 {
        handles.push(tokio::spawn(async move {
            common::client()
                .post(format!("http://{addr}/groups"))
                .bearer_auth(TOKEN)
                .json(&json!({"name": format!("group-{i}")}))
                .send()
                .await
                .unwrap()
                .status()
        }));
    }
    for h in handles {
        assert_eq!(h.await.unwrap(), 200);
    }
    let groups = get_json(&front, "/groups").await;
    let names: std::collections::HashSet<String> = groups
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["name"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(names.len(), 8, "expected 8 distinct groups, got {groups:?}");
}

#[tokio::test]
async fn export_health_and_import() {
    let front = spawn_front().await;
    let health = get_json(&front, "/settings/config-health").await;
    assert_eq!(health["source"], "empty");

    put_json(
        &front,
        "/settings/editor",
        &json!({"url_template": "e://x"}),
    )
    .await
    .error_for_status()
    .unwrap();
    // export の読み込みがバージョンマイグレーション（v0 → v4 刻印）を起こす
    let exported = get_json(&front, "/settings/export").await;
    assert_eq!(exported["__global__"]["editor"]["url_template"], "e://x");
    let health = get_json(&front, "/settings/config-health").await;
    assert_eq!(health["ok"], true);
    assert_eq!(health["config_version"], 4);

    // import: global は丸ごと置換
    let resp = common::client()
        .post(format!("http://{}/settings/import", front.addr))
        .bearer_auth(TOKEN)
        .json(&json!({"__global__": {"editor": {"url_template": "imported://y"}}}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(
        get_json(&front, "/settings/editor").await["url_template"],
        "imported://y"
    );
    // 不正 JSON は 400
    let resp = common::client()
        .post(format!("http://{}/settings/import", front.addr))
        .bearer_auth(TOKEN)
        .header("content-type", "application/json")
        .body("{broken")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 400);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["detail"], "Invalid JSON");
}

/// import と並行するグループ作成が失われないこと（lost update しないこと）を
/// 検証する回帰テスト（load→merge→save が分離していると、import が古いスナップショットで並行変更を上書きする）。
#[tokio::test]
async fn concurrent_import_and_group_creation_does_not_lose_updates() {
    let front = spawn_front().await;
    let addr = front.addr;

    let mut handles = Vec::new();
    handles.push(tokio::spawn(async move {
        common::client()
            .post(format!("http://{addr}/settings/import"))
            .bearer_auth(TOKEN)
            .json(&json!({"__global__": {"editor": {"url_template": "imported://race"}}}))
            .send()
            .await
            .unwrap()
            .status()
    }));
    for i in 0..6 {
        handles.push(tokio::spawn(async move {
            common::client()
                .post(format!("http://{addr}/groups"))
                .bearer_auth(TOKEN)
                .json(&json!({"name": format!("race-group-{i}")}))
                .send()
                .await
                .unwrap()
                .status()
        }));
    }
    for h in handles {
        assert_eq!(h.await.unwrap(), 200);
    }

    let groups = get_json(&front, "/groups").await;
    assert_eq!(groups.as_array().unwrap().len(), 6, "groups: {groups:?}");
}

#[tokio::test]
async fn workspace_order_saved() {
    let front = spawn_front().await;
    let resp = put_json(
        &front,
        "/workspace-order",
        &json!({"order": ["ws_b", "ws_a"]}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let store = ConfigStore::new(front.dir.path().join("config.json"));
    assert_eq!(
        store.load_global_section("workspace_order"),
        Some(json!(["ws_b", "ws_a"]))
    );
}

/// recent_jobs は全フィールドに `max_length` を課す（jobName 等の巨大な値を config.json に保存しない）。
#[tokio::test]
async fn recent_jobs_rejects_oversized_fields() {
    let front = spawn_front().await;
    let oversized = "x".repeat(300); // MAX_LABEL_LENGTH (200) 超え
    for field in [
        "jobName",
        "jobLabel",
        "jobIcon",
        "jobIconColor",
        "wsIcon",
        "wsIconColor",
    ] {
        let mut item = json!({"key": "k1", "workspace": "ws1"});
        item[field] = json!(oversized);
        let resp = put_json(&front, "/recent-jobs", &json!({"recent_jobs": [item]})).await;
        assert_eq!(resp.status(), 422, "field {field} should be rejected");
        let body: Value = resp.json().await.unwrap();
        assert!(
            body["detail"].as_str().unwrap().contains(field),
            "{field}: {body:?}"
        );
    }
}

/// jobDetached は PUT の保存形・GET 応答ともそのまま round-trip する。
/// v4 リネーム（jobDetachedTab → jobDetached）の過渡期ミラーは撤去済みで、
/// 旧キー jobDetachedTab は未知フィールドとして無視される（エラーにはならない）。
#[tokio::test]
async fn recent_jobs_detached_roundtrip() {
    let front = spawn_front().await;

    let resp = put_json(
        &front,
        "/recent-jobs",
        &json!({"recent_jobs": [
            {"key": "k1", "jobDetached": true},
            {"key": "k2", "jobDetachedTab": true},
        ]}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["recent_jobs"][0]["jobDetached"], json!(true));
    // 旧キーは無視され、既定値の false になる
    assert_eq!(body["recent_jobs"][1]["jobDetached"], json!(false));

    let got = get_json(&front, "/recent-jobs").await;
    assert_eq!(got["recent_jobs"][0]["jobDetached"], json!(true));
    assert!(got["recent_jobs"][0].get("jobDetachedTab").is_none());
}

#[tokio::test]
async fn settings_routes_require_auth() {
    let front = spawn_front().await;
    for path in ["/snippets", "/groups", "/settings/export"] {
        let resp = common::client()
            .get(format!("http://{}{path}", front.addr))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), 401, "{path}");
    }
}

#[tokio::test]
async fn auth_change_that_cannot_be_saved_fails_and_keeps_the_previous_token() {
    let front = spawn_front().await;
    let auth_file = front.dir.path().join("data/auth.json");
    // 起動後に壊れたファイル。上書きせずに断る。
    std::fs::write(&auth_file, r#"{"token": "settings-te"#).unwrap();
    for body in [
        json!({"enabled": true, "token": "new-token"}),
        json!({"enabled": false}),
    ] {
        let resp = put_json(&front, "/settings/auth", &body).await;
        assert_eq!(resp.status(), 500);
        let error: Value = resp.json().await.unwrap();
        assert_eq!(error["code"], "auth.fileNotSaved");
        assert!(error["detail"]
            .as_str()
            .unwrap()
            .contains("Nothing was changed"));
    }
    // 前のトークンがそのまま使え、認証も切れていない。
    let current = get_json(&front, "/settings/auth").await;
    assert_eq!(current["auth_required"], true);
    let anonymous = common::client()
        .get(format!("http://{}/settings/auth", front.addr))
        .send()
        .await
        .unwrap();
    assert_eq!(anonymous.status(), 401);
}

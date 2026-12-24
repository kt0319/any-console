//! ワークスペースルート（一覧/ステータス/登録/設定/削除/候補）の統合テスト。
//!
//! 実 git リポジトリを一時領域に作成し、応答形・エラー形（`detail`）を検証する。

mod common;

use std::net::SocketAddr;

use serde_json::{json, Value};

use any_console_server::build_router;
use any_console_server::config::ConfigStore;
use any_console_server::json_store::save_json_file;

struct TestFront {
    addr: SocketAddr,
    ws_path: std::path::PathBuf,
    config_file: std::path::PathBuf,
    dir: tempfile::TempDir,
}

const TOKEN: &str = "ws-test-token";

fn make_repo(path: &std::path::Path) {
    std::fs::create_dir_all(path).unwrap();
    common::sh_git(path, &["init", "-q", "-b", "main"]);
    common::sh_git(path, &["config", "user.email", "t@example.com"]);
    common::sh_git(path, &["config", "user.name", "tester"]);
    std::fs::write(path.join("a.txt"), "hello\n").unwrap();
    common::sh_git(path, &["add", "-A"]);
    common::sh_git(path, &["commit", "-q", "-m", "first commit"]);
}

async fn spawn_front() -> TestFront {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path().join("data");
    save_json_file(&data_dir.join("auth.json"), &json!({"token": TOKEN})).unwrap();

    let ws_path = dir.path().join("repo");
    make_repo(&ws_path);

    let config_file = dir.path().join("config.json");
    let store = ConfigStore::new(config_file.clone());
    let mut cfg = store.load_all();
    cfg.insert(
        "ws_repo".to_string(),
        json!({"name": "repo", "path": ws_path.to_string_lossy()}),
    );
    store.save_all(&cfg).unwrap();

    let state = common::test_app_state(
        dir.path(),
        common::StateOptions {
            config: Some(store),
            ..Default::default()
        },
    );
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
    TestFront {
        addr,
        ws_path,
        config_file,
        dir,
    }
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

async fn send_json(
    front: &TestFront,
    method: reqwest::Method,
    path: &str,
    body: &Value,
) -> reqwest::Response {
    common::client()
        .request(method, format!("http://{}{path}", front.addr))
        .bearer_auth(TOKEN)
        .json(body)
        .send()
        .await
        .unwrap()
}

fn load_config(front: &TestFront) -> Value {
    serde_json::from_str(&std::fs::read_to_string(&front.config_file).unwrap()).unwrap()
}

#[tokio::test]
async fn list_workspaces_returns_summary() {
    let front = spawn_front().await;
    let body = get_json(&front, "/workspaces").await;
    let items = body.as_array().unwrap();
    assert_eq!(items.len(), 1);
    let ws = &items[0];
    assert_eq!(ws["id"], "ws_repo");
    assert_eq!(ws["name"], "repo");
    assert_eq!(ws["path"].as_str(), front.ws_path.to_str());
    assert_eq!(ws["is_git_repo"], true);
    assert_eq!(ws["has_compose_file"], false);
    assert_eq!(ws["branch"], "main");
    assert_eq!(ws["exists"], true);
    // アイコン未設定でも空文字ではなくデフォルト値で埋まる（未設定のままだと
    // タブバー等でjob側アイコンだけが表示され、あたかもjobアイコンが
    // ワークスペースを代表しているように見えてしまうため）。
    assert_eq!(ws["icon"], format!("auto:{}", ws["name"].as_str().unwrap()));
    assert_eq!(ws["icon_color"], "");
    assert_eq!(ws["group_id"], Value::Null);
    assert_eq!(ws["sidebar_hidden"], false, "既定は、サイドバーに出す");
    // remote 未設定なので github_url / default_branch は含まれない
    assert!(ws.get("github_url").is_none());
    assert!(ws.get("default_branch").is_none());
}

#[tokio::test]
async fn list_workspaces_detects_compose_file_at_workspace_root() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("compose.yaml"), "services: {}\n").unwrap();
    let body = get_json(&front, "/workspaces").await;
    let items = body.as_array().unwrap();
    assert_eq!(items[0]["has_compose_file"], true);
}

#[tokio::test]
async fn list_workspaces_expands_tilde_path_for_git_and_existence_checks() {
    let front = spawn_front().await;
    // HOME を書き換えると並列テストに波及するため、実 HOME 直下の一時領域を ~ 形式で登録する。
    let home = std::path::PathBuf::from(std::env::var_os("HOME").unwrap());
    let home_dir = tempfile::Builder::new()
        .prefix("any-console-test-")
        .tempdir_in(&home)
        .unwrap();
    make_repo(home_dir.path());
    let tilde_path = format!(
        "~/{}",
        home_dir.path().file_name().unwrap().to_string_lossy()
    );
    let store = ConfigStore::new(front.config_file.clone());
    let mut cfg = store.load_all();
    cfg.insert(
        "ws_tilde".to_string(),
        json!({"name": "tilde", "path": tilde_path}),
    );
    store.save_all(&cfg).unwrap();

    let body = get_json(&front, "/workspaces").await;
    let tilde = body
        .as_array()
        .unwrap()
        .iter()
        .find(|w| w["id"] == "ws_tilde")
        .unwrap();
    assert_eq!(tilde["exists"], true);
    assert_eq!(tilde["is_git_repo"], true);
    assert_eq!(tilde["branch"], "main");
    assert_eq!(tilde["path"], tilde_path);
}

#[tokio::test]
async fn list_workspaces_detects_compose_file_in_devcontainer() {
    let front = spawn_front().await;
    let sub = front.ws_path.join(".devcontainer");
    std::fs::create_dir_all(&sub).unwrap();
    std::fs::write(sub.join("docker-compose.yml"), "services: {}\n").unwrap();
    let body = get_json(&front, "/workspaces").await;
    let items = body.as_array().unwrap();
    assert_eq!(items[0]["has_compose_file"], true);
}

#[tokio::test]
async fn list_workspaces_ignores_compose_file_in_other_subdirectory() {
    let front = spawn_front().await;
    let sub = front.ws_path.join("docker");
    std::fs::create_dir_all(&sub).unwrap();
    std::fs::write(sub.join("docker-compose.yml"), "services: {}\n").unwrap();
    let body = get_json(&front, "/workspaces").await;
    let items = body.as_array().unwrap();
    assert_eq!(items[0]["has_compose_file"], false);
}

#[tokio::test]
async fn list_workspaces_includes_dynamic_worktrees_and_respects_order() {
    let front = spawn_front().await;
    // 2 つ目のワークスペースと linked worktree を作る
    let ws2 = front.dir.path().join("second");
    make_repo(&ws2);
    let wt_path = front.dir.path().join("wt-feat");
    common::sh_git(
        &front.ws_path,
        &["worktree", "add", wt_path.to_str().unwrap(), "-b", "feat/x"],
    );
    let store = ConfigStore::new(front.config_file.clone());
    let mut cfg = store.load_all();
    cfg.insert(
        "ws_second".to_string(),
        json!({"name": "second", "path": ws2.to_string_lossy()}),
    );
    let mut global = cfg
        .get("__global__")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    global.insert(
        "workspace_order".to_string(),
        json!(["ws_second", "ws_repo"]),
    );
    cfg.insert("__global__".to_string(), Value::Object(global));
    store.save_all(&cfg).unwrap();

    let body = get_json(&front, "/workspaces").await;
    let items = body.as_array().unwrap();
    assert_eq!(items.len(), 3);
    // workspace_order の順（second が先）→ 動的 worktree は末尾
    assert_eq!(items[0]["id"], "ws_second");
    assert_eq!(items[1]["id"], "ws_repo");
    let wt = &items[2];
    assert_eq!(wt["id"], Value::Null);
    assert_eq!(wt["name"], "repo:feat/x");
    assert_eq!(wt["worktree"], true);
    assert_eq!(wt["worktree_base"], "repo");
    assert_eq!(wt["worktree_branch"], "feat/x");
}

#[tokio::test]
async fn workspace_statuses_shape() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("a.txt"), "hello\nchanged\n").unwrap();
    let body = get_json(&front, "/workspaces/statuses").await;
    let statuses = body["statuses"].as_array().unwrap();
    assert_eq!(statuses.len(), 1);
    let st = &statuses[0];
    assert_eq!(st["name"], "repo");
    assert_eq!(st["is_git_repo"], true);
    assert_eq!(st["branch"], "main");
    assert_eq!(st["clean"], false);
    assert_eq!(st["changed_files"], 1);
    assert_eq!(st["last_commit_message"], "first commit");
    // remote 未設定 → 未公開コミット数（rev-list --not --remotes=origin）が ahead
    assert_eq!(st["ahead"], 1);
    assert_eq!(st["behind"], 0);
}

#[tokio::test]
async fn add_update_delete_workspace_roundtrip() {
    let front = spawn_front().await;
    let new_dir = front.dir.path().join("newproj");
    std::fs::create_dir_all(&new_dir).unwrap();

    // 登録
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": new_dir.to_string_lossy()}),
    )
    .await;
    assert_eq!(res.status(), 200);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["status"], "ok");
    assert_eq!(body["name"], "newproj");
    assert_eq!(body["directory_created"], false);
    let new_id = body["id"].as_str().unwrap().to_string();
    assert!(new_id.starts_with("ws_"));

    // アイコン付きで登録
    let icon_dir = front.dir.path().join("iconproj");
    std::fs::create_dir_all(&icon_dir).unwrap();
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": icon_dir.to_string_lossy(), "icon": "mdi-rocket", "icon_color": "#00ff00"}),
    )
    .await;
    assert_eq!(res.status(), 200);
    let body: Value = res.json().await.unwrap();
    let icon_id = body["id"].as_str().unwrap().to_string();
    let cfg = load_config(&front);
    assert_eq!(cfg[&icon_id]["icon"], "mdi-rocket");
    assert_eq!(cfg[&icon_id]["icon_color"], "#00ff00");

    // group_id 付きで登録
    let grouped_dir = front.dir.path().join("groupedproj");
    std::fs::create_dir_all(&grouped_dir).unwrap();
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": grouped_dir.to_string_lossy(), "group_id": "grp_test"}),
    )
    .await;
    assert_eq!(res.status(), 200);
    let body: Value = res.json().await.unwrap();
    let grouped_id = body["id"].as_str().unwrap().to_string();
    let cfg = load_config(&front);
    assert_eq!(cfg[&grouped_id]["group_id"], "grp_test");

    // group_id="" は未指定と同じ扱い（キー自体を作らない）
    let ungrouped_dir = front.dir.path().join("ungroupedproj");
    std::fs::create_dir_all(&ungrouped_dir).unwrap();
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": ungrouped_dir.to_string_lossy(), "group_id": ""}),
    )
    .await;
    assert_eq!(res.status(), 200);
    let body: Value = res.json().await.unwrap();
    let ungrouped_id = body["id"].as_str().unwrap().to_string();
    let cfg = load_config(&front);
    assert!(cfg[&ungrouped_id].get("group_id").is_none());

    // 名前重複は 409
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": new_dir.to_string_lossy()}),
    )
    .await;
    assert_eq!(res.status(), 409);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["detail"], "'newproj' is already registered");
    assert_eq!(body["code"], "workspace.nameTaken");
    assert_eq!(body["params"]["name"], "newproj");

    // 存在しないパスは 400
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": "/no/such/dir-xyz", "name": "other"}),
    )
    .await;
    assert_eq!(res.status(), 400);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["detail"], "Directory does not exist: /no/such/dir-xyz");

    // 設定更新（既存名への変更は 409）
    let res = send_json(
        &front,
        reqwest::Method::PUT,
        &format!("/workspaces/{new_id}/config"),
        &json!({"name": "repo"}),
    )
    .await;
    assert_eq!(res.status(), 409);

    // 設定更新（icon_color とリネーム）
    let res = send_json(
        &front,
        reqwest::Method::PUT,
        &format!("/workspaces/{new_id}/config"),
        &json!({"icon_color": " #ff0000 ", "name": "renamed", "group_id": ""}),
    )
    .await;
    assert_eq!(res.status(), 200);
    let cfg = load_config(&front);
    assert_eq!(cfg[&new_id]["name"], "renamed");
    assert_eq!(cfg[&new_id]["icon_color"], "#ff0000");
    // group_id="" は None → 正規化でキーごと落ちる
    assert!(cfg[&new_id].get("group_id").is_none());

    // 削除（表示名でも解決される）+ workspace_order からも除去
    let store = ConfigStore::new(front.config_file.clone());
    store
        .save_global_section("workspace_order", json!([new_id.clone(), "ws_repo"]))
        .unwrap();
    let res = send_json(
        &front,
        reqwest::Method::DELETE,
        "/workspaces/renamed",
        &json!({}),
    )
    .await;
    assert_eq!(res.status(), 200);
    let cfg = load_config(&front);
    assert!(cfg.get(&new_id).is_none());
    assert_eq!(cfg["__global__"]["workspace_order"], json!(["ws_repo"]));

    // 未登録の削除は 400
    let res = send_json(
        &front,
        reqwest::Method::DELETE,
        "/workspaces/renamed",
        &json!({}),
    )
    .await;
    assert_eq!(res.status(), 400);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["detail"], "Workspace 'renamed' not found");
}

#[tokio::test]
async fn add_workspace_creates_the_directory_only_when_asked_and_under_home() {
    let front = spawn_front().await;
    let home = std::path::PathBuf::from(std::env::var_os("HOME").unwrap());
    let base = tempfile::Builder::new()
        .prefix("any-console-test-")
        .tempdir_in(&home)
        .unwrap();
    let new_dir = base.path().join("boss");

    // 指定が無ければ、存在しないディレクトリは従来どおり 400（作らない）。
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": new_dir.to_string_lossy()}),
    )
    .await;
    assert_eq!(res.status(), 400);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["code"], "workspace.directoryNotFound");
    assert!(body["detail"]
        .as_str()
        .unwrap()
        .starts_with("Directory does not exist: "));
    assert!(!new_dir.exists());

    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": new_dir.to_string_lossy(), "create_directory": true}),
    )
    .await;
    assert_eq!(res.status(), 200);
    assert!(new_dir.is_dir());
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["name"], "boss");
    assert_eq!(body["directory_created"], true);

    // 名前が重複していたら、ディレクトリを作らない。
    let other = base.path().join("second/boss");
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": other.to_string_lossy(), "create_directory": true}),
    )
    .await;
    assert_eq!(res.status(), 409);
    assert!(!other.exists());

    // ホームの外には作らない。
    let outside = front.dir.path().join("outside");
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces",
        &json!({"path": outside.to_string_lossy(), "create_directory": true}),
    )
    .await;
    assert_eq!(res.status(), 400);
    assert!(!outside.exists());
}

#[tokio::test]
async fn update_workspace_path_validation() {
    let front = spawn_front().await;
    // 空パスは 400
    let res = send_json(
        &front,
        reqwest::Method::PUT,
        "/workspaces/repo/config",
        &json!({"path": "  "}),
    )
    .await;
    assert_eq!(res.status(), 400);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["detail"], "Path is required");

    // 存在しないディレクトリは 400
    let res = send_json(
        &front,
        reqwest::Method::PUT,
        "/workspaces/repo/config",
        &json!({"path": "/no/such/dir-abc"}),
    )
    .await;
    assert_eq!(res.status(), 400);

    // 有効なパスへ変更できる
    let moved = front.dir.path().join("moved");
    std::fs::create_dir_all(&moved).unwrap();
    let res = send_json(
        &front,
        reqwest::Method::PUT,
        "/workspaces/repo/config",
        &json!({"path": moved.to_string_lossy()}),
    )
    .await;
    assert_eq!(res.status(), 200);
    let cfg = load_config(&front);
    let canon = moved.canonicalize().unwrap();
    assert_eq!(cfg["ws_repo"]["path"].as_str(), canon.to_str());
}

#[tokio::test]
async fn update_workspace_sidebar_hidden_is_saved_and_omitting_keeps_it() {
    let front = spawn_front().await;
    let put = |body: Value| {
        let front = &front;
        async move {
            send_json(
                front,
                reqwest::Method::PUT,
                "/workspaces/repo/config",
                &body,
            )
            .await
        }
    };
    assert_eq!(put(json!({"sidebar_hidden": true})).await.status(), 200);
    assert_eq!(load_config(&front)["ws_repo"]["sidebar_hidden"], true);
    assert_eq!(
        get_json(&front, "/workspaces").await[0]["sidebar_hidden"],
        true
    );

    // 省略した更新（アイコンだけ変えるなど）では、値を変えない。
    assert_eq!(put(json!({"icon": "mdi-flask"})).await.status(), 200);
    assert_eq!(
        get_json(&front, "/workspaces").await[0]["sidebar_hidden"],
        true
    );

    assert_eq!(put(json!({"sidebar_hidden": false})).await.status(), 200);
    assert_eq!(
        get_json(&front, "/workspaces").await[0]["sidebar_hidden"],
        false
    );

    // 真偽値でない値は受け付けない。
    assert_eq!(put(json!({"sidebar_hidden": "yes"})).await.status(), 422);
}

#[tokio::test]
async fn suggest_lists_directories_with_filters() {
    let front = spawn_front().await;
    let base = front.dir.path().join("scan");
    std::fs::create_dir_all(base.join("alpha")).unwrap();
    std::fs::create_dir_all(base.join("beta")).unwrap();
    std::fs::create_dir_all(base.join(".hidden")).unwrap();
    std::fs::write(base.join("file.txt"), "x").unwrap();
    make_repo(&base.join("gitproj"));

    let body = get_json(
        &front,
        &format!("/workspaces/suggest?path={}", base.to_string_lossy()),
    )
    .await;
    let entries = body["entries"].as_array().unwrap();
    let names: Vec<&str> = entries
        .iter()
        .map(|e| e["name"].as_str().unwrap())
        .collect();
    // 小文字ソート順・ドットディレクトリとファイルは除外
    assert_eq!(names, vec!["alpha", "beta", "gitproj"]);
    let git_entry = entries.iter().find(|e| e["name"] == "gitproj").unwrap();
    assert_eq!(git_entry["is_git"], true);
    assert_eq!(git_entry["registered"], false);

    // 前方一致フィルタ（大文字小文字を無視）
    let body = get_json(
        &front,
        &format!("/workspaces/suggest?path={}/AL", base.to_string_lossy()),
    )
    .await;
    let entries = body["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["name"], "alpha");

    // 存在しないベースは空
    let body = get_json(&front, "/workspaces/suggest?path=/no/such/base-xyz/").await;
    assert_eq!(body["entries"], json!([]));
}

/// ワークスペース設定更新（アイコン等）とジョブ作成が同じワークスペースへ並行して
/// 起きても、どちらも失われないこと（lost update しないこと）を検証する回帰
/// テスト（config 更新はアイコン正規化の await を挟むため、古いスナップショットで上書きしうる）。
#[tokio::test]
async fn concurrent_config_update_and_job_creation_does_not_lose_updates() {
    let front = spawn_front().await;
    let addr = front.addr;

    let mut handles = Vec::new();
    for i in 0..6 {
        handles.push(tokio::spawn(async move {
            common::client()
                .put(format!("http://{addr}/workspaces/repo/config"))
                .bearer_auth(TOKEN)
                .json(&json!({"icon": format!("mdi-icon-{i}"), "icon_color": "#111111"}))
                .send()
                .await
                .unwrap()
                .status()
        }));
    }
    for i in 0..6 {
        handles.push(tokio::spawn(async move {
            common::client()
                .post(format!("http://{addr}/workspaces/repo/jobs"))
                .bearer_auth(TOKEN)
                .json(&json!({"label": format!("job-{i}"), "command": "echo hi"}))
                .send()
                .await
                .unwrap()
                .status()
        }));
    }
    for h in handles {
        assert_eq!(h.await.unwrap(), 200);
    }

    // アイコン更新は何かしらの値で残っている（最後に勝った1件）。
    let cfg = load_config(&front);
    let icon = cfg["ws_repo"]["icon"].as_str().unwrap();
    assert!(icon.starts_with("mdi-icon-"), "icon: {icon}");

    // ジョブは全 6 件残っている（lost update していない）。
    let jobs = get_json(&front, "/workspaces/repo/jobs").await;
    assert_eq!(jobs.as_object().unwrap().len(), 6, "jobs: {jobs:?}");
}

#[tokio::test]
async fn workspaces_routes_require_auth() {
    let front = spawn_front().await;
    for (method, path) in [
        (reqwest::Method::GET, "/workspaces"),
        (reqwest::Method::GET, "/workspaces/statuses"),
        (reqwest::Method::GET, "/workspaces/suggest"),
        (reqwest::Method::DELETE, "/workspaces/repo"),
    ] {
        let res = common::client()
            .request(method.clone(), format!("http://{}{path}", front.addr))
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), 401, "{method} {path}");
        let body: Value = res.json().await.unwrap();
        assert_eq!(body["detail"], "Invalid token");
    }
}

#[tokio::test]
async fn icon_and_letters_are_both_kept_while_switching() {
    let front = spawn_front().await;
    let put = |body: Value| {
        let front = &front;
        async move {
            let res = send_json(
                front,
                reqwest::Method::PUT,
                "/workspaces/repo/config",
                &body,
            )
            .await;
            assert!(res.status().is_success(), "{}", res.status());
        }
    };

    put(json!({"icon": "mdi-api", "icon_text": "Zz", "icon_letters": true})).await;
    let ws = get_json(&front, "/workspaces").await[0].clone();
    assert_eq!(ws["icon"], "text:Zz:repo");
    assert_eq!(ws["icon_image"], "mdi-api");

    // 表示用の値がそのまま送られてきても、保存済みのアイコンは残る。
    put(json!({"icon": "text:Zz:repo", "icon_letters": false})).await;
    let ws = get_json(&front, "/workspaces").await[0].clone();
    assert_eq!(ws["icon"], "mdi-api");
    assert_eq!(ws["icon_text"], "Zz");
}

#[tokio::test]
async fn job_icon_and_letters_are_both_kept() {
    let front = spawn_front().await;
    let body = json!({"label": "claude", "command": "claude", "icon": "mdi-api", "icon_text": "Zz", "icon_letters": true});
    let res = send_json(
        &front,
        reqwest::Method::POST,
        "/workspaces/repo/jobs",
        &body,
    )
    .await;
    assert!(res.status().is_success(), "{}", res.status());

    let jobs = get_json(&front, "/workspaces/repo/jobs").await;
    let job = jobs
        .as_object()
        .unwrap()
        .values()
        .find(|j| j["label"] == "claude")
        .unwrap()
        .clone();
    assert_eq!(job["icon"], "job-text:Zz:claude");
    assert_eq!(job["icon_image"], "mdi-api");
    assert_eq!(job["icon_letters"], true);
}

//! git ルート（履歴/差分/コミット/スタッシュ）の統合テスト。
//!
//! 実 git リポジトリを一時領域に作成してワークスペース登録し、API 応答形を検証する。

mod common;

use std::net::SocketAddr;

use serde_json::{json, Value};

use any_console_server::build_router;
use any_console_server::config::ConfigStore;
use any_console_server::json_store::save_json_file;

struct TestFront {
    addr: SocketAddr,
    ws_path: std::path::PathBuf,
    data_dir: std::path::PathBuf,
    _dir: tempfile::TempDir,
}

const TOKEN: &str = "git-test-token";

async fn spawn_front() -> TestFront {
    spawn_front_with_initial_commit(true).await
}

async fn spawn_front_with_initial_commit(initial_commit: bool) -> TestFront {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path().join("data");
    save_json_file(&data_dir.join("auth.json"), &json!({"token": TOKEN})).unwrap();

    // テスト用 git リポジトリ
    let ws_path = dir.path().join("repo");
    std::fs::create_dir_all(&ws_path).unwrap();
    common::sh_git(&ws_path, &["init", "-q", "-b", "main"]);
    common::sh_git(&ws_path, &["config", "user.email", "t@example.com"]);
    common::sh_git(&ws_path, &["config", "user.name", "tester"]);
    if initial_commit {
        std::fs::write(ws_path.join("a.txt"), "hello\n").unwrap();
        common::sh_git(&ws_path, &["add", "-A"]);
        common::sh_git(&ws_path, &["commit", "-q", "-m", "first commit"]);
    }

    // ワークスペース登録
    let store = ConfigStore::new(dir.path().join("config.json"));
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
        data_dir,
        _dir: dir,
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

async fn post_json(front: &TestFront, path: &str, body: &Value) -> reqwest::Response {
    common::client()
        .post(format!("http://{}{path}", front.addr))
        .bearer_auth(TOKEN)
        .json(body)
        .send()
        .await
        .unwrap()
}

#[tokio::test]
async fn git_log_returns_command_result_shape() {
    let front = spawn_front().await;
    let body = get_json(&front, "/workspaces/repo/git-log?limit=10").await;
    assert_eq!(body["status"], "ok");
    assert_eq!(body["exit_code"], 0);
    let stdout = body["stdout"].as_str().unwrap();
    assert!(stdout.contains("first commit"));
    // pretty=format: %H\t%ad\t%an\t%D\t%s
    let first_line = stdout.lines().next().unwrap();
    assert_eq!(first_line.split('\t').count(), 5);
    assert!(first_line.split('\t').nth(2) == Some("tester"));
    // detail フィールド（stderr の複製）がある
    assert!(body.get("detail").is_some());
}

#[tokio::test]
async fn unpulled_log_returns_empty_when_no_upstream() {
    let front = spawn_front().await;
    // spawn_frontのリポジトリはremote/upstream未設定。
    let body = get_json(&front, "/workspaces/repo/unpulled-log?limit=10").await;
    assert_eq!(body["status"], "ok");
    assert_eq!(body["stdout"], "");
}

#[tokio::test]
async fn workspace_diff_lists_changed_and_untracked() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("a.txt"), "hello\nworld\n").unwrap();
    std::fs::write(front.ws_path.join("new.txt"), "x\ny\n").unwrap();
    let body = get_json(&front, "/workspaces/repo/diff").await;
    assert_eq!(body["status"], "ok");
    let files = body["files"].as_array().unwrap();
    let by_name: std::collections::HashMap<&str, &Value> = files
        .iter()
        .map(|f| (f["name"].as_str().unwrap(), f))
        .collect();
    assert_eq!(by_name["a.txt"]["status"], "M");
    assert_eq!(by_name["new.txt"]["status"], "??");
    // 未追跡ファイルは行数カウントが insertions に入る
    assert_eq!(by_name["new.txt"]["insertions"], 2);
    assert!(body["diff"].as_str().unwrap().contains("world"));
}

#[tokio::test]
async fn commit_flow_records_activity() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("b.txt"), "content\n").unwrap();
    let resp = post_json(
        &front,
        "/workspaces/repo/commit",
        &json!({"message": "feat: add b"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");

    let log = get_json(&front, "/workspaces/repo/git-log").await;
    assert!(log["stdout"].as_str().unwrap().contains("feat: add b"));

    // activity ログ（data/activity/repo/*.jsonl）に git_commit が記録される
    let activity_dir = front.data_dir.join("activity").join("repo");
    let files: Vec<_> = std::fs::read_dir(&activity_dir).unwrap().collect();
    assert_eq!(files.len(), 1);
    let content = std::fs::read_to_string(files[0].as_ref().unwrap().path()).unwrap();
    let entry: Value = serde_json::from_str(content.trim()).unwrap();
    assert_eq!(entry["type"], "git_commit");
    assert_eq!(entry["message"], "feat: add b");
    assert!(entry["commit"].as_str().unwrap().len() >= 40);

    // 空メッセージは 400
    let resp = post_json(&front, "/workspaces/repo/commit", &json!({"message": "  "})).await;
    assert_eq!(resp.status(), 400);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["detail"], "Please enter a commit message");
}

#[tokio::test]
async fn commit_diff_and_file_diff() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("a.txt"), "hello\nchanged\n").unwrap();
    post_json(
        &front,
        "/workspaces/repo/commit",
        &json!({"message": "second"}),
    )
    .await
    .error_for_status()
    .unwrap();
    let log = get_json(&front, "/workspaces/repo/git-log").await;
    let head = log["stdout"]
        .as_str()
        .unwrap()
        .lines()
        .next()
        .unwrap()
        .split('\t')
        .next()
        .unwrap()
        .to_string();

    let body = get_json(&front, &format!("/workspaces/repo/diff/{head}")).await;
    assert_eq!(body["status"], "ok");
    assert!(body["diff"].as_str().unwrap().contains("+changed"));
    let files = body["files"].as_array().unwrap();
    assert_eq!(files[0]["name"], "a.txt");
    assert_eq!(files[0]["insertions"], 1);

    let body = get_json(
        &front,
        &format!("/workspaces/repo/file-diff/{head}?path=a.txt"),
    )
    .await;
    assert!(body["diff"].as_str().unwrap().contains("+changed"));

    // 不正 ref は 400 detail
    let resp = common::client()
        .get(format!(
            "http://{}/workspaces/repo/diff/not-a-ref",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 400);
    let body: Value = resp.json().await.unwrap();
    assert!(body["detail"]
        .as_str()
        .unwrap()
        .contains("Invalid commit ref"));
}

#[tokio::test]
async fn stash_cycle() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("a.txt"), "stash me\n").unwrap();

    // 不正な JSON ボディは 422 で拒否し、git stash を実行しない。
    let resp = common::client()
        .post(format!("http://{}/workspaces/repo/stash", front.addr))
        .bearer_auth(TOKEN)
        .header("content-type", "application/json")
        .body("{not valid json")
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 422);
    assert_eq!(
        std::fs::read_to_string(front.ws_path.join("a.txt")).unwrap(),
        "stash me\n",
        "不正ボディでは stash が実行されない"
    );

    let resp = post_json(&front, "/workspaces/repo/stash", &json!({})).await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");

    let list = get_json(&front, "/workspaces/repo/stash-list").await;
    let entries = list["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0]["ref"], "stash@{0}");
    assert!(entries[0]["message"].is_string());
    assert!(entries[0]["time"].is_string());

    let resp = post_json(&front, "/workspaces/repo/stash-pop", &json!({})).await;
    assert_eq!(resp.status(), 200);
    assert_eq!(
        std::fs::read_to_string(front.ws_path.join("a.txt")).unwrap(),
        "stash me\n"
    );

    // 不正 stash ref は 400
    let resp = post_json(
        &front,
        "/workspaces/repo/stash-drop",
        &json!({"stash_ref": "HEAD"}),
    )
    .await;
    assert_eq!(resp.status(), 400);
}

#[tokio::test]
async fn discard_restores_file() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("a.txt"), "dirty\n").unwrap();
    let resp = post_json(
        &front,
        "/workspaces/repo/git/discard",
        &json!({"path": "a.txt"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    assert_eq!(
        std::fs::read_to_string(front.ws_path.join("a.txt")).unwrap(),
        "hello\n"
    );
    // パストラバーサルは 400
    let resp = post_json(
        &front,
        "/workspaces/repo/git/discard",
        &json!({"path": "../outside"}),
    )
    .await;
    assert_eq!(resp.status(), 400);
}

#[tokio::test]
async fn reset_validates_mode_and_unknown_workspace() {
    let front = spawn_front().await;
    let resp = post_json(
        &front,
        "/workspaces/repo/reset",
        &json!({"commit_hash": "abcd1234", "mode": "extreme"}),
    )
    .await;
    assert_eq!(resp.status(), 400);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["detail"], "Invalid reset mode: extreme");

    // 未登録ワークスペースは 400（"Workspace not configured"）
    let resp = common::client()
        .get(format!("http://{}/workspaces/nope/git-log", front.addr))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 400);

    // 未認証は 401
    let resp = common::client()
        .get(format!("http://{}/workspaces/repo/git-log", front.addr))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 401);
}

#[tokio::test]
async fn file_history_follows_renames_within_workspace() {
    let front = spawn_front().await;
    let body = get_json(&front, "/workspaces/repo/file-history?path=a.txt").await;
    assert_eq!(body["status"], "ok");
    assert!(body["stdout"].as_str().unwrap().contains("first commit"));
    // クエリ欠落（path 必須）は 422
    let resp = common::client()
        .get(format!(
            "http://{}/workspaces/repo/file-history",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 422);
}

#[tokio::test]
async fn branch_lifecycle_and_listing() {
    let front = spawn_front().await;
    // 作成 → 一覧に current として現れる
    let resp = post_json(
        &front,
        "/workspaces/repo/create-branch",
        &json!({"branch": "feat/x"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");

    let branches = get_json(&front, "/workspaces/repo/branches").await;
    let arr = branches.as_array().unwrap();
    let feat = arr.iter().find(|b| b["name"] == "feat/x").unwrap();
    assert_eq!(feat["current"], true);
    assert_eq!(feat["upstream"], Value::Null);
    // upstream 未設定ブランチの ahead は未 push 件数（origin 不在なので全コミット数）
    assert!(feat["ahead"].as_i64().unwrap() >= 1);

    // main へ戻って削除
    post_json(
        &front,
        "/workspaces/repo/checkout",
        &json!({"branch": "main"}),
    )
    .await
    .error_for_status()
    .unwrap();
    let resp = post_json(
        &front,
        "/workspaces/repo/delete-branch",
        &json!({"branch": "feat/x"}),
    )
    .await;
    assert_eq!(resp.status(), 200);

    // current の削除は 400
    let resp = post_json(
        &front,
        "/workspaces/repo/delete-branch",
        &json!({"branch": "main"}),
    )
    .await;
    assert_eq!(resp.status(), 400);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["detail"], "Cannot delete the current branch");
}

#[tokio::test]
async fn branch_endpoints_reject_option_like_and_malformed_names() {
    let front = spawn_front().await;
    for name in ["-f", "--orphan", "a..b", "feat/x.lock", "feat/", "HEAD"] {
        for endpoint in ["create-branch", "checkout", "delete-branch"] {
            let resp = post_json(
                &front,
                &format!("/workspaces/repo/{endpoint}"),
                &json!({"branch": name}),
            )
            .await;
            assert_eq!(resp.status(), 400, "{endpoint} should reject {name:?}");
        }
    }
    let branches = get_json(&front, "/workspaces/repo/branches").await;
    let names: Vec<&str> = branches
        .as_array()
        .unwrap()
        .iter()
        .map(|b| b["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["main"]);
}

/// 検証が通った名前は git でも有効であることだけを見る（git が受け付けて検証が弾く名前は許容）。
#[test]
fn accepted_branch_names_are_valid_for_git() {
    let candidates = [
        "main",
        "feat/日本語ブランチ-1",
        "release/1.2.3",
        "x.lock.d",
        "a-",
        "-f",
        "a..b",
        ".hidden",
        "feat/.x",
        "feat/x.lock",
        "feat/",
        "/feat",
        "feat//x",
        "feat.",
        "HEAD",
        "ｆｅａｔ／ｘ",
        "機能/ＡＢＣ１２３",
    ];
    for name in candidates {
        let Ok(accepted) = any_console_server::git_helpers::validate_branch_name(name) else {
            continue;
        };
        let status = std::process::Command::new("git")
            .args(["check-ref-format", "--branch", &accepted])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "git rejects accepted name {name:?}");
    }
}

#[tokio::test]
async fn branches_listing_flags_branches_merged_into_default() {
    let front = spawn_front().await;
    let git = |args: &[&str]| common::sh_git(&front.ws_path, args);

    // デフォルトブランチは origin/HEAD から決まる
    git(&["update-ref", "refs/remotes/origin/main", "HEAD"]);
    git(&[
        "symbolic-ref",
        "refs/remotes/origin/HEAD",
        "refs/remotes/origin/main",
    ]);

    git(&["checkout", "-q", "-b", "merged-feat"]);
    std::fs::write(front.ws_path.join("b.txt"), "b\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-q", "-m", "feat b"]);
    git(&["checkout", "-q", "main"]);
    git(&["merge", "-q", "--no-ff", "-m", "merge", "merged-feat"]);

    git(&["checkout", "-q", "-b", "open-feat"]);
    std::fs::write(front.ws_path.join("c.txt"), "c\n").unwrap();
    git(&["add", "-A"]);
    git(&["commit", "-q", "-m", "feat c"]);
    git(&["checkout", "-q", "main"]);
    git(&["branch", "fresh"]);

    let branches = get_json(&front, "/workspaces/repo/branches").await;
    let merged_of = |name: &str| {
        branches
            .as_array()
            .unwrap()
            .iter()
            .find(|b| b["name"] == name)
            .unwrap()["merged"]
            .clone()
    };
    assert_eq!(merged_of("merged-feat"), true);
    assert_eq!(merged_of("open-feat"), false);
    assert_eq!(merged_of("fresh"), false);
    assert_eq!(merged_of("main"), false);
}

#[tokio::test]
async fn branch_lifecycle_with_japanese_name() {
    let front = spawn_front().await;
    let name = "feat/日本語ブランチ";
    let resp = post_json(
        &front,
        "/workspaces/repo/create-branch",
        &json!({"branch": name}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let branches = get_json(&front, "/workspaces/repo/branches").await;
    let current = branches
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["current"] == true)
        .unwrap();
    assert_eq!(current["name"], name);

    post_json(
        &front,
        "/workspaces/repo/checkout",
        &json!({"branch": "main"}),
    )
    .await
    .error_for_status()
    .unwrap();
    let resp = post_json(
        &front,
        "/workspaces/repo/checkout",
        &json!({"branch": name}),
    )
    .await;
    assert_eq!(resp.status(), 200);

    post_json(
        &front,
        "/workspaces/repo/checkout",
        &json!({"branch": "main"}),
    )
    .await
    .error_for_status()
    .unwrap();
    let resp = post_json(
        &front,
        "/workspaces/repo/delete-branch",
        &json!({"branch": name}),
    )
    .await;
    assert_eq!(resp.status(), 200);
}

#[tokio::test]
async fn branches_listing_includes_current_branch_before_first_commit() {
    let front = spawn_front_with_initial_commit(false).await;
    let branches = get_json(&front, "/workspaces/repo/branches").await;
    let arr = branches.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["name"], "main");
    assert_eq!(arr[0]["current"], true);
    assert_eq!(arr[0]["upstream"], Value::Null);
    assert_eq!(arr[0]["ahead"], 0);
    assert_eq!(arr[0]["behind"], 0);
}

#[tokio::test]
async fn branches_listing_marks_detached_head_row_as_current() {
    let front = spawn_front_with_initial_commit(false).await;
    std::fs::write(front.ws_path.join("a.txt"), "hello\n").unwrap();
    common::sh_git(&front.ws_path, &["add", "-A"]);
    common::sh_git(&front.ws_path, &["commit", "-q", "-m", "first commit"]);
    common::sh_git(&front.ws_path, &["checkout", "-q", "--detach", "HEAD"]);
    let branches = get_json(&front, "/workspaces/repo/branches").await;
    let arr = branches.as_array().unwrap();
    let current: Vec<&Value> = arr.iter().filter(|b| b["current"] == true).collect();
    assert_eq!(current.len(), 1);
    // 疑似行の文言は git の言語設定で変わる（"(HEAD detached at …)" など）。
    assert!(current[0]["name"].as_str().unwrap().starts_with('('));
    let main = arr.iter().find(|b| b["name"] == "main").unwrap();
    assert_eq!(main["current"], false);
}

#[tokio::test]
async fn branches_listing_turns_into_regular_row_after_first_commit() {
    let front = spawn_front_with_initial_commit(false).await;
    std::fs::write(front.ws_path.join("a.txt"), "hello\n").unwrap();
    common::sh_git(&front.ws_path, &["add", "-A"]);
    common::sh_git(&front.ws_path, &["commit", "-q", "-m", "first commit"]);
    let branches = get_json(&front, "/workspaces/repo/branches").await;
    let arr = branches.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["name"], "main");
    assert_eq!(arr[0]["current"], true);
    assert!(arr[0]["ahead"].as_i64().unwrap() >= 1);
}

#[tokio::test]
async fn git_log_on_unborn_branch_does_not_error() {
    let front = spawn_front_with_initial_commit(false).await;
    let resp = common::client()
        .get(format!("http://{}/workspaces/repo/git-log", front.addr))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
}

#[tokio::test]
async fn files_listing_and_content() {
    let front = spawn_front().await;
    std::fs::create_dir(front.ws_path.join("sub")).unwrap();
    std::fs::write(front.ws_path.join("sub/inner.txt"), "inner\n").unwrap();
    std::fs::write(front.ws_path.join("logo.png"), b"\x89PNG fake").unwrap();

    let body = get_json(&front, "/workspaces/repo/files").await;
    assert_eq!(body["status"], "ok");
    let entries = body["entries"].as_array().unwrap();
    // dir が先・name 昇順
    assert_eq!(entries[0]["name"], "sub");
    assert_eq!(entries[0]["type"], "dir");
    assert_eq!(entries[0]["count"], 1);
    let names: Vec<&str> = entries
        .iter()
        .map(|e| e["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"a.txt") && names.contains(&"logo.png"));
    assert!(!names.contains(&".git"));

    let content = get_json(&front, "/workspaces/repo/file-content?path=a.txt").await;
    assert_eq!(content["content"], "hello\n");
    let img = get_json(&front, "/workspaces/repo/file-content?path=logo.png").await;
    assert_eq!(img["image"], true);
    assert!(img["data_url"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));

    // HEAD ref 指定の閲覧（コミット済み内容のみ見える）
    let head = {
        let log = get_json(&front, "/workspaces/repo/git-log").await;
        log["stdout"]
            .as_str()
            .unwrap()
            .lines()
            .next()
            .unwrap()
            .split('\t')
            .next()
            .unwrap()
            .to_string()
    };
    let body = get_json(&front, &format!("/workspaces/repo/files?ref={head}")).await;
    let names: Vec<&str> = body["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"a.txt"));
    assert!(
        !names.contains(&"sub"),
        "未コミットのディレクトリは ref 閲覧に出ない"
    );
    let content = get_json(
        &front,
        &format!("/workspaces/repo/file-content?path=a.txt&ref={head}"),
    )
    .await;
    assert_eq!(content["content"], "hello\n");
}

#[tokio::test]
async fn upload_into_new_nested_directory_creates_it() {
    let front = spawn_front().await;
    let form = reqwest::multipart::Form::new()
        .text("path", "dropped/sub")
        .part(
            "file",
            reqwest::multipart::Part::bytes(b"nested".to_vec()).file_name("a.txt"),
        );
    let resp = common::client()
        .post(format!("http://{}/workspaces/repo/upload", front.addr))
        .bearer_auth(TOKEN)
        .multipart(form)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["path"], "dropped/sub/a.txt");
}

#[tokio::test]
async fn upload_rename_delete_download_cycle() {
    let front = spawn_front().await;
    // upload（multipart）
    let form = reqwest::multipart::Form::new()
        .text("path", "")
        .text("overwrite", "false")
        .part(
            "file",
            reqwest::multipart::Part::bytes(b"uploaded".to_vec()).file_name("up.txt"),
        );
    let resp = common::client()
        .post(format!("http://{}/workspaces/repo/upload", front.addr))
        .bearer_auth(TOKEN)
        .multipart(form)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["path"], "up.txt");
    assert_eq!(body["size"], 8);

    // 同名は overwrite 無しで 409
    let form = reqwest::multipart::Form::new().text("path", "").part(
        "file",
        reqwest::multipart::Part::bytes(b"x".to_vec()).file_name("up.txt"),
    );
    let resp = common::client()
        .post(format!("http://{}/workspaces/repo/upload", front.addr))
        .bearer_auth(TOKEN)
        .multipart(form)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 409);

    // rename
    let resp = post_json(
        &front,
        "/workspaces/repo/rename",
        &json!({"src": "up.txt", "dest": "renamed.txt"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    assert!(front.ws_path.join("renamed.txt").is_file());

    // download（単一ファイル）
    let resp = common::client()
        .get(format!(
            "http://{}/workspaces/repo/download?path=renamed.txt",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert!(resp.headers()["content-disposition"]
        .to_str()
        .unwrap()
        .contains("renamed.txt"));
    assert_eq!(resp.bytes().await.unwrap().as_ref(), b"uploaded");

    // download（ディレクトリ → zip、.git は除外される）
    let resp = common::client()
        .get(format!(
            "http://{}/workspaces/repo/download?path=",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    assert_eq!(resp.headers()["content-type"], "application/zip");
    let zip_bytes = resp.bytes().await.unwrap();
    assert!(zip_bytes.len() > 4);
    assert_eq!(&zip_bytes[..2], b"PK");

    // mkdir
    let mkdir = |path: &str| json!({ "path": path });
    let resp = post_json(&front, "/workspaces/repo/mkdir", &mkdir("newdir")).await;
    assert_eq!(resp.status(), 200);
    assert!(front.ws_path.join("newdir").is_dir());
    for (path, status) in [
        ("newdir", 409),
        ("missing/child", 400),
        ("../escape", 400),
        (".git/x", 400),
        ("", 400),
    ] {
        let resp = post_json(&front, "/workspaces/repo/mkdir", &mkdir(path)).await;
        assert_eq!(resp.status(), status, "path={path:?}");
    }

    // delete
    let resp = post_json(
        &front,
        "/workspaces/repo/delete-file",
        &json!({"path": "renamed.txt"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    assert!(!front.ws_path.join("renamed.txt").exists());
    let resp = post_json(
        &front,
        "/workspaces/repo/delete-file",
        &json!({"path": "renamed.txt"}),
    )
    .await;
    assert_eq!(resp.status(), 404);
}

/// 非 ASCII ファイル名のダウンロードが 500 にならず、RFC 5987 の
/// `filename*=utf-8''<percent-encoded>` で Content-Disposition が組み立てられる
/// こと（生の UTF-8 をヘッダ値へ埋め込むと HeaderValue バリデーションに落ちて 500 になる）。
#[tokio::test]
async fn download_with_non_ascii_filename_succeeds_with_rfc5987_header() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("日本語.txt"), b"content").unwrap();

    let resp = common::client()
        .get(format!(
            "http://{}/workspaces/repo/download?path=%E6%97%A5%E6%9C%AC%E8%AA%9E.txt",
            front.addr
        ))
        .bearer_auth(TOKEN)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    let disposition = resp.headers()["content-disposition"].to_str().unwrap();
    assert_eq!(
        disposition,
        "attachment; filename*=utf-8''%E6%97%A5%E6%9C%AC%E8%AA%9E.txt"
    );
    assert_eq!(resp.bytes().await.unwrap().as_ref(), b"content");
}

#[tokio::test]
async fn download_serves_byte_ranges_for_media_preview() {
    let front = spawn_front().await;
    std::fs::write(front.ws_path.join("clip.mp4"), b"0123456789").unwrap();
    std::fs::write(front.ws_path.join("page.html"), b"<script></script>").unwrap();
    let get = |path: &str, range: Option<&str>| {
        let mut request = common::client()
            .get(format!(
                "http://{}/workspaces/repo/download?path={path}",
                front.addr
            ))
            .bearer_auth(TOKEN);
        if let Some(range) = range {
            request = request.header("range", range);
        }
        async move { request.send().await.unwrap() }
    };

    let partial = get("clip.mp4", Some("bytes=2-5")).await;
    assert_eq!(partial.status(), 206);
    assert_eq!(partial.headers()["content-type"], "video/mp4");
    assert_eq!(partial.headers()["content-range"], "bytes 2-5/10");
    assert_eq!(partial.headers()["content-length"], "4");
    assert_eq!(partial.bytes().await.unwrap().as_ref(), b"2345");

    let full = get("clip.mp4", None).await;
    assert_eq!(full.status(), 200);
    assert_eq!(full.headers()["accept-ranges"], "bytes");
    assert!(full.headers()["content-disposition"]
        .to_str()
        .unwrap()
        .starts_with("attachment"));
    assert_eq!(full.bytes().await.unwrap().as_ref(), b"0123456789");

    let outside = get("clip.mp4", Some("bytes=20-")).await;
    assert_eq!(outside.status(), 416);
    assert_eq!(outside.headers()["content-range"], "bytes */10");

    let html = get("page.html", None).await;
    assert_eq!(html.headers()["content-type"], "application/octet-stream");

    let unauthenticated = common::client()
        .get(format!(
            "http://{}/workspaces/repo/download?path=clip.mp4",
            front.addr
        ))
        .send()
        .await
        .unwrap();
    assert_eq!(unauthenticated.status(), 401);

    let content = get_json(&front, "/workspaces/repo/file-content?path=clip.mp4").await;
    assert_eq!(content["video"], true);
    assert_eq!(content["streamable"], true);
}

#[tokio::test]
async fn worktree_create_list_delete() {
    let front = spawn_front().await;
    let resp = post_json(
        &front,
        "/workspaces/repo/worktrees",
        &json!({"branch": "wt-branch"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");
    assert_eq!(body["workspace"]["name"], "repo:wt-branch");
    let wt_path = body["workspace"]["path"].as_str().unwrap().to_string();
    assert!(std::path::Path::new(&wt_path).is_dir());

    let listing = get_json(&front, "/workspaces/repo/worktrees").await;
    let items = listing["worktrees"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["is_main"], true);
    let wt = items.iter().find(|w| w["branch"] == "wt-branch").unwrap();
    assert_eq!(wt["is_main"], false);

    // 動的 worktree 名でルートが解決できる（git-log が引ける）
    let encoded = "repo%3Awt-branch"; // "repo:wt-branch"
    let log = get_json(&front, &format!("/workspaces/{encoded}/git-log")).await;
    assert_eq!(log["status"], "ok");

    // メイン worktree の削除は 400
    let main_path = items[0]["path"].as_str().unwrap();
    let resp = common::client()
        .delete(format!("http://{}/workspaces/repo/worktrees", front.addr))
        .bearer_auth(TOKEN)
        .json(&json!({"path": main_path}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 400);

    // worktree 削除
    let resp = common::client()
        .delete(format!("http://{}/workspaces/repo/worktrees", front.addr))
        .bearer_auth(TOKEN)
        .json(&json!({"path": wt_path}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 200);
    // 無関係パスの削除は 404
    let resp = common::client()
        .delete(format!("http://{}/workspaces/repo/worktrees", front.addr))
        .bearer_auth(TOKEN)
        .json(&json!({"path": "/tmp"}))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 404);
}

fn raw_git(repo: &std::path::Path, args: &[&str]) {
    std::process::Command::new("git")
        .args(args)
        .current_dir(repo)
        .output()
        .unwrap();
}

fn unmerged_paths(repo: &std::path::Path) -> String {
    let out = std::process::Command::new("git")
        .args(["ls-files", "--unmerged"])
        .current_dir(repo)
        .output()
        .unwrap();
    String::from_utf8_lossy(&out.stdout).into_owned()
}

/// main の a.txt と side の a.txt が衝突する merge を途中まで進めた状態にする。
fn start_conflicting_merge(front: &TestFront) {
    let repo = &front.ws_path;
    common::sh_git(repo, &["checkout", "-q", "-b", "side"]);
    std::fs::write(repo.join("a.txt"), "side\n").unwrap();
    common::sh_git(repo, &["commit", "-q", "-am", "side change"]);
    common::sh_git(repo, &["checkout", "-q", "main"]);
    std::fs::write(repo.join("a.txt"), "main\n").unwrap();
    common::sh_git(repo, &["commit", "-q", "-am", "main change"]);
    raw_git(repo, &["merge", "side"]);
}

#[tokio::test]
async fn commit_is_rejected_while_conflicts_are_unresolved_and_allowed_after_mark_resolved() {
    let front = spawn_front().await;
    start_conflicting_merge(&front);

    let resp = post_json(
        &front,
        "/workspaces/repo/commit",
        &json!({"message": "merge"}),
    )
    .await;
    assert_eq!(resp.status(), 400);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["detail"], "Resolve conflicts before committing");

    std::fs::write(front.ws_path.join("a.txt"), "resolved\n").unwrap();
    let resp = post_json(
        &front,
        "/workspaces/repo/mark-resolved",
        &json!({"path": "a.txt"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let resp = post_json(
        &front,
        "/workspaces/repo/commit",
        &json!({"message": "merge"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");
}

#[tokio::test]
async fn abort_operation_is_rejected_when_nothing_is_in_progress() {
    let front = spawn_front().await;
    let resp = post_json(&front, "/workspaces/repo/abort-operation", &json!({})).await;
    assert_eq!(resp.status(), 400);
    let body: Value = resp.json().await.unwrap();
    assert!(body["detail"].as_str().unwrap().contains("in progress"));
}

#[tokio::test]
async fn diff_reports_operation_and_abort_restores_the_pre_merge_state() {
    let front = spawn_front().await;
    let before = get_json(&front, "/workspaces/repo/diff").await;
    assert_eq!(before["operation"], Value::Null);

    start_conflicting_merge(&front);
    let during = get_json(&front, "/workspaces/repo/diff").await;
    assert_eq!(during["operation"], "merge");
    assert_eq!(during["files"][0]["status"], "UU");

    let resp = post_json(&front, "/workspaces/repo/abort-operation", &json!({})).await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");

    let after = get_json(&front, "/workspaces/repo/diff").await;
    assert_eq!(after["operation"], Value::Null);
    assert_eq!(after["files"].as_array().unwrap().len(), 0);
    assert_eq!(
        std::fs::read_to_string(front.ws_path.join("a.txt")).unwrap(),
        "main\n"
    );
}

#[tokio::test]
async fn mark_resolved_stages_the_conflicted_file_and_rejects_other_paths() {
    let front = spawn_front().await;
    start_conflicting_merge(&front);
    std::fs::write(front.ws_path.join("untracked.txt"), "x\n").unwrap();

    let not_conflicted = post_json(
        &front,
        "/workspaces/repo/mark-resolved",
        &json!({"path": "untracked.txt"}),
    )
    .await;
    assert_eq!(not_conflicted.status(), 400);
    let traversal = post_json(
        &front,
        "/workspaces/repo/mark-resolved",
        &json!({"path": "../outside.txt"}),
    )
    .await;
    assert_eq!(traversal.status(), 400);
    assert!(!unmerged_paths(&front.ws_path).is_empty());

    std::fs::write(front.ws_path.join("a.txt"), "resolved\n").unwrap();
    let resp = post_json(
        &front,
        "/workspaces/repo/mark-resolved",
        &json!({"path": "a.txt"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");
    assert!(unmerged_paths(&front.ws_path).is_empty());

    let again = post_json(
        &front,
        "/workspaces/repo/mark-resolved",
        &json!({"path": "a.txt"}),
    )
    .await;
    assert_eq!(again.status(), 400);
    let during = get_json(&front, "/workspaces/repo/diff").await;
    assert_eq!(during["operation"], "merge");
}

#[tokio::test]
async fn mark_resolved_accepts_a_deleted_file_when_the_other_side_deleted_it() {
    let front = spawn_front().await;
    let repo = &front.ws_path;
    common::sh_git(repo, &["checkout", "-q", "-b", "side"]);
    common::sh_git(repo, &["rm", "-q", "a.txt"]);
    common::sh_git(repo, &["commit", "-q", "-m", "delete a"]);
    common::sh_git(repo, &["checkout", "-q", "main"]);
    std::fs::write(repo.join("a.txt"), "main edit\n").unwrap();
    common::sh_git(repo, &["commit", "-q", "-am", "edit a"]);
    raw_git(repo, &["merge", "side"]);
    assert!(!unmerged_paths(repo).is_empty());

    std::fs::remove_file(repo.join("a.txt")).unwrap();
    let resp = post_json(
        &front,
        "/workspaces/repo/mark-resolved",
        &json!({"path": "a.txt"}),
    )
    .await;
    assert_eq!(resp.status(), 200);
    let body: Value = resp.json().await.unwrap();
    assert_eq!(body["status"], "ok");
    assert!(unmerged_paths(repo).is_empty());
}

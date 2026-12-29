//! 1回限りのサインイン用リンクと `/setup/*` の統合テスト。
//!
//! PATH・HOME と、CLI が別プロセスで書くリンクのファイルに依存するため、実バイナリを
//! 隔離した環境で起動して確かめる。`tailscale` は PATH に置いた代役を使う。

mod common;

use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Child, Command, Stdio};

use reqwest::StatusCode;
use serde_json::{json, Value};

/// 起動できたサーバと、その隔離環境（project root と HOME を兼ねる一時ディレクトリ）。
struct Server {
    child: Child,
    dir: tempfile::TempDir,
    base: String,
    token: String,
}

impl Drop for Server {
    fn drop(&mut self) {
        // 既に終了していても、後始末としては問題ない
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn command(dir: &Path) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_any-console-server"));
    cmd.env("ANY_CONSOLE_PROJECT_ROOT", dir)
        .env("HOME", dir)
        .env(
            "PATH",
            format!("{}:/usr/bin:/bin", dir.join("bin").display()),
        )
        .env("SERVE_STATE", dir.join("serve.json"))
        .env_remove("ANY_CONSOLE_DATA_DIR")
        .env_remove("ANY_CONSOLE_DISABLE_AUTH");
    cmd
}

fn cli(dir: &Path, args: &[&str]) -> String {
    let out = command(dir).args(args).output().unwrap();
    assert!(out.status.success(), "{out:?}");
    String::from_utf8(out.stdout).unwrap().trim().to_string()
}

fn write_script(dir: &Path, name: &str, body: &str) {
    let bin = dir.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let path = bin.join(name);
    std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// `serve_body` は `tailscale serve --bg ...` のときの動き。`$SERVE_STATE` が今の Serve 設定。
fn write_fake_tailscale(dir: &Path, serve_body: &str) {
    write_script(
        dir,
        "tailscale",
        &format!(
            r#"case "$*" in
  "status --json") echo '{{"Self":{{"DNSName":"h.ts.net."}}}}' ;;
  "serve status --json") cat "$SERVE_STATE" 2>/dev/null || echo null ;;
  "serve --bg --https="*) {serve_body} ;;
  *) exit 1 ;;
esac"#
        ),
    );
}

fn serve_entry(front: u16, port: u16) -> Value {
    json!({
        "TCP": { front.to_string(): { "HTTPS": true } },
        "Web": { format!("h.ts.net:{front}"): {
            "Handlers": { "/": { "Proxy": format!("http://127.0.0.1:{port}") } }
        }},
    })
}

async fn start(prepare: impl FnOnce(&Path, u16)) -> Server {
    let dir = tempfile::tempdir().unwrap();
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    prepare(dir.path(), port);
    let token = cli(dir.path(), &["auth", "ensure-token"]);
    let child = command(dir.path())
        .env("ANY_CONSOLE_RS_HOST", "127.0.0.1")
        .env("ANY_CONSOLE_RS_PORT", port.to_string())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let server = Server {
        child,
        dir,
        base: format!("http://localhost:{port}"),
        token,
    };
    for _ in 0..100 {
        let url = format!("{}/auth/pairing/none/status", server.base);
        if common::client().get(url).send().await.is_ok() {
            return server;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    panic!("server did not start");
}

impl Server {
    async fn get(&self, path: &str) -> Value {
        let resp = common::client()
            .get(format!("{}{path}", self.base))
            .bearer_auth(&self.token)
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK, "{path}");
        resp.json().await.unwrap()
    }

    async fn post(&self, path: &str, body: Value) -> (StatusCode, Value) {
        let resp = common::client()
            .post(format!("{}{path}", self.base))
            .bearer_auth(&self.token)
            .json(&body)
            .send()
            .await
            .unwrap();
        (resp.status(), resp.json().await.unwrap())
    }
}

#[tokio::test]
async fn setup_link_signs_in_once_from_localhost() {
    let server = start(|_, _| {}).await;
    let link = cli(server.dir.path(), &["auth", "setup-link"]);
    let (path, link_token) = link.split_once("?t=").unwrap();
    let id = path.strip_prefix("/pair/").unwrap();
    let claim = |token: &str| {
        common::client()
            .post(format!("{}/auth/pairing/{id}/claim", server.base))
            .json(&json!({ "token": token }))
            .send()
    };

    assert_eq!(
        claim("wrong").await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    let resp = claim(link_token).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let cookie = resp
        .headers()
        .get_all(reqwest::header::SET_COOKIE)
        .iter()
        .map(|v| v.to_str().unwrap().split(';').next().unwrap())
        .collect::<Vec<_>>()
        .join("; ");
    let resp = common::client()
        .get(format!("{}/setup/status", server.base))
        .header("cookie", cookie)
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), StatusCode::OK);

    assert_eq!(claim(link_token).await.unwrap().status(), StatusCode::GONE);
}

#[test]
fn sign_in_links_are_the_root_when_auth_is_disabled() {
    let dir = tempfile::tempdir().unwrap();
    for command in ["setup-link", "phone-link"] {
        assert_eq!(cli(dir.path(), &["auth", command]), "/");
    }
}

#[tokio::test]
async fn every_setup_endpoint_requires_auth() {
    let server = start(|_, _| {}).await;
    let client = common::client();
    for path in ["/setup/status", "/setup/repositories"] {
        let resp = client
            .get(format!("{}{path}", server.base))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "{path}");
    }
    for path in [
        "/setup/workspaces",
        "/setup/agents",
        "/setup/claude-hooks",
        "/setup/tailscale-serve",
    ] {
        let resp = client
            .post(format!("{}{path}", server.base))
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::UNAUTHORIZED, "{path}");
    }
}

#[tokio::test]
async fn repositories_can_be_found_and_registered() {
    let server = start(|dir, _| {
        std::fs::create_dir_all(dir.join("work/app/.git")).unwrap();
    })
    .await;
    let found = server.get("/setup/repositories").await;
    let repo = &found["repositories"][0];
    assert_eq!(repo["name"], "app");
    assert_eq!(repo["registered"], false);

    let (status, body) = server
        .post(
            "/setup/workspaces",
            json!({ "paths": [repo["path"], "/no/such/dir"] }),
        )
        .await;
    assert_eq!((status, &body["added"]), (StatusCode::OK, &json!(["app"])));

    let found = server.get("/setup/repositories").await;
    assert_eq!(found["repositories"][0]["registered"], true);
    assert_eq!(
        server.get("/setup/status").await["workspaces"]["registered"],
        1
    );
}

#[tokio::test]
async fn agents_are_detected_registered_and_made_default() {
    let server = start(|dir, _| write_script(dir, "claude", "exit 0")).await;
    let agent = |status: Value, command: &str| {
        status["agents"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["command"] == command)
            .unwrap()
            .clone()
    };
    let before = server.get("/setup/status").await;
    assert_eq!(agent(before, "claude")["detected"], true);

    let body = json!({ "commands": ["claude", "codex"], "default": "claude" });
    let (status, added) = server.post("/setup/agents", body).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(added["added"], json!(["Claude Code", "Codex"]));

    let after = server.get("/setup/status").await;
    assert_eq!(agent(after.clone(), "claude")["default"], true);
    assert_eq!(agent(after, "codex")["default"], false);

    let (status, _) = server
        .post("/setup/agents", json!({ "commands": ["rm -rf"] }))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    // 既定にできないときは、同じリクエストの登録もしない
    let body = json!({ "commands": ["gemini"], "default": "opencode" });
    let (status, _) = server.post("/setup/agents", body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let after = server.get("/setup/status").await;
    assert_eq!(agent(after, "gemini")["registered"], false);
}

#[tokio::test]
async fn claude_hooks_are_installed_and_reported() {
    let server = start(|dir, _| {
        std::fs::create_dir_all(dir.join("scripts")).unwrap();
        std::fs::write(dir.join("scripts/claude-code-hook.sh"), "").unwrap();
    })
    .await;
    let status = server.get("/setup/status").await;
    assert_eq!(status["claude_hooks"]["installed"], false);
    let (code, body) = server.post("/setup/claude-hooks", json!({})).await;
    assert_eq!((code, &body["changed"]), (StatusCode::OK, &json!(true)));
    let status = server.get("/setup/status").await;
    assert_eq!(status["claude_hooks"]["installed"], true);
}

#[tokio::test]
async fn tailscale_serve_publishes_and_pairing_uses_the_public_url() {
    let server = start(|dir, port| {
        std::fs::write(dir.join("next.json"), serve_entry(443, port).to_string()).unwrap();
        write_fake_tailscale(dir, r#"cp "$HOME/next.json" "$SERVE_STATE""#);
    })
    .await;
    let tailscale = server.get("/setup/status").await["tailscale"].clone();
    assert_eq!(tailscale["hostname"], "h.ts.net");
    assert_eq!(tailscale["serve_url"], Value::Null);
    assert_eq!(tailscale["suggested_https_port"], 443);

    let (status, body) = server
        .post("/setup/tailscale-serve", json!({ "https_port": 443 }))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body,
        json!({ "status": "published", "url": "https://h.ts.net" })
    );

    // localhost で開いたまま発行しても、スマホには公開 URL が渡る
    let (status, body) = server.post("/auth/pairing/start", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(body["url"]
        .as_str()
        .unwrap()
        .starts_with("https://h.ts.net/pair/pr_"));
}

#[tokio::test]
async fn tailscale_serve_never_replaces_another_app() {
    let server = start(|dir, _| {
        let other = serve_entry(443, 3000).to_string();
        std::fs::write(dir.join("serve.json"), other).unwrap();
        write_fake_tailscale(dir, r#"touch "$HOME/serve-was-run""#);
    })
    .await;
    let tailscale = server.get("/setup/status").await["tailscale"].clone();
    assert_eq!(tailscale["suggested_https_port"], 8443);

    let (status, body) = server
        .post("/setup/tailscale-serve", json!({ "https_port": 443 }))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["code"], "setup.servePortInUse");
    assert!(!server.dir.path().join("serve-was-run").exists());
}

#[tokio::test]
async fn tailscale_serve_does_not_run_when_the_current_config_is_unknown() {
    let server = start(|dir, _| {
        write_script(
            dir,
            "tailscale",
            r#"[ "$1 $2" = "serve --bg" ] && touch "$HOME/serve-was-run"; exit 1"#,
        );
    })
    .await;
    let (status, body) = server
        .post("/setup/tailscale-serve", json!({ "https_port": 443 }))
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["code"], "setup.tailscaleUnavailable");
    assert!(!server.dir.path().join("serve-was-run").exists());
}

#[tokio::test]
async fn tailscale_serve_returns_the_consent_url_without_waiting() {
    let server = start(|dir, _| {
        write_fake_tailscale(
            dir,
            r#"printf '\nServe is not enabled.\n\n         https://login.tailscale.com/f/serve?node=x\n\n'; exec sleep 60"#,
        );
    })
    .await;
    let (status, body) = server
        .post("/setup/tailscale-serve", json!({ "https_port": 443 }))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        json!({
            "status": "consent_required",
            "consent_url": "https://login.tailscale.com/f/serve?node=x",
        })
    );
}

#[tokio::test]
async fn tailscale_serve_failure_returns_the_command_to_run() {
    let server = start(|dir, _| {
        write_fake_tailscale(dir, "echo 'Access denied: serve config denied' >&2; exit 1");
    })
    .await;
    let (status, body) = server
        .post("/setup/tailscale-serve", json!({ "https_port": 8443 }))
        .await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(body["code"], "setup.serveFailed");
    assert!(body["params"]["reason"]
        .as_str()
        .unwrap()
        .contains("Access denied"));
    assert!(body["params"]["command"]
        .as_str()
        .unwrap()
        .starts_with("tailscale serve --bg --https=8443 http://127.0.0.1:"));
}

//! `./any-console setup` の統合テスト。
//!
//! - 質問はサービスの登録だけ。待ち受けはオプションで変え、残りはブラウザの初回設定に任せる
//! - 案内するコマンドは、Tailscale Serve で公開済みの別のアプリを上書きしない
//!   （`tailscale serve --bg` は、同じ入口の設定を確認なしに置き換える）
//! - サービスを起動したら、最後にサインイン用リンクを開き、スマホ用のリンクも出す
//!
//! `tailscale` は代役を使う。

mod common;

use common::launcher::{output_with_timeout, run_within, Launcher};

const NOTHING_PUBLISHED: &str = "{}";
const OTHER_APP_ON_443: &str = r#"{
  "TCP": {
    "443": {
      "HTTPS": true
    }
  },
  "Web": {
    "h.ts.net:443": {
      "Handlers": {
        "/": {
          "Proxy": "http://127.0.0.1:3000"
        }
      }
    }
  }
}"#;

/// `serve_config` は `tailscale serve status --json` の出力。None なら読み取りに失敗する。
fn launcher_with_tailscale(serve_config: Option<&str>) -> Launcher {
    let launcher = Launcher::new();
    if let Some(config) = serve_config {
        std::fs::write(launcher.root().join("serve.json"), config).unwrap();
    }
    launcher.write_command(
        "bin/tailscale",
        r#"case "$*" in
  "status --json") echo '{"Self":{"DNSName":"h.ts.net."}}' ;;
  "serve status --json") cat "$HOME/serve.json" ;;
  serve*) echo "$*" >> "$HOME/serve-calls" ;;
  *) exit 1 ;;
esac"#,
    );
    launcher
}

fn config(launcher: &Launcher, key: &str) -> String {
    let out = output_with_timeout(
        std::process::Command::new(env!("CARGO_BIN_EXE_any-console-server"))
            .args(["config", "get", key])
            .env("ANY_CONSOLE_PROJECT_ROOT", launcher.root())
            .env("ANY_CONSOLE_DATA_DIR", launcher.root().join("data")),
        "",
    );
    assert!(out.status.success(), "{out:?}");
    String::from_utf8(out.stdout).unwrap().trim().to_string()
}

/// サーバのサブコマンドの一部だけを代役にする。`body` で終わらなければ、本物を実行する。
fn wrap_server(launcher: &Launcher, body: &str) {
    let server = launcher.root().join("any-console-server");
    std::fs::rename(&server, launcher.root().join("server")).unwrap();
    launcher.write_command(
        "any-console-server",
        &format!("{body}\nexec \"$HOME/server\" \"$@\""),
    );
}

#[test]
fn setup_asks_only_about_the_service() {
    let launcher = launcher_with_tailscale(Some(NOTHING_PUBLISHED));
    launcher.write_command("bin/claude", "exit 0");
    std::fs::create_dir_all(launcher.root().join("work/app/.git")).unwrap();
    // 2つ目の質問があれば、入力が尽きて失敗する。
    let output = launcher.run(&["setup"], "n\n");

    // 聞かなくなった設定は、代わりに決めたりせず、ブラウザの初回設定に残す。
    assert_eq!(config(&launcher, "jobs"), "");
    assert!(!launcher.root().join(".claude").exists());
    assert!(launcher.recorded("serve-calls").is_empty(), "{output}");
    assert!(output.contains("Next, in your browser"), "{output}");
    assert!(output.contains("./any-console open"), "{output}");
}

#[test]
fn setup_mentions_claude_hooks_only_when_claude_is_found() {
    let launcher = launcher_with_tailscale(Some(NOTHING_PUBLISHED));
    let output = launcher.run(&["setup"], "n\n");
    assert!(output.contains("Next, in your browser"), "{output}");
    assert!(!output.contains("Claude Code hooks"), "{output}");

    launcher.write_command("bin/claude", "exit 0");
    let output = launcher.run(&["setup"], "n\n");
    assert!(output.contains("Claude Code hooks"), "{output}");
}

#[test]
fn non_interactive_setup_asks_nothing_and_registers_agents() {
    let launcher = launcher_with_tailscale(Some(NOTHING_PUBLISHED));
    launcher.write_command("bin/claude", "exit 0");
    launcher.run(&["setup", "--non-interactive", "--port", "9100"], "");
    assert!(config(&launcher, "jobs").contains("Claude Code"));
    assert_eq!(config(&launcher, "port"), "9100");
}

#[test]
fn setup_saves_the_bind_options_and_keeps_them_when_run_again() {
    let launcher = launcher_with_tailscale(None);
    let output = launcher.run(&["setup", "--host", "127.0.0.1", "--port=9100"], "n\n");
    assert!(
        output.contains("127.0.0.1:9100 (this machine only)"),
        "{output}"
    );

    launcher.run(&["setup"], "n\n");
    assert_eq!(config(&launcher, "host"), "127.0.0.1");
    assert_eq!(config(&launcher, "port"), "9100");

    // 片方だけ指定しても、もう片方は変えない。
    launcher.run(&["setup", "--port", "9200"], "n\n");
    assert_eq!(config(&launcher, "host"), "127.0.0.1");
    assert_eq!(config(&launcher, "port"), "9200");
}

#[test]
fn setup_rejects_bad_options_before_doing_anything() {
    for (args, message) in [
        (vec!["setup", "--port", "70000"], "Invalid port: 70000"),
        (vec!["setup", "--port", "0"], "Invalid port: 0"),
        (vec!["setup", "--port"], "--port needs a value"),
        (vec!["setup", "--host", "--port"], "--host needs a value"),
        (
            vec!["setup", "--prot", "9000"],
            "Unknown option for setup: --prot",
        ),
        (
            vec!["setup", "--register-service", "--non-interactive"],
            "cannot be used together",
        ),
    ] {
        let launcher = launcher_with_tailscale(None);
        let out = launcher.output(&args, "");
        assert!(!out.status.success(), "{args:?}");
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(stderr.contains(message), "{stderr}");
        assert!(!launcher.root().join("data").exists(), "{args:?}");
    }
}

/// 8888 を別のアプリが使っていて、8890 が空いているときの代役。
const PORT_8888_IN_USE: &str = r#"[ "$*" != "config free-port" ] || { echo 8890; exit 0; }"#;

#[test]
fn setup_uses_another_port_when_a_new_install_finds_the_default_in_use() {
    let launcher = launcher_with_tailscale(None);
    wrap_server(&launcher, PORT_8888_IN_USE);
    let output = launcher.run(&["setup"], "n\n");
    assert!(output.contains("will use 8890"), "{output}");
    assert_eq!(config(&launcher, "port"), "8890");
}

#[test]
fn setup_does_not_change_the_port_of_an_existing_install() {
    // ポートを決めてある
    let launcher = launcher_with_tailscale(None);
    launcher.run(&["setup", "--port", "8888"], "n\n");
    wrap_server(&launcher, PORT_8888_IN_USE);
    launcher.run(&["setup"], "n\n");
    assert_eq!(config(&launcher, "port"), "8888");

    // サービスを登録済み（使っているのは、自分のサービス）
    let launcher = launcher_with_tailscale(None);
    wrap_server(&launcher, PORT_8888_IN_USE);
    launcher.write_command("bin/uname", "echo Darwin");
    launcher.write_command(
        "Library/LaunchAgents/net.highedge.any-console.plist",
        "登録済み",
    );
    launcher.run(&["setup"], "n\n");
    assert_eq!(config(&launcher, "port"), "");

    // `run` で起動した any-console が答えている
    let launcher = launcher_with_tailscale(None);
    wrap_server(&launcher, PORT_8888_IN_USE);
    launcher.write_command("bin/curl", r#"echo '{"status":"not_found"}'"#);
    launcher.run(&["setup"], "n\n");
    assert_eq!(config(&launcher, "port"), "");
}

/// `status` が案内する Tailscale Serve の行。
fn serve_hint(launcher: &Launcher) -> Option<String> {
    let output = launcher.run(&["status"], "");
    let line = output.lines().find(|l| l.contains("Tailscale Serve"))?;
    Some(line.split_once(": ").unwrap().1.to_string())
}

#[test]
fn the_serve_hint_never_replaces_another_entry() {
    let on_443 = "tailscale serve --bg http://127.0.0.1:8888";
    let on_8443 = "tailscale serve --bg --https=8443 http://127.0.0.1:8888";
    for (config, expected) in [
        (Some(NOTHING_PUBLISHED), Some(on_443)),
        (Some(OTHER_APP_ON_443), Some(on_8443)),
        (
            Some(r#"{"TCP": {"443": {"TCPForward": "127.0.0.1:22"}}}"#),
            Some(on_8443),
        ),
        // `--bg` なしで一時的に公開しているもの
        (
            Some(r#"{"Foreground": {"s1": {"TCP": {"443": {"HTTPS": true}}}}}"#),
            Some(on_8443),
        ),
        // any-console 自身が、別のアプリの下のパスにだけ公開されている
        (
            Some(
                r#"{"TCP": {"443": {"HTTPS": true}}, "Web": {"h.ts.net:443": {"Handlers": {
                "/": {"Proxy": "http://127.0.0.1:3000"},
                "/console": {"Proxy": "http://127.0.0.1:8888"}}}}}"#,
            ),
            Some(on_8443),
        ),
        // 空きが無い、または今の設定を読めない
        (
            Some(r#"{"TCP": {"443": {"HTTPS": true}, "8443": {"HTTPS": true}}}"#),
            None,
        ),
        (None, None),
        // 公開済みなら、その URL
        (
            Some(
                r#"{"TCP": {"443": {"HTTPS": true}, "8443": {"HTTPS": true}}, "Web": {
                "h.ts.net:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:3000"}}},
                "h.ts.net:8443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:8888"}}}}}"#,
            ),
            Some("https://h.ts.net:8443"),
        ),
    ] {
        let hint = serve_hint(&launcher_with_tailscale(config));
        assert_eq!(hint.as_deref(), expected, "{config:?}");
    }
}

/// 画面からの更新はスクリプトだけを先に新しくすることがある。
#[test]
fn no_serve_hint_when_the_server_is_too_old_to_pick_a_port() {
    let launcher = launcher_with_tailscale(Some(NOTHING_PUBLISHED));
    wrap_server(
        &launcher,
        r#"[ "${2:-}" != free-front-port ] || set -- tailscale unknown"#,
    );
    assert_eq!(serve_hint(&launcher), None);
}

/// 登録できない環境では聞かずに案内する。登録を指定していれば、失敗として伝える。
#[test]
fn setup_explains_why_the_service_cannot_be_registered() {
    for (os_name, command, reason) in [
        ("Linux", "bin/systemctl", "systemd is not running here"),
        ("Darwin", "bin/launchctl", "You are not logged in"),
    ] {
        let launcher = launcher_with_tailscale(None);
        launcher.write_command("bin/uname", &format!("echo {os_name}"));
        launcher.write_command(command, "exit 1");
        for (args, ok) in [
            (vec!["setup"], true),
            (vec!["setup", "--register-service"], false),
        ] {
            let out = launcher.output(&args, "");
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert_eq!(out.status.success(), ok, "{args:?}: {stdout}");
            assert!(stdout.contains(reason), "{stdout}");
            assert!(stdout.contains("./any-console run"), "{stdout}");
        }
    }
}

/// sudo を断った場合など。トークンは作り終えているので、表示までは進める。
#[test]
fn setup_continues_to_the_guide_when_the_registration_fails() {
    for (os_name, command) in [("Linux", "bin/sudo"), ("Darwin", "bin/launchctl")] {
        let launcher = launcher_with_tailscale(None);
        launcher.write_command("bin/uname", &format!("echo {os_name}"));
        launcher.write_command("bin/id", "echo 1000");
        launcher.write_command(command, "[ \"$1\" = print ]");
        let out = launcher.output(&["setup", "--register-service"], "");
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(!out.status.success(), "{stdout}");
        assert!(stdout.contains("could not be registered"), "{stdout}");
        assert!(stdout.contains("Auth token (save this"), "{stdout}");
        assert!(!stdout.contains("Starting service"), "{stdout}");
    }
}

/// 起動したサーバ。サービスの登録はこの機械に触れないよう `sudo` と `systemctl` を代役にし、起動だけ実際に行う。
/// macOS の launchctl は代役にしていないため、Linux でだけ使う。
#[cfg(target_os = "linux")]
struct RunningSetup {
    launcher: Launcher,
    port: u16,
    output: String,
}

#[cfg(target_os = "linux")]
impl Drop for RunningSetup {
    fn drop(&mut self) {
        // 起動していなければ止めるものが無いだけなので、失敗してよい
        let _ = std::process::Command::new("sh")
            .args(["-c", "kill \"$(cat server.pid)\""])
            .current_dir(self.launcher.root())
            .status();
    }
}

#[cfg(target_os = "linux")]
impl RunningSetup {
    /// サービスを登録する setup を最後まで進める。`public_url` は、公開先 `https://h.ts.net` に届いたときの
    /// curl の代役の動き（`$path` がパス）。None なら公開していない。
    fn new(public_url: Option<&str>) -> Self {
        let port = std::net::TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap()
            .port();
        let published = format!(
            r#"{{"TCP": {{"443": {{"HTTPS": true}}}},
                "Web": {{"h.ts.net:443": {{"Handlers": {{"/": {{"Proxy": "http://127.0.0.1:{port}"}}}}}}}}}}"#
        );
        let launcher = launcher_with_tailscale(Some(match public_url {
            Some(_) => &published,
            None => NOTHING_PUBLISHED,
        }));
        launcher.write_command(
            "bin/sudo",
            r#"case "$*" in
  tee*) cat > /dev/null ;;
  "systemctl restart"*)
    "$HOME/any-console-server" > /dev/null 2>&1 &
    echo $! > "$HOME/server.pid" ;;
esac"#,
        );
        // root だとスクリプトは sudo を通さず、実際の /etc に書いてしまう。
        launcher.write_command("bin/id", "echo 1000");
        launcher.write_command("bin/xdg-open", r#"echo "$1" > "$HOME/opened""#);
        launcher.write_command(
            "bin/curl",
            &format!(
                r#"echo "$*" >> "$HOME/curl-calls"
port={port}
for arg; do
  case "$arg" in https://h.ts.net*) path=${{arg#https://h.ts.net}}; {} ;; esac
done
exec /usr/bin/curl "$@""#,
                public_url.unwrap_or("exit 7")
            ),
        );

        let bind = ["--host", "127.0.0.1", "--port", &port.to_string()];
        let out = launcher.output(&[&["setup", "--register-service"], &bind[..]].concat(), "");
        let setup = Self {
            launcher,
            port,
            output: String::from_utf8_lossy(&out.stdout).into_owned(),
        };
        assert!(out.status.success(), "{out:?}");
        setup
    }

    /// 出力のうち、`base` で始まるリンクの行。
    fn link(&self, base: &str) -> Option<&str> {
        self.output
            .lines()
            .map(str::trim)
            .find(|line| line.starts_with(base))
    }

    fn browser_link(&self) -> &str {
        self.link(&format!("http://localhost:{}/pair/su_", self.port))
            .unwrap_or_else(|| panic!("no sign-in link: {}", self.output))
    }

    /// リンクを開いた画面と同じように、サインインを完了する。
    async fn claim(&self, link: &str) -> reqwest::StatusCode {
        let (_, pair) = link.split_once("/pair/").unwrap();
        let (id, token) = pair.split_once("?t=").unwrap();
        common::client()
            .post(format!(
                "http://127.0.0.1:{}/auth/pairing/{id}/claim",
                self.port
            ))
            .json(&serde_json::json!({ "token": token }))
            .send()
            .await
            .unwrap()
            .status()
    }
}

#[cfg(target_os = "linux")]
#[test]
fn setup_opens_a_sign_in_link_after_starting_the_service() {
    let setup = RunningSetup::new(None);
    let opened = setup.launcher.root().join("opened");
    for _ in 0..50 {
        if opened.exists() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    assert_eq!(
        std::fs::read_to_string(opened).unwrap().trim(),
        setup.browser_link()
    );
    assert!(!setup.output.contains("/pair/ph_"), "{}", setup.output);
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn setup_shows_a_phone_link_without_sending_the_auth_token() {
    let setup = RunningSetup::new(Some(
        r#"exec /usr/bin/curl -fsS "http://127.0.0.1:$port$path""#,
    ));
    let phone_link = setup
        .link("https://h.ts.net/pair/ph_")
        .unwrap_or_else(|| panic!("no phone link: {}", setup.output));

    // あとからブラウザ用のリンクを出しても、両方使える。どちらも1回だけ。
    for link in [setup.browser_link(), phone_link] {
        assert_eq!(setup.claim(link).await, reqwest::StatusCode::OK, "{link}");
        assert_eq!(setup.claim(link).await, reqwest::StatusCode::GONE, "{link}");
    }

    let root = setup.launcher.root();
    let auth = std::fs::read_to_string(root.join("data/auth.json")).unwrap();
    let auth: serde_json::Value = serde_json::from_str(&auth).unwrap();
    let calls = setup.launcher.recorded("curl-calls").join("\n");
    assert!(calls.contains("https://h.ts.net/"), "{calls}");
    assert!(!calls.contains(auth["token"].as_str().unwrap()), "{calls}");
}

#[cfg(target_os = "linux")]
#[test]
fn setup_shows_no_phone_link_when_the_public_url_is_not_any_console() {
    for public_url in ["exit 7", "echo '<html></html>'; exit 0"] {
        let setup = RunningSetup::new(Some(public_url));
        assert!(!setup.output.contains("/pair/ph_"), "{}", setup.output);
        assert!(
            setup.output.contains("Could not create a pairing QR"),
            "{}",
            setup.output
        );
        // スマホ用を出せなくても、ブラウザ用のリンクは出す。
        setup.browser_link();
    }
}

#[test]
fn setup_does_not_open_a_link_without_the_service() {
    let output = launcher_with_tailscale(Some(NOTHING_PUBLISHED)).run(&["setup"], "n\n");
    assert!(!output.contains("/pair/"), "{output}");
}

/// install.sh が使う質問。標準出力は、既定から変えたポートだけにする。
#[test]
fn ask_port_prints_only_a_port_that_differs_from_the_default() {
    let used = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let used = used.local_addr().unwrap().port().to_string();
    let retry = format!("abc\n0\n65536\n{used}\n9123\n");
    for (in_use, stdin, answer) in [
        (false, "\n", ""),
        (false, "", ""),
        (false, "9123\n", "9123"),
        (false, retry.as_str(), "9123"),
        (true, "\n", "8890"),
    ] {
        let launcher = launcher_with_tailscale(None);
        let first = if in_use { "8890" } else { "8888" };
        launcher.write_command(
            "any-console-server",
            &format!(
                r#"case "$*" in "config free-port") echo {first}; exit ;; "config free-port 9123") echo 9123; exit ;; esac
exec '{}' "$@""#,
                env!("CARGO_BIN_EXE_any-console-server")
            ),
        );
        let out = launcher.output(&["ask-port"], stdin);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(out.status.success(), "{stderr}");
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), answer);
        assert_eq!(stderr.contains("Port 8888 is used by another app"), in_use);
        if stdin == retry {
            assert_eq!(stderr.matches("Enter a number").count(), 3, "{stderr}");
            assert!(stderr.contains(&format!("Port {used} cannot be used")));
        }
    }
}

#[test]
fn ask_port_does_not_ask_again_once_the_port_is_saved() {
    let launcher = launcher_with_tailscale(None);
    launcher.run(&["setup", "--non-interactive", "--port", "9123"], "");
    let out = launcher.output(&["ask-port"], "9124\n");
    assert!(out.status.success() && out.stdout.is_empty() && out.stderr.is_empty());
}

#[test]
fn a_hung_command_fails_and_leaves_no_child_behind() {
    let dir = tempfile::tempdir().unwrap();
    let mut command = std::process::Command::new("bash");
    // 子が生き残れば、後でファイルができる。
    command
        .args(["-c", "(sleep 2; : > survived) & wait"])
        .current_dir(dir.path());
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        run_within(&mut command, "", std::time::Duration::from_millis(500))
    }));
    assert!(result.is_err());
    std::thread::sleep(std::time::Duration::from_secs(3));
    assert!(!dir.path().join("survived").exists());
}

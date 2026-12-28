//! `./any-console setup` の統合テスト。
//!
//! - Tailscale Serve で公開済みの別のアプリを上書きしない（`tailscale serve --bg` は、
//!   同じ入口の設定を確認なしに置き換える）
//! - サービスを起動したら、最後にサインイン用リンクを開く
//!
//! `tailscale` は代役を使う。

mod common;

use common::launcher::Launcher;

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
  "serve --bg "*)
    echo "$*" >> "$HOME/serve-calls"
    port=443
    case "$3" in --https=*) port=${3#--https=} ;; esac
    for target; do :; done
    echo "{\"TCP\":{\"$port\":{\"HTTPS\":true}},\"Web\":{\"h.ts.net:$port\":{\"Handlers\":{\"/\":{\"Proxy\":\"$target\"}}}}}" > "$HOME/serve.json" ;;
  *) exit 1 ;;
esac"#,
    );
    launcher
}

/// 対話の setup を最後まで進める（HTTPS の公開だけ「はい」）。
fn setup(launcher: &Launcher) -> String {
    // 待ち受けアドレス・ポート・ワークスペース・サービス登録・HTTPS の公開
    launcher.run(&["setup"], "\n\n\nn\ny\n")
}

fn serve_calls(launcher: &Launcher) -> Vec<String> {
    launcher.recorded("serve-calls")
}

#[test]
fn setup_publishes_on_443_when_it_is_free() {
    let launcher = launcher_with_tailscale(Some(NOTHING_PUBLISHED));
    let output = setup(&launcher);
    assert_eq!(
        serve_calls(&launcher),
        ["serve --bg http://127.0.0.1:8888"],
        "{output}"
    );
    assert!(output.contains("OK: https://h.ts.net\u{1b}"), "{output}");
}

#[test]
fn setup_publishes_on_8443_when_443_belongs_to_another_app() {
    let launcher = launcher_with_tailscale(Some(OTHER_APP_ON_443));
    let output = setup(&launcher);
    assert_eq!(
        serve_calls(&launcher),
        ["serve --bg --https=8443 http://127.0.0.1:8888"],
        "{output}"
    );
    assert!(output.contains("OK: https://h.ts.net:8443"), "{output}");
}

#[test]
fn setup_does_not_replace_other_kinds_of_entries_on_443() {
    for config in [
        r#"{"TCP": {"443": {"TCPForward": "127.0.0.1:22"}}}"#,
        // `--bg` なしで一時的に公開しているもの
        r#"{"Foreground": {"s1": {"TCP": {"443": {"HTTPS": true}}}}}"#,
        // any-console 自身が、別のアプリの下のパスにだけ公開されている
        r#"{"TCP": {"443": {"HTTPS": true}}, "Web": {"h.ts.net:443": {"Handlers": {
            "/": {"Proxy": "http://127.0.0.1:3000"},
            "/console": {"Proxy": "http://127.0.0.1:8888"}}}}}"#,
    ] {
        let launcher = launcher_with_tailscale(Some(config));
        setup(&launcher);
        assert_eq!(
            serve_calls(&launcher),
            ["serve --bg --https=8443 http://127.0.0.1:8888"],
            "{config}"
        );
    }
}

#[test]
fn setup_does_not_publish_when_no_port_is_known_to_be_free() {
    let both_used = r#"{"TCP": {"443": {"HTTPS": true}, "8443": {"HTTPS": true}}}"#;
    for (config, message) in [
        (Some(both_used), "Ports 443 and 8443 are already used"),
        (None, "Could not read the current Tailscale Serve entries"),
    ] {
        let launcher = launcher_with_tailscale(config);
        let output = setup(&launcher);
        assert!(serve_calls(&launcher).is_empty(), "{output}");
        assert!(output.contains(message), "{output}");
    }
}

/// 画面からの更新はスクリプトだけを先に新しくすることがある。
#[test]
fn setup_does_not_publish_when_the_server_is_too_old_to_pick_a_port() {
    let launcher = launcher_with_tailscale(Some(NOTHING_PUBLISHED));
    let server = launcher.root().join("any-console-server");
    std::fs::rename(&server, launcher.root().join("server")).unwrap();
    launcher.write_command(
        "any-console-server",
        "[ \"${2:-}\" != free-front-port ] || set -- tailscale unknown\nexec \"$HOME/server\" \"$@\"",
    );
    let output = setup(&launcher);
    assert!(serve_calls(&launcher).is_empty(), "{output}");
    assert!(output.contains("Could not read the current"), "{output}");
}

#[test]
fn setup_keeps_an_existing_any_console_entry_and_shows_its_url() {
    let config = r#"{
        "TCP": {"443": {"HTTPS": true}, "8443": {"HTTPS": true}},
        "Web": {
            "h.ts.net:443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:3000"}}},
            "h.ts.net:8443": {"Handlers": {"/": {"Proxy": "http://127.0.0.1:8888"}}}
        }
    }"#;
    let launcher = launcher_with_tailscale(Some(config));
    let output = setup(&launcher);
    assert!(serve_calls(&launcher).is_empty(), "{output}");
    assert!(
        output.contains("Already exposed via Tailscale Serve (https://h.ts.net:8443)"),
        "{output}"
    );
}

#[test]
fn status_suggests_a_command_that_does_not_replace_another_app() {
    let output = launcher_with_tailscale(Some(OTHER_APP_ON_443)).run(&["status"], "");
    assert!(
        output.contains("tailscale serve --bg --https=8443 http://127.0.0.1:8888"),
        "{output}"
    );
    assert!(!output.contains("serve --bg http"), "{output}");
}

/// サービスの登録はこの機械に触れないよう `sudo` と `systemctl` を代役にし、起動だけ実際に行う。
/// macOS の launchctl は代役にしていないため、Linux でだけ実行する。
#[cfg(target_os = "linux")]
#[test]
fn setup_opens_a_sign_in_link_after_starting_the_service() {
    struct Server<'a>(&'a std::path::Path);
    impl Drop for Server<'_> {
        fn drop(&mut self) {
            // 起動していなければ止めるものが無いだけなので、失敗してよい
            let _ = std::process::Command::new("sh")
                .args(["-c", "kill \"$(cat server.pid)\""])
                .current_dir(self.0)
                .status();
        }
    }

    let launcher = launcher_with_tailscale(Some(NOTHING_PUBLISHED));
    let root = launcher.root();
    let _server = Server(root);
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
    launcher.write_command("bin/systemctl", "exit 0");
    launcher.write_command("bin/xdg-open", r#"echo "$1" > "$HOME/opened""#);
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();

    // 待ち受けアドレス・ポート・ワークスペース・サービス登録・HTTPS の公開
    let output = launcher.run(&["setup"], &format!("127.0.0.1\n{port}\n\ny\nn\n"));

    let link = output
        .lines()
        .map(str::trim)
        .find(|line| line.starts_with(&format!("http://localhost:{port}/pair/su_")))
        .unwrap_or_else(|| panic!("no sign-in link: {output}"));
    let opened = root.join("opened");
    for _ in 0..50 {
        if opened.exists() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    assert_eq!(std::fs::read_to_string(opened).unwrap().trim(), link);
}

#[test]
fn setup_does_not_open_a_link_without_the_service() {
    let output = setup(&launcher_with_tailscale(Some(NOTHING_PUBLISHED)));
    assert!(!output.contains("/pair/su_"), "{output}");
}

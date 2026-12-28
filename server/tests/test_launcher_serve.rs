//! `./any-console` が、Tailscale Serve で公開済みの別のアプリを上書きしないことの統合テスト。
//!
//! `tailscale serve --bg` は同じ入口（既定は 443）の設定を確認なしに置き換える。
//! スクリプトをバイナリ配布と同じ配置で一時ディレクトリに置き、実際の対話を標準入力で
//! 進めて確かめる。`tailscale` は PATH に置いた代役を使う。

use std::io::Write;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::Path;
use std::process::{Command, Stdio};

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

struct Launcher {
    dir: tempfile::TempDir,
}

impl Launcher {
    /// `serve_config` は `tailscale serve status --json` の出力。None なら読み取りに失敗する。
    fn new(serve_config: Option<&str>) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../any-console");
        std::fs::copy(script, root.join("any-console")).unwrap();
        symlink(
            env!("CARGO_BIN_EXE_any-console-server"),
            root.join("any-console-server"),
        )
        .unwrap();
        if let Some(config) = serve_config {
            std::fs::write(root.join("serve.json"), config).unwrap();
        }
        let launcher = Self { dir };
        launcher.write_command("tmux", "echo 'tmux 3.4'");
        launcher.write_command(
            "tailscale",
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

    fn write_command(&self, name: &str, body: &str) {
        let bin = self.dir.path().join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        let path = bin.join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn run(&self, args: &[&str], stdin: &str) -> String {
        let root = self.dir.path();
        let mut child = Command::new("bash")
            .arg(root.join("any-console"))
            .args(args)
            .env("HOME", root)
            .env("ANY_CONSOLE_PROJECT_ROOT", root)
            // 指定しないと、この機械に登録済みのサービスのデータを引き継いでしまう。
            .env("ANY_CONSOLE_DATA_DIR", root.join("data"))
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", root.join("bin").display()),
            )
            // CI=true だと setup が質問を省く。
            .env_remove("CI")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(stdin.as_bytes())
            .unwrap();
        let out = child.wait_with_output().unwrap();
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    }

    /// 対話の setup を最後まで進める（HTTPS の公開だけ「はい」）。
    fn setup(&self) -> String {
        // 待ち受けアドレス・ポート・ワークスペース・サービス登録・HTTPS の公開
        self.run(&["setup"], "\n\n\nn\ny\n")
    }

    fn serve_calls(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.path().join("serve-calls"))
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .collect()
    }
}

#[test]
fn setup_publishes_on_443_when_it_is_free() {
    let launcher = Launcher::new(Some(NOTHING_PUBLISHED));
    let output = launcher.setup();
    assert_eq!(
        launcher.serve_calls(),
        ["serve --bg http://127.0.0.1:8888"],
        "{output}"
    );
    assert!(output.contains("OK: https://h.ts.net\u{1b}"), "{output}");
}

#[test]
fn setup_publishes_on_8443_when_443_belongs_to_another_app() {
    let launcher = Launcher::new(Some(OTHER_APP_ON_443));
    let output = launcher.setup();
    assert_eq!(
        launcher.serve_calls(),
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
        let launcher = Launcher::new(Some(config));
        launcher.setup();
        assert_eq!(
            launcher.serve_calls(),
            ["serve --bg --https=8443 http://127.0.0.1:8888"],
            "{config}"
        );
    }
}

#[test]
fn setup_does_not_publish_when_no_port_is_known_to_be_free() {
    let both_used = r#"{"TCP": {"443": {"HTTPS": true}, "8443": {"HTTPS": true}}}"#;
    for config in [Some(both_used), None] {
        let launcher = Launcher::new(config);
        let output = launcher.setup();
        assert!(launcher.serve_calls().is_empty(), "{output}");
    }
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
    let launcher = Launcher::new(Some(config));
    let output = launcher.setup();
    assert!(launcher.serve_calls().is_empty(), "{output}");
    assert!(
        output.contains("Already exposed via Tailscale Serve (https://h.ts.net:8443)"),
        "{output}"
    );
}

#[test]
fn status_suggests_a_command_that_does_not_replace_another_app() {
    let output = Launcher::new(Some(OTHER_APP_ON_443)).run(&["status"], "");
    assert!(
        output.contains("tailscale serve --bg --https=8443 http://127.0.0.1:8888"),
        "{output}"
    );
    assert!(!output.contains("serve --bg http"), "{output}");
}

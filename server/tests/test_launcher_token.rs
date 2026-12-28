//! `./any-console` が、認証トークンを作ってからサーバを起動することの統合テスト。
//!
//! `data/auth.json` が無いサーバは認証なしで動くため、順番が逆だと、その間は誰でも操作できる。
//! OS のコマンドはすべて代役にし、サービスの登録がこの機械に触れないようにする。

use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::Path;
use std::process::{Command, Stdio};

/// サーバが起動するときに呼ばれ、その時点でトークンがあるかを記録する。
const RECORD_START: &str =
    r#"if [ -f "$HOME/data/auth.json" ]; then echo ready; else echo missing; fi >> "$HOME/starts""#;

struct Launcher {
    dir: tempfile::TempDir,
}

impl Launcher {
    fn new(os_name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let launcher = Self { dir };
        let root = launcher.dir.path();
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../any-console");
        std::fs::copy(script, root.join("any-console")).unwrap();
        // 引数なし（サーバの起動）だけを記録に置き換える。
        launcher.write_command(
            "any-console-server",
            &format!(
                "[ $# -eq 0 ] || exec '{}' \"$@\"\n{RECORD_START}",
                env!("CARGO_BIN_EXE_any-console-server")
            ),
        );
        launcher.write_command("bin/uname", &format!("echo {os_name}"));
        // root だとスクリプトは sudo を通さず、実際の /etc に書いてしまう。
        launcher.write_command("bin/id", "echo 1000");
        launcher.write_command("bin/tmux", "echo 'tmux 3.4'");
        launcher.write_command("bin/codesign", "exit 0");
        launcher.write_command("bin/systemctl", "exit 0");
        launcher.write_command(
            "bin/sudo",
            &format!(
                "case \"$*\" in\n  tee*) cat > /dev/null ;;\n  'systemctl restart'*) {RECORD_START} ;;\nesac"
            ),
        );
        launcher.write_command(
            "bin/launchctl",
            &format!(
                "case \"$1\" in\n  bootstrap|kickstart) {RECORD_START} ;;\n  print) echo 'state = running' ;;\nesac"
            ),
        );
        launcher
    }

    fn write_command(&self, path: &str, body: &str) {
        let path = self.dir.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn run(&self, args: &[&str], stdin: &str) -> String {
        let root = self.dir.path();
        let mut child = Command::new("bash")
            .arg(root.join("any-console"))
            .args(args)
            .env("HOME", root)
            .env("USER", "tester")
            .env("ANY_CONSOLE_PROJECT_ROOT", root)
            // 指定しないと、この機械に登録済みのサービスのデータを引き継いでしまう。
            .env("ANY_CONSOLE_DATA_DIR", root.join("data"))
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", root.join("bin").display()),
            )
            .env_remove("ANY_CONSOLE_DISABLE_AUTH")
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

    /// サーバを起動した時点の記録（起動の操作ごとに1つ）。
    fn starts(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.path().join("starts"))
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .collect()
    }

    fn token(&self) -> String {
        let auth = std::fs::read_to_string(self.dir.path().join("data/auth.json")).unwrap();
        let auth: serde_json::Value = serde_json::from_str(&auth).unwrap();
        auth["token"].as_str().unwrap().to_string()
    }
}

#[test]
fn setup_creates_the_token_before_starting_the_service() {
    for os_name in ["Linux", "Darwin"] {
        let launcher = Launcher::new(os_name);
        // 待ち受けアドレス・ポート・ワークスペース・サービス登録
        let output = launcher.run(&["setup"], "\n\n\ny\n");
        let starts = launcher.starts();
        assert!(!starts.is_empty(), "{os_name}: {output}");
        assert!(starts.iter().all(|s| s == "ready"), "{os_name}: {starts:?}");
        // 先に作っても、最後の案内で1回だけ見せる。
        assert_eq!(output.matches(&launcher.token()).count(), 1, "{output}");
    }
}

#[test]
fn run_creates_and_shows_the_token_when_there_is_none() {
    let launcher = Launcher::new("Linux");
    let output = launcher.run(&["run"], "");
    assert_eq!(launcher.starts(), ["ready"]);
    let token = launcher.token();
    assert!(output.contains(&token), "{output}");

    let output = launcher.run(&["run"], "");
    assert_eq!(launcher.token(), token);
    assert!(!output.contains(&token), "{output}");
}

#[test]
fn run_keeps_authentication_turned_off() {
    let launcher = Launcher::new("Linux");
    let auth = r#"{"token": ""}"#;
    std::fs::create_dir(launcher.dir.path().join("data")).unwrap();
    std::fs::write(launcher.dir.path().join("data/auth.json"), auth).unwrap();
    launcher.run(&["run"], "");
    assert_eq!(launcher.token(), "");
}

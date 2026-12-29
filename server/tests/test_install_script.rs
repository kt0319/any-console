//! `install.sh` の統合テスト。リリースの取得は `curl` の代役で、サービスの操作は OS のコマンドの代役で行う。
//!
//! 端末（/dev/tty）の有無で動きが変わるため、util-linux の `script` と `setsid` で両方を作る。
#![cfg(target_os = "linux")]

mod common;

use common::launcher::{output_with_timeout, Launcher};

struct Installer {
    /// `HOME` と、コマンドの代役の置き場所に使う。
    home: Launcher,
}

impl Installer {
    /// サービスの操作に sudo が要らず、登録先も HOME の下になるため、macOS として動かす。
    fn new() -> Self {
        let home = Launcher::new();
        home.write_command(
            "bin/uname",
            "case \"$1\" in -m) echo x86_64 ;; *) echo Darwin ;; esac",
        );
        home.write_command("bin/codesign", "exit 0");
        home.write_command("bin/security", "exit 0");
        home.write_command(
            "bin/launchctl",
            r#"case "$1" in
  bootstrap|kickstart) echo "$1" >> "$HOME/starts" ;;
  print) echo 'state = running' ;;
esac"#,
        );
        // 展開先のサーバが答えるのは待たない（リンクの表示は test_launcher_setup.rs で確かめる）。
        home.write_command(
            "bin/curl",
            r#"dest=
while [ $# -gt 0 ]; do
  case "$1" in
    -o) dest=$2; shift ;;
    https://api.github.com/*) printf '{"tag_name": "%s"}' "$(cat "$HOME/latest")"; exit 0 ;;
    https://github.com/*) cp "$HOME/releases/${1##*/}" "$dest"; exit ;;
  esac
  shift
done
exit 7"#,
        );
        home.write_command("bin/sleep", "exit 0");
        let installer = Self { home };
        installer.release("v1.0.0", |_| {});
        installer
    }

    fn sh(&self, script: &str) -> std::process::Output {
        let mut command = std::process::Command::new("bash");
        command
            .args(["-c", script])
            .current_dir(self.home.root())
            .env("HOME", self.home.root())
            .env("USER", "tester")
            .env("ANY_CONSOLE_DATA_DIR", self.home.root().join("data"))
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", self.home.root().join("bin").display()),
            )
            .env_remove("CI")
            .env_remove("ANY_CONSOLE_PROJECT_ROOT");
        output_with_timeout(&mut command, "")
    }

    /// 最新のリリースを作る。`edit` で、入る `any-console` を書き換えられる。
    fn release(&self, tag: &str, edit: impl Fn(&mut String)) {
        let root = self.home.root();
        let mut script = std::fs::read_to_string(root.join("any-console")).unwrap();
        edit(&mut script);
        std::fs::write(root.join("edited"), script).unwrap();
        std::fs::write(root.join("latest"), tag).unwrap();
        let name = format!("any-console-{tag}-x86_64-apple-darwin");
        let out = self.sh(&format!(
            "set -e; mkdir -p releases/{name}/agent_manifests; cd releases
             cp ../edited {name}/any-console; cp ../any-console-server {name}/
             echo {tag} > {name}/VERSION
             tar czf {name}.tar.gz {name}; sha256sum {name}.tar.gz > {name}.tar.gz.sha256"
        ));
        assert!(out.status.success(), "{out:?}");
    }

    /// README の1行と同じように、パイプから実行する。
    fn install(&self, terminal: bool, env: &str) -> String {
        self.install_answering(terminal, env, "")
    }

    /// `answer` は、端末から入力するポート。空なら Enter だけを押す。
    fn install_answering(&self, terminal: bool, env: &str, answer: &str) -> String {
        let install = concat!(env!("CARGO_MANIFEST_DIR"), "/../install.sh");
        let pipe = format!("cat {install} | {env} bash");
        let out = self.sh(&if terminal {
            format!("echo {answer} | script -qec '{pipe}' /dev/null")
        } else {
            format!("setsid -w bash -c '{pipe}' 2>&1")
        });
        let output = String::from_utf8_lossy(&out.stdout).into_owned();
        assert!(out.status.success(), "{output}");
        output
    }

    /// ポートの質問で Ctrl+C を押す（端末に \x03 を送る）。
    fn install_interrupted(&self) -> String {
        let install = concat!(env!("CARGO_MANIFEST_DIR"), "/../install.sh");
        let out = self.sh(&format!(
            "touch typescript
             (until grep -q 'Port \\[' typescript; do /usr/bin/sleep 0.1; done; printf '\\003'; /usr/bin/sleep 1) \\
               | timeout 30 script -qfec 'cat {install} | bash' typescript"
        ));
        String::from_utf8_lossy(&out.stdout).into_owned()
    }

    fn registered(&self) -> bool {
        self.home
            .root()
            .join("Library/LaunchAgents/net.highedge.any-console.plist")
            .exists()
    }

    fn saved_port(&self) -> String {
        let out = self.sh(".any-console/any-console-server config get port");
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn starts(&self) -> usize {
        self.home.recorded("starts").len()
    }
}

const NEXT_COMMAND: &str = "/.any-console && ./any-console setup";
const RUN_COMMAND: &str = "/.any-console && ./any-console run";

#[test]
fn a_new_install_registers_and_starts_the_service() {
    let installer = Installer::new();
    let output = installer.install(true, "");
    assert!(installer.registered(), "{output}");
    assert!(installer.starts() > 0, "{output}");
    assert!(
        output.contains("=== Install complete (v1.0.0) ==="),
        "{output}"
    );
    assert!(!output.contains(NEXT_COMMAND), "{output}");
    // トークンの表示は1回だけ。setup を2回実行しない。
    assert_eq!(output.matches("Auth token (save this").count(), 1);
}

#[test]
fn a_new_install_without_a_terminal_or_on_request_only_shows_the_next_command() {
    for (terminal, env) in [
        (false, ""),
        (true, "ANY_CONSOLE_NO_SERVICE=1"),
        (true, "CI=true"),
    ] {
        let installer = Installer::new();
        let output = installer.install(terminal, env);
        assert!(!installer.registered(), "{terminal} {env}: {output}");
        assert!(output.contains(NEXT_COMMAND), "{terminal} {env}: {output}");
    }
}

#[test]
fn a_new_install_asks_for_the_port_once_and_saves_it() {
    for (terminal, env, answer, asked, saved) in [
        (true, "", "9123", 1, "9123"),
        (true, "ANY_CONSOLE_NO_SERVICE=1", "9123", 1, "9123"),
        (true, "CI=true", "9123", 0, ""),
        (false, "", "", 0, ""),
    ] {
        let installer = Installer::new();
        let output = installer.install_answering(terminal, env, answer);
        let case = format!("{terminal} {env}: {output}");
        assert_eq!(output.matches("Port [").count(), asked, "{case}");
        // 既定の 8888 をこの機械の別のアプリが使っていると、聞かなくても空きポートが保存される。
        if asked == 1 {
            assert_eq!(installer.saved_port(), saved, "{case}");
        } else {
            assert_ne!(installer.saved_port(), "9123", "{case}");
        }

        installer.release("v1.1.0", |_| {});
        let output = installer.install_answering(terminal, env, "9124");
        assert!(!output.contains("Port ["), "{case}{output}");
    }
}

/// ポートの質問で Ctrl+C を押した人が、案内どおり ANY_CONSOLE_NO_SERVICE=1 を付けてやり直す。
#[test]
fn an_interrupted_new_install_starts_over() {
    for (env, registered) in [("ANY_CONSOLE_NO_SERVICE=1", false), ("", true)] {
        let installer = Installer::new();
        let output = installer.install_interrupted();
        assert!(output.contains("Port ["), "{output}");
        assert!(!output.contains("any-console setup ==="), "{output}");

        let output = installer.install_answering(true, env, "9123");
        assert!(output.contains("was interrupted"), "{output}");
        assert_eq!(installer.saved_port(), "9123", "{output}");
        assert_eq!(installer.registered(), registered, "{output}");
        assert_eq!(output.contains(RUN_COMMAND), !registered, "{output}");

        let output = installer.install(true, env);
        assert!(output.contains("already up to date"), "{output}");
        assert_eq!(output.contains(RUN_COMMAND), !registered, "{output}");
    }
}

/// 中断のあとに自分で setup を済ませた人は、導入済みとして扱う。
#[test]
fn an_interrupted_install_finished_by_hand_does_not_start_over() {
    let installer = Installer::new();
    installer.install_interrupted();
    let out = installer.sh(".any-console/any-console setup --non-interactive");
    assert!(out.status.success(), "{out:?}");

    let output = installer.install(true, "");
    assert!(output.contains("already up to date"), "{output}");
    assert!(!installer.registered(), "{output}");
    installer.release("v1.1.0", |_| {});
    let output = installer.install(true, "");
    assert!(!output.contains("Port ["), "{output}");
    assert!(!installer.registered(), "{output}");
}

/// install.sh は main から配られるため、それより古いリリースも入れられないといけない。
#[test]
fn a_release_without_the_option_is_installed_as_before() {
    let installer = Installer::new();
    installer.release("v0.9.0", |script| {
        *script = script
            .replace("--register-service", "--unknown")
            .replace("ask-port", "unknown-command");
    });
    let output = installer.install(true, "");
    assert!(!installer.registered(), "{output}");
    assert!(!output.contains("Port ["), "{output}");
    assert!(output.contains("Install complete (v0.9.0)"), "{output}");
    assert!(output.contains(NEXT_COMMAND), "{output}");
}

#[test]
fn an_update_never_registers_the_service_but_restarts_a_registered_one() {
    let installer = Installer::new();
    installer.install(true, "ANY_CONSOLE_NO_SERVICE=1");
    installer.release("v1.1.0", |_| {});
    let output = installer.install(true, "");
    assert!(!installer.registered(), "{output}");
    assert!(output.contains(NEXT_COMMAND), "{output}");

    let installer = Installer::new();
    installer.install(true, "");
    let starts = installer.starts();
    installer.release("v1.1.0", |_| {});
    let output = installer.install(true, "");
    assert!(output.contains("Update complete (v1.1.0)"), "{output}");
    assert!(installer.starts() > starts, "{output}");
}

#[test]
fn a_failed_registration_leaves_the_files_and_says_how_to_continue() {
    let installer = Installer::new();
    installer
        .home
        .write_command("bin/launchctl", "[ \"$1\" = print ]");
    let output = installer.install(true, "");
    let installed = installer.home.root().join(".any-console/any-console");
    assert!(installed.exists(), "{output}");
    assert!(
        output.contains("any-console is not running as a service yet"),
        "{output}"
    );
    assert!(output.contains(NEXT_COMMAND), "{output}");
    assert!(!output.contains("Install complete"), "{output}");
}

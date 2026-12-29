//! `./any-console` を一時ディレクトリで動かすヘルパー。
//!
//! スクリプトをバイナリ配布と同じ配置で置き、対話は標準入力で進める。OS のコマンドは
//! `bin/` に代役を置いて差し替える（この機械のサービス・データ・ブラウザに触れないため）。

use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::sync::mpsc;
use std::time::Duration;

const COMMAND_TIMEOUT: Duration = Duration::from_secs(60);

pub fn output_with_timeout(command: &mut Command, stdin: &str) -> Output {
    run_within(command, stdin, COMMAND_TIMEOUT)
}

/// 時間内に終わらなければ、子孫ごと止めて失敗させる。孫がパイプを持ったままだと読み取りが
/// 終わらないため、プロセスグループ単位で止める。
pub fn run_within(command: &mut Command, stdin: &str, timeout: Duration) -> Output {
    let mut child = command
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let group = child.id() as libc::pid_t;
    let mut input = child.stdin.take().unwrap();
    let stdin = stdin.as_bytes().to_vec();
    let (sender, receiver) = mpsc::channel();
    std::thread::spawn(move || {
        // 読まずに終わるコマンドもあるため、書き込みの失敗は見ない。
        let _ = input.write_all(&stdin);
        drop(input);
        let _ = sender.send(child.wait_with_output());
    });
    match receiver.recv_timeout(timeout) {
        Ok(out) => out.unwrap(),
        Err(_) => {
            unsafe { libc::killpg(group, libc::SIGKILL) };
            panic!("command did not finish within {timeout:?}: {command:?}");
        }
    }
}

pub struct Launcher {
    dir: tempfile::TempDir,
}

impl Launcher {
    pub fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../any-console");
        std::fs::copy(script, dir.path().join("any-console")).unwrap();
        let launcher = Self { dir };
        launcher.write_command(
            "any-console-server",
            &format!("exec '{}' \"$@\"", env!("CARGO_BIN_EXE_any-console-server")),
        );
        launcher.write_command("bin/tmux", "echo 'tmux 3.4'");
        launcher.write_command("bin/systemctl", "exit 0");
        launcher.write_command("bin/launchctl", "exit 0");
        // 本物だと、この機械で動いている any-console に届く。
        launcher.write_command("bin/curl", "exit 7");
        launcher
    }

    /// 配置先。`HOME` もここを指す。
    pub fn root(&self) -> &Path {
        self.dir.path()
    }

    pub fn write_command(&self, path: &str, body: &str) {
        let path = self.root().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }

    /// 成功することを確かめて、標準出力を返す。
    pub fn run(&self, args: &[&str], stdin: &str) -> String {
        let out = self.output(args, stdin);
        assert!(out.status.success(), "{out:?}");
        String::from_utf8(out.stdout).unwrap()
    }

    pub fn output(&self, args: &[&str], stdin: &str) -> Output {
        let root = self.root();
        let mut command = Command::new("bash");
        command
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
            .env_remove("SSH_CONNECTION")
            .env("DISPLAY", ":0");
        output_with_timeout(&mut command, stdin)
    }

    /// 代役が残した記録の各行。記録が無ければ空。
    pub fn recorded(&self, name: &str) -> Vec<String> {
        std::fs::read_to_string(self.root().join(name))
            .unwrap_or_default()
            .lines()
            .map(str::to_string)
            .collect()
    }
}

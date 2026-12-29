//! `any-console-server` の軽量CLIサブコマンド（config/workspaces/jobs/auth）の
//! 統合テスト。実バイナリをサブプロセスとして呼び、`ANY_CONSOLE_PROJECT_ROOT`で
//! 隔離した一時ディレクトリに対して動作することを確認する（各テストが同一
//! プロセス内で環境変数を書き換えると他のテストと競合するため、
//! `./any-console`スクリプトが実際に行うのと同じ「呼ぶたびに新規プロセス」
//! の形でテストする）。

use std::path::Path;
use std::process::Command;

fn bin() -> &'static str {
    env!("CARGO_BIN_EXE_any-console-server")
}

fn run(root: &Path, args: &[&str]) -> std::process::Output {
    Command::new(bin())
        .args(args)
        .env("ANY_CONSOLE_PROJECT_ROOT", root)
        .env_remove("ANY_CONSOLE_DATA_DIR")
        // `workspaces discover` は $HOME を直接読んで ~/work 等を走査する
        // （`cli.rs` の `discover_git_repos`）。HOME を隔離しないと開発機の
        // 実ホームディレクトリ（多数のリポジトリを含みうる）を毎回スキャン
        // してしまい、テストが実環境依存で極端に遅く・不安定になる。root は
        // 呼び出しごとに空の一時ディレクトリのため、HOMEとして流用しても
        // 走査対象のルート名（work/src/ghq等）は存在せず、即座に完了する。
        .env("HOME", root)
        .output()
        .expect("binary should run")
}

fn stdout(out: &std::process::Output) -> String {
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

#[test]
fn config_get_port_and_host_default_when_unconfigured() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(dir.path(), &["config", "get-port"]);
    assert!(out.status.success());
    assert_eq!(stdout(&out), "8888");

    let out = run(dir.path(), &["config", "get-host"]);
    assert!(out.status.success());
    assert_eq!(stdout(&out), "0.0.0.0");
}

#[test]
fn config_set_bind_persists_and_is_read_back() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(dir.path(), &["config", "set-bind", "127.0.0.1", "9999"]);
    assert!(out.status.success(), "{:?}", out);

    assert_eq!(stdout(&run(dir.path(), &["config", "get-port"])), "9999");
    assert_eq!(
        stdout(&run(dir.path(), &["config", "get-host"])),
        "127.0.0.1"
    );
}

#[test]
fn config_set_bind_rejects_invalid_port() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(
        dir.path(),
        &["config", "set-bind", "127.0.0.1", "not-a-port"],
    );
    assert!(!out.status.success());
}

#[test]
fn config_set_ssl_and_get_roundtrip() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(
        dir.path(),
        &["config", "set-ssl", "/tmp/cert.pem", "/tmp/key.pem"],
    );
    assert!(out.status.success());
    assert_eq!(
        stdout(&run(dir.path(), &["config", "get", "ssl_certfile"])),
        "/tmp/cert.pem"
    );
    assert_eq!(
        stdout(&run(dir.path(), &["config", "get", "ssl_keyfile"])),
        "/tmp/key.pem"
    );
    // 未設定キーは空文字を返す。
    assert_eq!(stdout(&run(dir.path(), &["config", "get", "nope"])), "");
}

#[test]
fn workspaces_register_dedups_by_resolved_path_and_name_collision() {
    let dir = tempfile::tempdir().unwrap();
    let ws_a = dir.path().join("myproject");
    std::fs::create_dir_all(&ws_a).unwrap();
    let ws_b = dir.path().join("other").join("myproject");
    std::fs::create_dir_all(&ws_b).unwrap();

    let out = run(
        dir.path(),
        &["workspaces", "register", ws_a.to_str().unwrap()],
    );
    assert!(out.status.success());
    assert_eq!(stdout(&out), "Registered: myproject");

    // 同じパスをもう一度 → 何も登録しない。
    let out = run(
        dir.path(),
        &["workspaces", "register", ws_a.to_str().unwrap()],
    );
    assert_eq!(stdout(&out), "No new workspaces registered");

    // 別パスだが同名（basename衝突）→ サフィックス付きで登録。
    let out = run(
        dir.path(),
        &["workspaces", "register", ws_b.to_str().unwrap()],
    );
    assert_eq!(stdout(&out), "Registered: myproject-2");

    // 存在しないディレクトリは無視される。
    let missing = dir.path().join("does-not-exist");
    let out = run(
        dir.path(),
        &["workspaces", "register", missing.to_str().unwrap()],
    );
    assert_eq!(stdout(&out), "No new workspaces registered");
}

#[test]
fn workspaces_discover_runs_without_error() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(dir.path(), &["workspaces", "discover"]);
    assert!(out.status.success());
}

#[test]
fn jobs_register_ai_agents_dedups_by_command_and_skips_unknown_tools() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(
        dir.path(),
        &["jobs", "register-ai-agents", "claude", "not-a-real-tool"],
    );
    assert!(out.status.success());
    assert_eq!(stdout(&out), "Registered: Claude Code");

    // 同じcommandをもう一度 → 二重登録しない。
    let out = run(dir.path(), &["jobs", "register-ai-agents", "claude"]);
    assert_eq!(stdout(&out), "No new AI agent jobs registered");
}

#[test]
fn jobs_set_default_marks_only_the_matching_common_job() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(
        dir.path(),
        &["jobs", "register-ai-agents", "claude", "codex"],
    );
    assert!(out.status.success());

    let out = run(dir.path(), &["jobs", "set-default", "claude"]);
    assert_eq!(stdout(&out), "Default job: Claude Code");
    let out = run(dir.path(), &["jobs", "set-default", "codex"]);
    assert_eq!(stdout(&out), "Default job: Codex");

    let config: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(dir.path().join("config.json")).unwrap())
            .unwrap();
    let jobs = config["__global__"]["jobs"].as_object().unwrap();
    let defaults: Vec<&str> = jobs
        .values()
        .filter(|j| j["default"] == true)
        .map(|j| j["command"].as_str().unwrap())
        .collect();
    assert_eq!(defaults, vec!["codex"]);

    let out = run(dir.path(), &["jobs", "set-default", "gemini"]);
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("no common job"));
}

#[test]
fn auth_ensure_token_prints_once_then_stays_silent() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(dir.path(), &["auth", "ensure-token"]);
    assert!(out.status.success());
    let token = stdout(&out);
    assert!(!token.is_empty());

    let auth_file = dir.path().join("data").join("auth.json");
    assert!(auth_file.is_file());
    let saved: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&auth_file).unwrap()).unwrap();
    assert_eq!(saved["token"], token);

    // 2回目は既にファイルがあるので何も出力しない。
    let out = run(dir.path(), &["auth", "ensure-token"]);
    assert!(out.status.success());
    assert_eq!(stdout(&out), "");
}

#[test]
fn auth_ensure_token_fails_without_showing_a_token_when_it_cannot_be_saved() {
    let dir = tempfile::tempdir().unwrap();
    // データ用ディレクトリの場所にファイルを置き、保存だけを失敗させる（root でも失敗する）。
    std::fs::write(dir.path().join("data"), "").unwrap();
    let out = run(dir.path(), &["auth", "ensure-token"]);
    assert!(!out.status.success());
    assert_eq!(stdout(&out), "");
    assert!(String::from_utf8_lossy(&out.stderr).contains("could not save the auth token"));
}

#[test]
fn broken_auth_file_stops_the_server_and_the_auth_commands() {
    let dir = tempfile::tempdir().unwrap();
    let auth_file = dir.path().join("data").join("auth.json");
    std::fs::create_dir(auth_file.parent().unwrap()).unwrap();
    let broken = r#"{"token": "secret-tok"#;
    std::fs::write(&auth_file, broken).unwrap();

    // 引数なし = サーバの起動。壊れていれば待ち受ける前に終わる。
    for args in [
        &[][..],
        &["auth", "ensure-token"],
        &["auth", "setup-link"],
        &["auth", "phone-link"],
        &["auth", "check"],
    ] {
        let out = run(dir.path(), args);
        assert!(!out.status.success(), "{args:?}");
        let output = stdout(&out) + &String::from_utf8_lossy(&out.stderr);
        assert!(output.contains("auth.json is broken"), "{args:?}: {output}");
        assert!(!output.contains("secret-tok"), "{args:?}: {output}");
        assert_eq!(std::fs::read_to_string(&auth_file).unwrap(), broken);
    }
}

#[test]
fn auth_check_is_silent_unless_the_file_is_broken() {
    let dir = tempfile::tempdir().unwrap();
    let auth_file = dir.path().join("data").join("auth.json");
    std::fs::create_dir(auth_file.parent().unwrap()).unwrap();
    for contents in [None, Some(r#"{"token": "abc"}"#), Some(r#"{"token": ""}"#)] {
        if let Some(contents) = contents {
            std::fs::write(&auth_file, contents).unwrap();
        }
        let out = run(dir.path(), &["auth", "check"]);
        assert!(out.status.success(), "{contents:?}");
        assert_eq!(stdout(&out), "");
        assert_eq!(auth_file.exists(), contents.is_some());
    }
}

#[test]
fn tailscale_serve_url_picks_the_front_end_that_proxies_to_the_port() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let fake = dir.path().join("tailscale");
    std::fs::write(
        &fake,
        r#"#!/bin/sh
[ "$*" = "serve status --json" ] || exit 1
echo '{"TCP":{"443":{"HTTPS":true},"8443":{"HTTPS":true}},"Web":{"h.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}},"h.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8888"}}}}}'
"#,
    )
    .unwrap();
    std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
    let serve_url = |args: &[&str]| {
        Command::new(bin())
            .args(["tailscale", "serve-url"])
            .args(args)
            .env("ANY_CONSOLE_PROJECT_ROOT", dir.path())
            .env("PATH", dir.path())
            .output()
            .expect("binary should run")
    };

    assert_eq!(stdout(&serve_url(&["8888"])), "https://h.ts.net:8443");
    assert_eq!(stdout(&serve_url(&["9999"])), "");
    assert!(!serve_url(&[]).status.success());
}

#[test]
fn tailscale_free_front_port_fails_when_the_current_entries_are_unknown() {
    use std::os::unix::fs::PermissionsExt;

    let dir = tempfile::tempdir().unwrap();
    let fake = dir.path().join("tailscale");
    let free_front_port = |config: &str| {
        std::fs::write(&fake, format!("#!/bin/sh\necho '{config}'\n")).unwrap();
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let out = Command::new(bin())
            .args(["tailscale", "free-front-port"])
            .env("ANY_CONSOLE_PROJECT_ROOT", dir.path())
            .env("PATH", dir.path())
            .output()
            .expect("binary should run");
        (out.status.success(), stdout(&out))
    };

    assert_eq!(free_front_port("null"), (true, "443".to_string()));
    let other_app = r#"{"TCP":{"443":{"HTTPS":true}}}"#;
    assert_eq!(free_front_port(other_app), (true, "8443".to_string()));
    let all_used = r#"{"TCP":{"443":{"HTTPS":true},"8443":{"HTTPS":true}}}"#;
    assert_eq!(free_front_port(all_used), (true, String::new()));
    assert_eq!(free_front_port("not json"), (false, String::new()));
}

#[test]
fn unknown_subcommands_exit_nonzero_with_message() {
    let dir = tempfile::tempdir().unwrap();
    let out = run(dir.path(), &["config", "bogus"]);
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("Error:"));
}

//
// `~/.claude/settings.json` を書き換えるため、`HOME` もプロジェクトルートと
// 同様に一時ディレクトリへ隔離する（実ユーザーの設定に触れない）。

fn run_hooks(project_root: &Path, home: &Path, args: &[&str]) -> std::process::Output {
    Command::new(bin())
        .args(args)
        .env("ANY_CONSOLE_PROJECT_ROOT", project_root)
        .env("HOME", home)
        .env_remove("ANY_CONSOLE_DATA_DIR")
        .output()
        .expect("binary should run")
}

/// `hooks install-claude` はプロジェクトルート配下の `scripts/claude-code-hook.sh`
/// の実在を要求する（内容は問わない）。
fn write_dummy_hook_script(project_root: &Path) {
    let scripts_dir = project_root.join("scripts");
    std::fs::create_dir_all(&scripts_dir).unwrap();
    std::fs::write(
        scripts_dir.join("claude-code-hook.sh"),
        "#!/bin/sh\nexit 0\n",
    )
    .unwrap();
}

#[test]
fn hooks_install_claude_creates_settings_and_is_idempotent() {
    let project_root = tempfile::tempdir().unwrap();
    let home = tempfile::tempdir().unwrap();
    write_dummy_hook_script(project_root.path());

    let out = run_hooks(
        project_root.path(),
        home.path(),
        &["hooks", "install-claude"],
    );
    assert!(out.status.success());
    assert!(stdout(&out).starts_with("Installed hooks for: PreToolUse"));

    let settings_path = home.path().join(".claude").join("settings.json");
    let settings: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
    for event in [
        "PreToolUse",
        "PostToolUse",
        "UserPromptSubmit",
        "PreCompact",
        "Notification",
        "Stop",
        "SessionEnd",
    ] {
        let command = settings["hooks"][event][0]["hooks"][0]["command"]
            .as_str()
            .unwrap();
        assert!(command.ends_with(&format!("claude-code-hook.sh {event}")));
    }

    // 2回目は同じイベントを重複登録しない。
    let out = run_hooks(
        project_root.path(),
        home.path(),
        &["hooks", "install-claude"],
    );
    assert!(out.status.success());
    assert!(stdout(&out).starts_with("Already installed for all events:"));
    let settings_after: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
    assert_eq!(settings_after["hooks"]["Stop"].as_array().unwrap().len(), 1);
}

/// 空白を含むインストールパスでは hook コマンドのスクリプトパスが引用符で
/// 括られること（未クオートだとシェルの単語分割で実行が全て失敗する）。
#[test]
fn hooks_install_claude_quotes_script_path_with_spaces() {
    let base = tempfile::tempdir().unwrap();
    let project_root = base.path().join("any console");
    std::fs::create_dir_all(&project_root).unwrap();
    let home = tempfile::tempdir().unwrap();
    write_dummy_hook_script(&project_root);

    let out = run_hooks(&project_root, home.path(), &["hooks", "install-claude"]);
    assert!(out.status.success());

    let settings_path = home.path().join(".claude").join("settings.json");
    let settings: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&settings_path).unwrap()).unwrap();
    let command = settings["hooks"]["Stop"][0]["hooks"][0]["command"]
        .as_str()
        .unwrap();
    assert!(
        command.starts_with('\'') && command.ends_with("claude-code-hook.sh' Stop"),
        "path with spaces must be single-quoted: {command}"
    );
}

/// 旧版が登録した引用なしコマンドが残っている場合は引用済みコマンドへ
/// 置き換え、二重登録にしない（無関係の既存フックは保持する）。
#[test]
fn hooks_install_claude_replaces_legacy_unquoted_command() {
    let base = tempfile::tempdir().unwrap();
    let project_root = base.path().join("any console");
    std::fs::create_dir_all(&project_root).unwrap();
    let home = tempfile::tempdir().unwrap();
    write_dummy_hook_script(&project_root);

    let legacy = format!(
        "{} Stop",
        project_root
            .join("scripts")
            .join("claude-code-hook.sh")
            .display()
    );
    let claude_dir = home.path().join(".claude");
    std::fs::create_dir_all(&claude_dir).unwrap();
    std::fs::write(
        claude_dir.join("settings.json"),
        serde_json::json!({
            "hooks": {
                "Stop": [
                    {"hooks": [{"type": "command", "command": legacy}]},
                    {"hooks": [{"type": "command", "command": "echo my-own-hook"}]}
                ]
            }
        })
        .to_string(),
    )
    .unwrap();

    let out = run_hooks(&project_root, home.path(), &["hooks", "install-claude"]);
    assert!(out.status.success());
    assert!(stdout(&out).contains("Replaced legacy unquoted command for: Stop"));

    let settings: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(claude_dir.join("settings.json")).unwrap())
            .unwrap();
    let commands: Vec<&str> = settings["hooks"]["Stop"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|g| g["hooks"].as_array().unwrap())
        .map(|h| h["command"].as_str().unwrap())
        .collect();
    assert!(
        !commands.contains(&legacy.as_str()),
        "legacy unquoted command must be removed: {commands:?}"
    );
    assert!(
        commands.contains(&"echo my-own-hook"),
        "unrelated hooks must be kept: {commands:?}"
    );
    assert_eq!(
        commands
            .iter()
            .filter(|c| c.ends_with("claude-code-hook.sh' Stop"))
            .count(),
        1,
        "exactly one quoted command must remain: {commands:?}"
    );
}

#[test]
fn hooks_install_claude_merges_without_clobbering_existing_settings() {
    let project_root = tempfile::tempdir().unwrap();
    let home = tempfile::tempdir().unwrap();
    write_dummy_hook_script(project_root.path());

    let claude_dir = home.path().join(".claude");
    std::fs::create_dir_all(&claude_dir).unwrap();
    std::fs::write(
        claude_dir.join("settings.json"),
        r#"{
  "otherSetting": true,
  "hooks": { "Stop": [{"hooks": [{"type": "command", "command": "/some/other/existing-hook.sh Stop"}]}] }
}"#,
    )
    .unwrap();

    let out = run_hooks(
        project_root.path(),
        home.path(),
        &["hooks", "install-claude"],
    );
    assert!(out.status.success());

    let settings: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(claude_dir.join("settings.json")).unwrap())
            .unwrap();
    assert_eq!(settings["otherSetting"], true);
    let stop_entries = settings["hooks"]["Stop"].as_array().unwrap();
    assert_eq!(
        stop_entries.len(),
        2,
        "既存のStopフックを残したまま追加されること"
    );
    assert!(claude_dir.join("settings.json.bak").is_file());
}

#[test]
fn hooks_install_claude_errors_when_script_missing() {
    let project_root = tempfile::tempdir().unwrap();
    let home = tempfile::tempdir().unwrap();
    // write_dummy_hook_script を呼ばない = scripts/claude-code-hook.sh が無い状態。

    let out = run_hooks(
        project_root.path(),
        home.path(),
        &["hooks", "install-claude"],
    );
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("hook script not found"));
}

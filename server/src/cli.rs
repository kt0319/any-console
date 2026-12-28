//! any-console-server の軽量CLIサブコマンド群。
//!
//! config.json 操作・ワークスペース自動検出・AIエージェントjob登録・tailscaleホスト名取得・
//! 認証トークン生成を、バイナリ自身のサブコマンドとして提供する（python3 を前提にしない）。
//! `run_subcommand` はサブコマンドとして認識できた時だけ `Some(exit_code)` を返し、
//! 未認識（0個含む）は `None` を返して main.rs が通常のサーバ起動へ進む。

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

use crate::config::ConfigStore;
use crate::paths::{
    collapse_user_path, expand_user_path, project_root_from_env, safe_resolve_str, Paths,
};

pub async fn run_subcommand(args: &[String]) -> Option<i32> {
    match args.first().map(String::as_str) {
        Some("--version") | Some("-V") => {
            print_version();
            Some(0)
        }
        Some("config") => Some(cmd_config(&args[1..])),
        Some("workspaces") => Some(cmd_workspaces(&args[1..])),
        Some("jobs") => Some(cmd_jobs(&args[1..])),
        Some("hooks") => Some(cmd_hooks(&args[1..])),
        Some("tailscale") => Some(cmd_tailscale(&args[1..]).await),
        Some("auth") => Some(cmd_auth(&args[1..])),
        Some("paths") => Some(cmd_paths(&args[1..])),
        _ => None,
    }
}

fn print_version() {
    println!(
        "any-console-server {} ({})",
        env!("CARGO_PKG_VERSION"),
        env!("ANY_CONSOLE_GIT_SHA")
    );
}

fn usage_error(msg: &str) -> i32 {
    eprintln!("Error: {msg}");
    1
}

fn store_for_cwd() -> ConfigStore {
    let paths = Paths::from_env(project_root_from_env());
    ConfigStore::new(paths.config_file)
}

fn data_dir_for_cwd() -> PathBuf {
    Paths::from_env(project_root_from_env()).data_dir
}

fn cmd_config(args: &[String]) -> i32 {
    let store = store_for_cwd();
    match args.first().map(String::as_str) {
        Some("get-port") => {
            println!("{}", store.resolve_bind().1);
            0
        }
        Some("get-host") => {
            println!("{}", store.resolve_bind().0);
            0
        }
        Some("get") => {
            let Some(key) = args.get(1) else {
                return usage_error("config get requires <key>");
            };
            match store.load_global_section(key) {
                Some(Value::String(s)) => println!("{s}"),
                Some(v) => println!("{v}"),
                None => println!(),
            }
            0
        }
        Some("set-bind") => {
            let (Some(host), Some(port_str)) = (args.get(1), args.get(2)) else {
                return usage_error("config set-bind requires <host> <port>");
            };
            let Ok(port) = port_str.parse::<u16>() else {
                return usage_error(&format!("invalid port: {port_str}"));
            };
            let host = host.clone();
            match store.with_exclusive(|cfg| {
                ConfigStore::merge_global_section(cfg, "host", Value::String(host.clone()));
                ConfigStore::merge_global_section(cfg, "port", Value::Number(port.into()));
                Ok(())
            }) {
                Ok(()) => 0,
                Err(e) => usage_error(&e.detail),
            }
        }
        Some("set-ssl") => {
            let (Some(cert), Some(key)) = (args.get(1), args.get(2)) else {
                return usage_error("config set-ssl requires <certfile> <keyfile>");
            };
            let (cert, key) = (cert.clone(), key.clone());
            match store.with_exclusive(|cfg| {
                ConfigStore::merge_global_section(cfg, "ssl_certfile", Value::String(cert.clone()));
                ConfigStore::merge_global_section(cfg, "ssl_keyfile", Value::String(key.clone()));
                Ok(())
            }) {
                Ok(()) => 0,
                Err(e) => usage_error(&e.detail),
            }
        }
        _ => usage_error("unknown config subcommand"),
    }
}

fn cmd_workspaces(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("discover") => {
            discover_git_repos();
            0
        }
        Some("register") => cmd_workspaces_register(&args[1..]),
        _ => usage_error("unknown workspaces subcommand"),
    }
}

const DISCOVER_ROOT_NAMES: &[&str] = &[
    "ghq",
    "src",
    "code",
    "repos",
    "projects",
    "dev",
    "Developer",
    "git",
    "work",
];
const DISCOVER_SKIP_DIRS: &[&str] = &[
    "node_modules",
    "__pycache__",
    "venv",
    ".venv",
    "dist",
    "build",
    "vendor",
    "target",
    ".cache",
    "Library",
    "go",
];
const DISCOVER_LIMIT: usize = 40;

/// よくある開発ディレクトリを走査してgitリポジトリのパス一覧を1行1件で出す
fn discover_git_repos() {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return;
    };
    let mut roots: Vec<(PathBuf, usize)> = Vec::new();
    for name in DISCOVER_ROOT_NAMES {
        let d = home.join(name);
        if d.is_dir() {
            roots.push((d, 4));
        }
    }
    let go_src = home.join("go").join("src");
    if go_src.is_dir() {
        roots.push((go_src, 4));
    }
    roots.push((home, 2));

    let mut found: HashSet<String> = HashSet::new();
    for (root, max_depth) in roots {
        if found.len() >= DISCOVER_LIMIT {
            break;
        }
        let root = root.canonicalize().unwrap_or(root);
        walk_git_repos(&root, 0, max_depth, &mut found);
    }
    let mut list: Vec<String> = found.into_iter().collect();
    list.sort_by_key(|s| s.to_lowercase());
    for p in list {
        println!("{p}");
    }
}

fn walk_git_repos(dir: &Path, depth: usize, max_depth: usize, found: &mut HashSet<String>) {
    if found.len() >= DISCOVER_LIMIT {
        return;
    }
    if dir.join(".git").exists() {
        let resolved = dir
            .canonicalize()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| dir.to_string_lossy().into_owned());
        found.insert(resolved);
        return;
    }
    if depth >= max_depth {
        return;
    }
    let Ok(read_dir) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in read_dir.flatten() {
        if found.len() >= DISCOVER_LIMIT {
            return;
        }
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') || DISCOVER_SKIP_DIRS.contains(&name.as_ref()) {
            continue;
        }
        walk_git_repos(&path, depth + 1, max_depth, found);
    }
}

/// 渡されたパス群をワークスペースとして登録する（パス重複・名前衝突を解決）。
fn cmd_workspaces_register(raw_paths: &[String]) -> i32 {
    let store = store_for_cwd();
    let mut existing = crate::git_utils::registered_paths_by_resolved(&store);
    let mut existing_names: HashSet<String> = existing.values().cloned().collect();
    let mut entries = store.list_workspace_entries();

    let mut added = Vec::new();
    for raw in raw_paths {
        let expanded = expand_user_path(raw);
        if !expanded.is_dir() {
            continue;
        }
        let resolved = safe_resolve_str(&expanded);
        if existing.contains_key(&resolved) {
            continue;
        }
        let base = Path::new(&resolved)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "workspace".to_string());
        let mut name = base.clone();
        let mut i = 2;
        while existing_names.contains(&name) {
            name = format!("{base}-{i}");
            i += 1;
        }
        let id = unique_entity_id(&entries);
        let mut entry = Map::new();
        entry.insert("name".to_string(), Value::String(name.clone()));
        entry.insert(
            "path".to_string(),
            Value::String(collapse_user_path(&PathBuf::from(&resolved))),
        );
        if let Err(e) = store.save_workspace_config(&id, entry.clone()) {
            return usage_error(&e);
        }
        entries.insert(id, Value::Object(entry));
        existing.insert(resolved, name.clone());
        existing_names.insert(name.clone());
        added.push(name);
    }

    if added.is_empty() {
        println!("No new workspaces registered");
    } else {
        for name in &added {
            println!("Registered: {name}");
        }
    }
    0
}

fn unique_entity_id(entries: &Map<String, Value>) -> String {
    let mut id = crate::config::generate_entity_id();
    while entries.contains_key(&id) {
        id = crate::config::generate_entity_id();
    }
    id
}

fn cmd_jobs(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("register-ai-agents") => cmd_jobs_register_ai_agents(&args[1..]),
        Some("set-default") => cmd_jobs_set_default(&args[1..]),
        _ => usage_error("unknown jobs subcommand"),
    }
}

/// 登録済みの共通ジョブのうち command が一致するものを、唯一のデフォルトジョブにする
/// （Open Session でワークスペースをタップした時に起動される）。
fn cmd_jobs_set_default(args: &[String]) -> i32 {
    let [command] = args else {
        return usage_error("usage: jobs set-default <command>");
    };
    let store = store_for_cwd();
    let mut jobs: Map<String, Value> = match store.load_global_section("jobs") {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    let Some(key) = jobs
        .iter()
        .find(|(_, v)| v.get("command").and_then(Value::as_str) == Some(command.as_str()))
        .map(|(k, _)| k.clone())
    else {
        return usage_error(&format!("no common job with command '{command}'"));
    };
    for entry in jobs.values_mut() {
        if let Some(obj) = entry.as_object_mut() {
            obj.remove("default");
        }
    }
    if let Some(obj) = jobs.get_mut(&key).and_then(Value::as_object_mut) {
        obj.insert("default".to_string(), Value::Bool(true));
    }
    let label = jobs[&key]
        .get("label")
        .and_then(Value::as_str)
        .unwrap_or(command)
        .to_string();
    if let Err(e) = store.save_global_section("jobs", Value::Object(jobs)) {
        return usage_error(&e);
    }
    println!("Default job: {label}");
    0
}

struct ToolMeta {
    label: &'static str,
    icon: &'static str,
    icon_color: &'static str,
    /// エージェントの承認待ちプロンプトに現れる文字列。合致した後、猶予期間
    /// アクティビティが無ければpush通知する。確度の高いものだけ入れてある
    /// （不正確な文字列は「設定した気になって実は一生鳴らない」方が空欄より
    /// 害があるため）。claude/codex以外は実際のプロンプト文言が分かり次第補う想定。
    notify_phrase: &'static str,
}

fn tool_meta(tool: &str) -> Option<ToolMeta> {
    Some(match tool {
        "claude" => ToolMeta {
            label: "Claude Code",
            icon: "mdi-robot-outline",
            icon_color: "#d97757",
            notify_phrase: "1. Yes",
        },
        "codex" => ToolMeta {
            label: "Codex",
            icon: "mdi-robot-outline",
            icon_color: "#10a37f",
            notify_phrase: "1. Yes",
        },
        "gemini" => ToolMeta {
            label: "Gemini CLI",
            icon: "mdi-robot-outline",
            icon_color: "#4285f4",
            notify_phrase: "",
        },
        "copilot" => ToolMeta {
            label: "GitHub Copilot",
            icon: "mdi-robot-outline",
            icon_color: "#8957e5",
            notify_phrase: "1. Yes",
        },
        "opencode" => ToolMeta {
            label: "opencode",
            icon: "mdi-robot-outline",
            icon_color: "#fab283",
            notify_phrase: "",
        },
        _ => return None,
    })
}

/// 検知済みのAIエージェントCLIをcommon jobとして登録する。既に同じcommandのjobが登録済みなら二重登録しない。
fn cmd_jobs_register_ai_agents(tools: &[String]) -> i32 {
    let store = store_for_cwd();
    let mut jobs: Map<String, Value> = match store.load_global_section("jobs") {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    let mut existing_commands: HashSet<String> = jobs
        .values()
        .filter_map(|v| v.get("command").and_then(Value::as_str))
        .map(str::to_string)
        .collect();

    let mut added = Vec::new();
    for tool in tools {
        let Some(meta) = tool_meta(tool) else {
            continue;
        };
        if existing_commands.contains(tool) {
            continue;
        }
        let key = crate::jobs_common::generate_job_key(&jobs);
        let mut entry = Map::new();
        entry.insert("command".to_string(), Value::String(tool.clone()));
        entry.insert("label".to_string(), Value::String(meta.label.to_string()));
        entry.insert("icon".to_string(), Value::String(meta.icon.to_string()));
        entry.insert(
            "icon_color".to_string(),
            Value::String(meta.icon_color.to_string()),
        );
        entry.insert("confirm".to_string(), Value::Bool(false));
        entry.insert("detached".to_string(), Value::Bool(true));
        if !meta.notify_phrase.is_empty() {
            entry.insert(
                "notify_phrase".to_string(),
                Value::String(meta.notify_phrase.to_string()),
            );
        }
        jobs.insert(key, Value::Object(entry));
        existing_commands.insert(tool.clone());
        added.push(meta.label.to_string());
    }

    if !added.is_empty() {
        if let Err(e) = store.save_global_section("jobs", Value::Object(jobs)) {
            return usage_error(&e);
        }
    }
    if added.is_empty() {
        println!("No new AI agent jobs registered");
    } else {
        for label in &added {
            println!("Registered: {label}");
        }
    }
    0
}

const CLAUDE_HOOK_EVENTS: &[&str] = &[
    "PreToolUse",
    "PostToolUse",
    "UserPromptSubmit",
    "PreCompact",
    "Notification",
    "Stop",
    "SessionEnd",
];

fn cmd_hooks(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("install-claude") => cmd_hooks_install_claude(),
        _ => usage_error("unknown hooks subcommand"),
    }
}

fn claude_settings_path() -> Option<PathBuf> {
    let home = std::env::var_os("HOME")?;
    Some(PathBuf::from(home).join(".claude").join("settings.json"))
}

/// シェルの単語分割・展開で壊れる文字を含む文字列だけを単一引用符で括る。
/// 素のパスはそのまま返し、既存インストールで登録済みの引用なしコマンド行と
/// 文字列一致し続けるようにする（重複追加ガードが引き続き効く）。
fn shell_quote_if_needed(s: &str) -> String {
    let is_safe = !s.is_empty()
        && s.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '-' | '_' | '+' | ':' | ',' | '@')
        });
    if is_safe {
        s.to_string()
    } else {
        format!("'{}'", s.replace('\'', r"'\''"))
    }
}

/// `~/.claude/settings.json` へ `scripts/claude-code-hook.sh` の hooks 登録を
/// マージする（`./any-console hooks-setup` から呼ばれる）。既存の hooks
/// 設定（他のフック含む）は壊さず、同じコマンドが既に登録済みのイベントは
/// 重複追加しない（再実行しても安全 — `jobs register-ai-agents` と同方針）。
fn cmd_hooks_install_claude() -> i32 {
    let Some(settings_path) = claude_settings_path() else {
        return usage_error("HOME environment variable not set");
    };
    let hook_script = project_root_from_env()
        .join("scripts")
        .join("claude-code-hook.sh");
    if !hook_script.is_file() {
        return usage_error(&format!("hook script not found: {}", hook_script.display()));
    }
    // hooks の command はシェルとして実行されるため、空白等を含むパスは
    // 引用符で括らないと `hooks-setup` は成功するのに実行が全て失敗する
    let hook_script_raw = hook_script.to_string_lossy().to_string();
    let hook_script_str = shell_quote_if_needed(&hook_script_raw);

    let mut settings: Map<String, Value> = if settings_path.is_file() {
        let text = match std::fs::read_to_string(&settings_path) {
            Ok(t) => t,
            Err(e) => return usage_error(&e.to_string()),
        };
        match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(m)) => m,
            _ => {
                return usage_error(&format!(
                    "{} is not valid JSON — fix or remove it first",
                    settings_path.display()
                ))
            }
        }
    } else {
        Map::new()
    };

    let hooks_value = settings
        .entry("hooks".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    let Value::Object(hooks_map) = hooks_value else {
        return usage_error("'hooks' key in settings.json is not an object");
    };

    let mut added = Vec::new();
    let mut already = Vec::new();
    let mut migrated = Vec::new();
    for event in CLAUDE_HOOK_EVENTS {
        let command = format!("{hook_script_str} {event}");
        let entries_value = hooks_map
            .entry((*event).to_string())
            .or_insert_with(|| Value::Array(Vec::new()));
        let Value::Array(entries) = entries_value else {
            continue;
        };
        // 引用符が必要なパスでは、過去に登録された引用なしの壊れたコマンドが
        // 残っていることがある。放置すると引用済みの行と二重登録になり、
        // 壊れた側も毎回実行され続けるため、先に取り除いて置き換える
        let mut removed_legacy = false;
        if hook_script_str != hook_script_raw {
            let legacy_command = format!("{hook_script_raw} {event}");
            for group in entries.iter_mut() {
                if let Some(Value::Array(hs)) = group.get_mut("hooks") {
                    let before = hs.len();
                    hs.retain(|h| {
                        h.get("command").and_then(Value::as_str) != Some(legacy_command.as_str())
                    });
                    removed_legacy = removed_legacy || hs.len() != before;
                }
            }
            entries.retain(|group| {
                group
                    .get("hooks")
                    .and_then(Value::as_array)
                    .is_none_or(|hs| !hs.is_empty())
            });
        }
        let already_present = entries.iter().any(|group| {
            group
                .get("hooks")
                .and_then(Value::as_array)
                .is_some_and(|hs| {
                    hs.iter()
                        .any(|h| h.get("command").and_then(Value::as_str) == Some(command.as_str()))
                })
        });
        if already_present {
            if removed_legacy {
                migrated.push(*event);
            } else {
                already.push(*event);
            }
            continue;
        }
        entries.push(json!({"hooks": [{"type": "command", "command": command}]}));
        if removed_legacy {
            migrated.push(*event);
        } else {
            added.push(*event);
        }
    }

    if added.is_empty() && migrated.is_empty() {
        println!("Already installed for all events: {}", already.join(", "));
        return 0;
    }

    if let Some(parent) = settings_path.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            return usage_error(&e.to_string());
        }
    }
    let bak = settings_path.with_extension("json.bak");
    if settings_path.exists() {
        if let Err(e) = std::fs::copy(&settings_path, &bak) {
            return usage_error(&e.to_string());
        }
    }
    let text = match serde_json::to_string_pretty(&Value::Object(settings)) {
        Ok(t) => t,
        Err(e) => return usage_error(&e.to_string()),
    };
    if let Err(e) =
        crate::json_store::write_file_atomic(&settings_path, format!("{text}\n").as_bytes())
    {
        return usage_error(&e.to_string());
    }

    if !added.is_empty() {
        println!("Installed hooks for: {}", added.join(", "));
    }
    if !migrated.is_empty() {
        println!(
            "Replaced legacy unquoted command for: {}",
            migrated.join(", ")
        );
    }
    if !already.is_empty() {
        println!("Already installed: {}", already.join(", "));
    }
    println!("Settings file: {}", settings_path.display());
    0
}

async fn cmd_tailscale(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("hostname") => {
            println!("{}", tailscale_hostname().await);
            0
        }
        Some("serve-url") => {
            let Some(port) = args.get(1).and_then(|p| p.parse::<u16>().ok()) else {
                return usage_error("usage: tailscale serve-url <port>");
            };
            let status =
                crate::subprocess::run_tailscale_json(&["serve", "status", "--json"]).await;
            println!(
                "{}",
                status
                    .and_then(|s| pick_serve_url(&s, port))
                    .unwrap_or_default()
            );
            0
        }
        _ => usage_error("unknown tailscale subcommand"),
    }
}

async fn tailscale_hostname() -> String {
    let Some(data) = crate::subprocess::run_tailscale_json(&["status", "--json"]).await else {
        return String::new();
    };
    data.get("Self")
        .and_then(|s| s.get("DNSName"))
        .and_then(Value::as_str)
        .map(|s| s.trim_end_matches('.').to_string())
        .unwrap_or_default()
}

/// `127.0.0.1:<port>` をルートで公開している HTTPS の URL を返す（443 を優先）。
/// 443 が別のアプリを指すことがあるため、公開先が一致する入口だけを選ぶ。
fn pick_serve_url(status: &Value, port: u16) -> Option<String> {
    let target = format!("http://127.0.0.1:{port}");
    let mut entries: Vec<(&str, u16)> = status
        .get("Web")?
        .as_object()?
        .iter()
        .filter(|(_, web)| {
            web["Handlers"]["/"]["Proxy"]
                .as_str()
                .is_some_and(|proxy| proxy.trim_end_matches('/') == target)
        })
        .filter_map(|(key, _)| {
            let (host, front_port) = key.rsplit_once(':')?;
            Some((host, front_port.parse::<u16>().ok()?))
        })
        .filter(|(_, front_port)| status["TCP"][front_port.to_string()]["HTTPS"] == true)
        .collect();
    entries.sort_by_key(|(_, front_port)| (*front_port != 443, *front_port));
    let (host, front_port) = entries.first()?;
    Some(if *front_port == 443 {
        format!("https://{host}")
    } else {
        format!("https://{host}:{front_port}")
    })
}

fn cmd_auth(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("ensure-token") => {
            cmd_auth_ensure_token();
            0
        }
        _ => usage_error("unknown auth subcommand"),
    }
}

/// `data/auth.json` が無ければトークンを生成・保存して標準出力へ表示する
/// （初回のみ・以後は無言で何もしない — 「一度しか表示しない」UXを保つ）。
fn cmd_auth_ensure_token() {
    let data_dir = data_dir_for_cwd();
    if data_dir.join("auth.json").exists() {
        return;
    }
    let token = crate::util::token_urlsafe(24);
    crate::auth::Auth::new(data_dir).update_token(&token);
    println!("{token}");
}

fn cmd_paths(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("data-dir") => {
            println!("{}", data_dir_for_cwd().display());
            0
        }
        _ => usage_error("unknown paths subcommand"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // dispatchのルーティング判定のみを検証する（env/fsに触れないケース限定。
    // 実際の各サブコマンドの挙動はサブプロセス経由のtests/test_cli.rsで検証する
    // — 同一プロセス内でのANY_CONSOLE_PROJECT_ROOT操作は他の並列テストと
    // 競合するため避ける）。

    #[tokio::test]
    async fn no_args_falls_through_to_server_start() {
        assert_eq!(run_subcommand(&[]).await, None);
    }

    #[tokio::test]
    async fn unknown_first_arg_falls_through_to_server_start() {
        assert_eq!(run_subcommand(&["foo".to_string()]).await, None);
    }

    #[tokio::test]
    async fn version_flags_are_handled() {
        assert_eq!(run_subcommand(&["--version".to_string()]).await, Some(0));
        assert_eq!(run_subcommand(&["-V".to_string()]).await, Some(0));
    }

    fn serve_status(fronts: &[(u16, &str, &str)]) -> Value {
        let mut status = json!({"TCP": {}, "Web": {}});
        for (front_port, scheme, proxy) in fronts {
            status["TCP"][front_port.to_string()] = json!({ *scheme: true });
            status["Web"][format!("h.ts.net:{front_port}")] =
                json!({"Handlers": {"/": {"Proxy": proxy}}});
        }
        status
    }

    #[test]
    fn serve_url_skips_443_when_it_points_to_another_app() {
        let status = serve_status(&[
            (443, "HTTPS", "http://127.0.0.1:3000"),
            (8443, "HTTPS", "http://127.0.0.1:8888"),
        ]);
        assert_eq!(
            pick_serve_url(&status, 8888).as_deref(),
            Some("https://h.ts.net:8443")
        );
    }

    #[test]
    fn serve_url_prefers_443_and_omits_the_default_port() {
        let status = serve_status(&[
            (443, "HTTPS", "http://127.0.0.1:8888/"),
            (8443, "HTTPS", "http://127.0.0.1:8888"),
        ]);
        assert_eq!(
            pick_serve_url(&status, 8888).as_deref(),
            Some("https://h.ts.net")
        );
    }

    #[test]
    fn serve_url_is_none_without_a_matching_https_root() {
        assert_eq!(pick_serve_url(&json!({}), 8888), None);
        for status in [
            serve_status(&[(443, "HTTPS", "http://127.0.0.1:3000")]),
            serve_status(&[(443, "HTTPS", "http://127.0.0.1:88")]),
            serve_status(&[(443, "HTTPS", "http://127.0.0.1:8888/app")]),
            serve_status(&[(80, "HTTP", "http://127.0.0.1:8888")]),
            json!({
                "TCP": {"443": {"HTTPS": true}},
                "Web": {"h.ts.net:443": {"Handlers": {
                    "/": {"Proxy": "http://127.0.0.1:3000"},
                    "/console": {"Proxy": "http://127.0.0.1:8888"},
                }}},
            }),
        ] {
            assert_eq!(pick_serve_url(&status, 8888), None, "{status}");
        }
    }

    #[test]
    fn shell_quote_leaves_plain_paths_unchanged() {
        assert_eq!(
            shell_quote_if_needed("/opt/any-console/scripts/hook.sh"),
            "/opt/any-console/scripts/hook.sh"
        );
    }

    #[test]
    fn shell_quote_wraps_paths_with_spaces() {
        assert_eq!(
            shell_quote_if_needed("/opt/any console/hook.sh"),
            "'/opt/any console/hook.sh'"
        );
    }

    #[test]
    fn shell_quote_escapes_embedded_single_quotes() {
        assert_eq!(shell_quote_if_needed("/a'b/h.sh"), r"'/a'\''b/h.sh'");
    }
}

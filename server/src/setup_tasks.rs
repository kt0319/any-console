//! 初回設定で行う処理の本体（リポジトリの探索・ワークスペース登録・エージェントのジョブ登録・
//! Claude Code フック・空きポートの選択）。画面用の API（`setup_api.rs`）と、`./any-console` が使う
//! サブコマンド（`cli.rs`）から呼ぶ。

use std::collections::HashSet;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde_json::{json, Map, Value};

use crate::config::{generate_entity_id, ConfigStore, GLOBAL_CONFIG_KEY};
use crate::errors::{bad_request, ApiError};
use crate::paths::{collapse_user_path, expand_user_path, safe_resolve_str};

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

/// macOS が、フルディスクアクセスの無いプロセスに許可ダイアログを出すフォルダ（ホーム直下）。
pub const MACOS_PROTECTED_DIRS: &[&str] = &["Desktop", "Documents", "Downloads"];

/// よくある開発ディレクトリを走査して git リポジトリのパス一覧を返す。
/// `skip_in_home` のフォルダは、リンク経由でも中を読まない。
pub fn discover_git_repos(home: &Path, skip_in_home: &[&str]) -> Vec<String> {
    let home = home.canonicalize().unwrap_or_else(|_| home.to_path_buf());
    let skip: Vec<PathBuf> = skip_in_home.iter().map(|name| home.join(name)).collect();
    let mut roots: Vec<(PathBuf, usize)> = DISCOVER_ROOT_NAMES
        .iter()
        .map(|name| (home.join(name), 4))
        .collect();
    roots.push((home.join("go").join("src"), 4));
    roots.push((home, 2));

    let mut found: HashSet<String> = HashSet::new();
    for (root, max_depth) in roots {
        walk_git_repos(&root, 0, max_depth, &skip, &mut found);
    }
    let mut list: Vec<String> = found.into_iter().collect();
    list.sort_by_key(|s| s.to_lowercase());
    list
}

fn walk_git_repos(
    dir: &Path,
    depth: usize,
    max_depth: usize,
    skip: &[PathBuf],
    found: &mut HashSet<String>,
) {
    if found.len() >= DISCOVER_LIMIT || skip.iter().any(|s| dir.starts_with(s)) {
        return;
    }
    let Ok(dir) = dir.canonicalize() else {
        return;
    };
    if !dir.is_dir() || skip.iter().any(|s| dir.starts_with(s)) {
        return;
    }
    if dir.join(".git").exists() {
        found.insert(dir.to_string_lossy().into_owned());
        return;
    }
    if depth >= max_depth {
        return;
    }
    let Ok(read_dir) = std::fs::read_dir(&dir) else {
        return;
    };
    for entry in read_dir.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') || DISCOVER_SKIP_DIRS.contains(&name.as_ref()) {
            continue;
        }
        walk_git_repos(&entry.path(), depth + 1, max_depth, skip, found);
    }
}

/// 渡されたパス群をワークスペースとして登録し、登録した名前を返す
/// （登録済みのパスと、ディレクトリでないパスは飛ばす。名前が重なれば番号を付ける）。
pub fn register_workspaces(
    store: &ConfigStore,
    raw_paths: &[String],
) -> Result<Vec<String>, ApiError> {
    store.with_exclusive(|config| {
        let mut paths: HashSet<String> = HashSet::new();
        let mut names: HashSet<String> = HashSet::new();
        for (_, entry) in config.iter().filter(|(key, _)| *key != GLOBAL_CONFIG_KEY) {
            if let Some(path) = entry.get("path").and_then(Value::as_str) {
                paths.insert(safe_resolve_str(&expand_user_path(path)));
            }
            if let Some(name) = entry.get("name").and_then(Value::as_str) {
                names.insert(name.to_string());
            }
        }

        let mut added = Vec::new();
        for raw in raw_paths {
            let expanded = expand_user_path(raw);
            if !expanded.is_dir() {
                continue;
            }
            let resolved = safe_resolve_str(&expanded);
            if !paths.insert(resolved.clone()) {
                continue;
            }
            let base = Path::new(&resolved)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "workspace".to_string());
            let mut name = base.clone();
            let mut i = 2;
            while !names.insert(name.clone()) {
                name = format!("{base}-{i}");
                i += 1;
            }
            let mut id = generate_entity_id();
            while config.contains_key(&id) {
                id = generate_entity_id();
            }
            config.insert(
                id,
                json!({"name": name, "path": collapse_user_path(Path::new(&resolved))}),
            );
            added.push(name);
        }
        Ok(added)
    })
}

/// 検出と登録の対象にするエージェント CLI（表示順）。
pub const AGENT_COMMANDS: &[&str] = &["claude", "codex", "gemini", "copilot", "opencode"];

struct AgentMeta {
    label: &'static str,
    icon: &'static str,
    icon_color: &'static str,
    /// エージェントの承認待ちプロンプトに現れる文字列。合致した後、猶予期間
    /// アクティビティが無ければpush通知する。確度の高いものだけ入れてある
    /// （不正確な文字列は「設定した気になって実は一生鳴らない」方が空欄より
    /// 害があるため）。claude/codex以外は実際のプロンプト文言が分かり次第補う想定。
    notify_phrase: &'static str,
}

fn agent_meta(command: &str) -> Option<AgentMeta> {
    Some(match command {
        "claude" => AgentMeta {
            label: "Claude Code",
            icon: "mdi-robot-outline",
            icon_color: "#d97757",
            notify_phrase: "1. Yes",
        },
        "codex" => AgentMeta {
            label: "Codex",
            icon: "mdi-robot-outline",
            icon_color: "#10a37f",
            notify_phrase: "1. Yes",
        },
        "gemini" => AgentMeta {
            label: "Gemini CLI",
            icon: "mdi-robot-outline",
            icon_color: "#4285f4",
            notify_phrase: "",
        },
        "copilot" => AgentMeta {
            label: "GitHub Copilot",
            icon: "mdi-robot-outline",
            icon_color: "#8957e5",
            notify_phrase: "1. Yes",
        },
        "opencode" => AgentMeta {
            label: "opencode",
            icon: "mdi-robot-outline",
            icon_color: "#fab283",
            notify_phrase: "",
        },
        _ => return None,
    })
}

pub fn agent_label(command: &str) -> Option<&'static str> {
    agent_meta(command).map(|meta| meta.label)
}

/// エージェント CLI を共通ジョブとして足し、足したものの表示名を返す
/// （同じ command のジョブがあるものと、知らない command は飛ばす）。
pub fn add_agent_jobs(jobs: &mut Map<String, Value>, commands: &[String]) -> Vec<&'static str> {
    let mut added = Vec::new();
    for command in commands {
        let Some(meta) = agent_meta(command) else {
            continue;
        };
        if find_job_by_command(jobs, command).is_some() {
            continue;
        }
        let mut entry = json!({
            "command": command,
            "label": meta.label,
            "icon": meta.icon,
            "icon_color": meta.icon_color,
            "confirm": false,
            "detached": true,
        });
        if !meta.notify_phrase.is_empty() {
            entry["notify_phrase"] = json!(meta.notify_phrase);
        }
        jobs.insert(crate::jobs_common::generate_job_key(jobs), entry);
        added.push(meta.label);
    }
    added
}

pub fn find_job_by_command<'a>(jobs: &'a Map<String, Value>, command: &str) -> Option<&'a String> {
    jobs.iter()
        .find(|(_, v)| v.get("command").and_then(Value::as_str) == Some(command))
        .map(|(key, _)| key)
}

/// command が一致する共通ジョブを、唯一のデフォルトジョブにして、その表示名を返す。
pub fn set_default_agent(jobs: &mut Map<String, Value>, command: &str) -> Result<String, ApiError> {
    let key = find_job_by_command(jobs, command)
        .cloned()
        .ok_or_else(|| bad_request(format!("no common job with command '{command}'")))?;
    crate::jobs_common::clear_default_flags(jobs);
    jobs[&key]["default"] = json!(true);
    Ok(jobs[&key]
        .get("label")
        .and_then(Value::as_str)
        .unwrap_or(command)
        .to_string())
}

const FREE_PORT_ATTEMPTS: u16 = 100;

/// `start` から順に、待ち受けに使える最初のポートを返す。
pub fn first_free_port(host: &str, start: u16) -> Option<u16> {
    (start..=start.saturating_add(FREE_PORT_ATTEMPTS)).find(|port| !port_unavailable(host, *port))
}

/// 待ち受けられても、localhost で別のアプリが答えるなら使用中とみなす
/// （macOS では、別のアプリが 127.0.0.1 だけで使っているポートも、0.0.0.0 では待ち受けられる）。
/// 権限が無くて待ち受けられないポート（Linux の 1023 以下など）も使えない。
fn port_unavailable(host: &str, port: u16) -> bool {
    let answered = [
        IpAddr::from(Ipv4Addr::LOCALHOST),
        IpAddr::from(Ipv6Addr::LOCALHOST),
    ]
    .into_iter()
    .any(|ip| TcpStream::connect_timeout(&(ip, port).into(), Duration::from_millis(300)).is_ok());
    answered
        || TcpListener::bind((host, port)).is_err_and(|e| {
            use std::io::ErrorKind::{AddrInUse, PermissionDenied};
            matches!(e.kind(), AddrInUse | PermissionDenied)
        })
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

pub fn claude_settings_path() -> Option<PathBuf> {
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

/// フック登録の結果（イベント名）。
#[derive(Debug, Default)]
pub struct HooksInstall {
    pub added: Vec<&'static str>,
    pub already: Vec<&'static str>,
    pub migrated: Vec<&'static str>,
}

impl HooksInstall {
    pub fn changed(&self) -> bool {
        !self.added.is_empty() || !self.migrated.is_empty()
    }
}

fn hook_script_path(project_root: &Path) -> PathBuf {
    project_root.join("scripts").join("claude-code-hook.sh")
}

fn load_claude_settings(settings_path: &Path) -> Result<Map<String, Value>, String> {
    if !settings_path.is_file() {
        return Ok(Map::new());
    }
    let text = std::fs::read_to_string(settings_path).map_err(|e| e.to_string())?;
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(m)) => Ok(m),
        _ => Err(format!(
            "{} is not valid JSON — fix or remove it first",
            settings_path.display()
        )),
    }
}

/// 設定へフックの登録をマージする。既存の hooks 設定（他のフック含む）は壊さず、
/// 同じコマンドが既に登録済みのイベントは重複追加しない（再実行しても安全）。
fn merge_claude_hooks(
    settings: &mut Map<String, Value>,
    hook_script: &Path,
) -> Result<HooksInstall, String> {
    // hooks の command はシェルとして実行されるため、空白等を含むパスは
    // 引用符で括らないと登録は成功するのに実行が全て失敗する
    let raw = hook_script.to_string_lossy().to_string();
    let quoted = shell_quote_if_needed(&raw);

    let hooks_value = settings
        .entry("hooks".to_string())
        .or_insert_with(|| Value::Object(Map::new()));
    let Value::Object(hooks_map) = hooks_value else {
        return Err("'hooks' key in settings.json is not an object".to_string());
    };

    let mut result = HooksInstall::default();
    for event in CLAUDE_HOOK_EVENTS {
        let command = format!("{quoted} {event}");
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
        if quoted != raw {
            let legacy_command = format!("{raw} {event}");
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
                result.migrated.push(*event);
            } else {
                result.already.push(*event);
            }
            continue;
        }
        entries.push(json!({"hooks": [{"type": "command", "command": command}]}));
        if removed_legacy {
            result.migrated.push(*event);
        } else {
            result.added.push(*event);
        }
    }
    Ok(result)
}

/// `~/.claude/settings.json` へ `scripts/claude-code-hook.sh` を登録する。
/// 書き換える前の内容は `settings.json.bak` に残す。
pub fn install_claude_hooks(
    project_root: &Path,
    settings_path: &Path,
) -> Result<HooksInstall, String> {
    let hook_script = hook_script_path(project_root);
    if !hook_script.is_file() {
        return Err(format!("hook script not found: {}", hook_script.display()));
    }
    let mut settings = load_claude_settings(settings_path)?;
    let result = merge_claude_hooks(&mut settings, &hook_script)?;
    if !result.changed() {
        return Ok(result);
    }
    if settings_path.exists() {
        std::fs::copy(settings_path, settings_path.with_extension("json.bak"))
            .map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&Value::Object(settings)).map_err(|e| e.to_string())?;
    crate::json_store::write_file_atomic(settings_path, format!("{text}\n").as_bytes())
        .map_err(|e| e.to_string())?;
    Ok(result)
}

/// 全イベントのフックが登録済みか（設定ファイルは書き換えない）。
pub fn claude_hooks_installed(project_root: &Path, settings_path: &Path) -> bool {
    load_claude_settings(settings_path)
        .and_then(|mut settings| merge_claude_hooks(&mut settings, &hook_script_path(project_root)))
        .is_ok_and(|result| !result.changed())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_repo(path: PathBuf) {
        std::fs::create_dir_all(path.join(".git")).unwrap();
    }

    fn names(paths: Vec<String>) -> Vec<String> {
        paths
            .iter()
            .map(|p| p.rsplit('/').next().unwrap().to_string())
            .collect()
    }

    #[test]
    fn discover_skips_protected_folders_even_through_a_symlink() {
        let home = tempfile::tempdir().unwrap();
        make_repo(home.path().join("work/app"));
        make_repo(home.path().join("Documents/private"));
        std::os::unix::fs::symlink(home.path().join("Documents"), home.path().join("src")).unwrap();

        assert_eq!(
            names(discover_git_repos(home.path(), &[])),
            vec!["private", "app"]
        );
        assert_eq!(
            names(discover_git_repos(home.path(), MACOS_PROTECTED_DIRS)),
            vec!["app"]
        );
    }

    #[test]
    fn register_skips_known_and_missing_paths_and_numbers_duplicate_names() {
        let dir = tempfile::tempdir().unwrap();
        let store = ConfigStore::new(dir.path().join("config.json"));
        let register = |name: &str| {
            let path = dir.path().join(name).to_string_lossy().into_owned();
            register_workspaces(&store, &[path]).unwrap()
        };
        std::fs::create_dir_all(dir.path().join("app")).unwrap();
        std::fs::create_dir_all(dir.path().join("other/app")).unwrap();
        assert_eq!(register("app"), ["app"]);
        assert!(register("app").is_empty());
        assert_eq!(register("other/app"), ["app-2"]);
        assert!(register("missing").is_empty());
    }

    #[test]
    fn only_one_agent_is_the_default() {
        let mut jobs = Map::new();
        add_agent_jobs(&mut jobs, &["claude".into(), "codex".into()]);
        set_default_agent(&mut jobs, "claude").unwrap();
        assert_eq!(set_default_agent(&mut jobs, "codex").unwrap(), "Codex");
        let defaults: Vec<_> = jobs.values().filter(|j| j["default"] == true).collect();
        assert_eq!(defaults.len(), 1);
        assert_eq!(defaults[0]["command"], "codex");
        assert!(set_default_agent(&mut jobs, "gemini").is_err());
    }

    #[test]
    fn free_port_skips_ports_that_answer_on_localhost_or_cannot_be_bound() {
        let on_localhost = TcpListener::bind("127.0.0.1:0").unwrap();
        let used = on_localhost.local_addr().unwrap().port();
        for host in ["0.0.0.0", "127.0.0.1"] {
            let free = first_free_port(host, used).unwrap();
            assert!(free > used, "{host}: {free}");
        }
        drop(on_localhost);
        assert_eq!(first_free_port("127.0.0.1", used), Some(used));
    }

    #[test]
    fn hooks_installed_reports_the_state_without_writing() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("scripts")).unwrap();
        std::fs::write(hook_script_path(dir.path()), "").unwrap();
        let settings = dir.path().join("settings.json");

        assert!(!claude_hooks_installed(dir.path(), &settings));
        assert!(!settings.exists());
        install_claude_hooks(dir.path(), &settings).unwrap();
        assert!(claude_hooks_installed(dir.path(), &settings));

        std::fs::write(&settings, "not json").unwrap();
        assert!(!claude_hooks_installed(dir.path(), &settings));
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

//! any-console-server の軽量CLIサブコマンド群。
//!
//! config.json 操作・AIエージェントjob登録・tailscaleホスト名取得・
//! 認証トークン生成を、バイナリ自身のサブコマンドとして提供する（python3 を前提にしない）。
//! `run_subcommand` はサブコマンドとして認識できた時だけ `Some(exit_code)` を返し、
//! 未認識（0個含む）は `None` を返して main.rs が通常のサーバ起動へ進む。

use std::path::PathBuf;

use serde_json::Value;

use crate::config::ConfigStore;
use crate::paths::{project_root_from_env, Paths};
use crate::setup_link::LinkKind;
use crate::{jobs_common, setup_tasks, tailscale};

pub async fn run_subcommand(args: &[String]) -> Option<i32> {
    match args.first().map(String::as_str) {
        Some("--version") | Some("-V") => {
            print_version();
            Some(0)
        }
        Some("config") => Some(cmd_config(&args[1..])),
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
        // 指定（無ければ今の設定）から順に試し、待ち受けに使える最初のポートを出す（保存はしない）。
        Some("free-port") => {
            let (host, current) = store.resolve_bind();
            let port = match args.get(1).map(|port| port.parse::<u16>()) {
                None => current,
                Some(Ok(port)) => port,
                Some(Err(_)) => return usage_error("config free-port takes a port number"),
            };
            match setup_tasks::first_free_port(&host, port) {
                Some(free) => {
                    println!("{free}");
                    0
                }
                None => usage_error("no free port found"),
            }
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

fn cmd_jobs(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("register-ai-agents") => cmd_jobs_register_ai_agents(&args[1..]),
        _ => usage_error("unknown jobs subcommand"),
    }
}

/// 検知済みのAIエージェントCLIをcommon jobとして登録する。既に同じcommandのjobが登録済みなら二重登録しない。
fn cmd_jobs_register_ai_agents(tools: &[String]) -> i32 {
    let mut added = Vec::new();
    if let Err(e) = jobs_common::update_common_jobs(&store_for_cwd(), |jobs| {
        added = setup_tasks::add_agent_jobs(jobs, tools);
        Ok(())
    }) {
        return usage_error(&e.detail);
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

fn cmd_hooks(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("install-claude") => cmd_hooks_install_claude(),
        _ => usage_error("unknown hooks subcommand"),
    }
}

/// `./any-console hooks-setup` から呼ばれる。
fn cmd_hooks_install_claude() -> i32 {
    let Some(settings_path) = setup_tasks::claude_settings_path() else {
        return usage_error("HOME environment variable not set");
    };
    let result = match setup_tasks::install_claude_hooks(&project_root_from_env(), &settings_path) {
        Ok(result) => result,
        Err(e) => return usage_error(&e),
    };
    if !result.changed() {
        println!(
            "Already installed for all events: {}",
            result.already.join(", ")
        );
        return 0;
    }
    if !result.added.is_empty() {
        println!("Installed hooks for: {}", result.added.join(", "));
    }
    if !result.migrated.is_empty() {
        println!(
            "Replaced legacy unquoted command for: {}",
            result.migrated.join(", ")
        );
    }
    if !result.already.is_empty() {
        println!("Already installed: {}", result.already.join(", "));
    }
    println!("Settings file: {}", settings_path.display());
    0
}

async fn cmd_tailscale(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("hostname") => {
            println!("{}", tailscale::hostname().await.unwrap_or_default());
            0
        }
        Some("serve-url") => {
            let Some(port) = args.get(1).and_then(|p| p.parse::<u16>().ok()) else {
                return usage_error("usage: tailscale serve-url <port>");
            };
            println!("{}", tailscale::serve_url(port).await.unwrap_or_default());
            0
        }
        // 空きが無ければ空行。設定を読めないときは、空いていると誤解されないよう失敗にする。
        Some("free-front-port") => match tailscale::serve_config().await {
            Some(config) => {
                let port = tailscale::free_front_port(&config);
                println!("{}", port.map(|p| p.to_string()).unwrap_or_default());
                0
            }
            None => usage_error("could not read the Tailscale Serve status"),
        },
        _ => usage_error("unknown tailscale subcommand"),
    }
}

fn cmd_auth(args: &[String]) -> i32 {
    match args.first().map(String::as_str) {
        Some("ensure-token") => cmd_auth_ensure_token(),
        Some("check") => cmd_auth_check(),
        Some("setup-link") => cmd_auth_sign_in_link(LinkKind::Browser),
        Some("phone-link") => cmd_auth_sign_in_link(LinkKind::Phone),
        _ => usage_error("unknown auth subcommand"),
    }
}

/// `data/auth.json` が無ければトークンを生成・保存して標準出力へ表示する
/// （初回のみ・以後は無言で何もしない — 「一度しか表示しない」UXを保つ）。
/// 保存できなければトークンを見せずに失敗する。auth.json が無いサーバは認証なしで動くため、
/// 呼び出し側の `./any-console` はこの失敗を見て起動をやめる。auth.json が壊れているときも同じ。
fn cmd_auth_ensure_token() -> i32 {
    let data_dir = data_dir_for_cwd();
    let auth_file = data_dir.join("auth.json");
    let auth = match crate::auth::Auth::new(data_dir) {
        Ok(auth) => auth,
        Err(e) => return usage_error(&e.to_string()),
    };
    if auth_file.exists() {
        return 0;
    }
    let token = crate::util::token_urlsafe(24);
    match auth.update_token(&token) {
        Ok(()) => {
            println!("{token}");
            0
        }
        Err(e) => usage_error(&format!(
            "could not save the auth token to {}: {e}",
            auth_file.display()
        )),
    }
}

/// auth.json が壊れていてサーバが起動できないなら、理由と直し方を標準出力へ出す（壊れたファイルには触れない）。
fn cmd_auth_check() -> i32 {
    match crate::auth::Auth::new(data_dir_for_cwd()) {
        Ok(_) => 0,
        Err(e) => {
            println!("{e}");
            1
        }
    }
}

/// 1回限りのサインイン用リンクを発行し、パスとクエリだけを標準出力へ出す
/// （ホスト名は開く場所で変わるため、呼び出し側の `./any-console` が付ける）。
/// 認証が無効ならサインインが要らないため `/` を返す。
fn cmd_auth_sign_in_link(kind: LinkKind) -> i32 {
    let data_dir = data_dir_for_cwd();
    let auth = match crate::auth::Auth::new(data_dir.clone()) {
        Ok(auth) => auth,
        Err(e) => return usage_error(&e.to_string()),
    };
    if auth.current_token().is_empty() {
        println!("/");
        return 0;
    }
    match crate::setup_link::issue(&data_dir, kind) {
        Ok(link) => {
            println!("/pair/{}?t={}", link.id, link.token);
            0
        }
        Err(e) => usage_error(&format!("could not write the sign-in link: {e}")),
    }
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
}

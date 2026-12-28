//! Tailscale の状態の読み取りと、Tailscale Serve での公開。

use std::process::Stdio;
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};

use crate::errors::{bad_request, conflict, server_error, service_unavailable, ApiError};
use crate::subprocess::{
    resolve_tailscale_bin, run_subprocess_safe, run_tailscale_json, SYSTEM_CMD_TIMEOUT_SEC,
};

/// 公開に使う入口のポート（Serve が HTTPS で使える番号のうち、先に試す順）。
const SERVE_FRONT_PORTS: &[u16] = &[443, 8443];
const SERVE_TIMEOUT: Duration = Duration::from_secs(20);
/// tailnet で HTTPS が未有効のとき、CLI が有効化のために出す URL の先頭。
const CONSENT_URL_PREFIX: &str = "https://login.tailscale.com/";

/// この端末の MagicDNS 名（`host.tailnet.ts.net`）。
pub async fn hostname() -> Option<String> {
    let data = run_tailscale_json(&["status", "--json"]).await?;
    let name = data.get("Self")?.get("DNSName")?.as_str()?;
    let trimmed = name.trim_end_matches('.');
    (!trimmed.is_empty()).then(|| trimmed.to_string())
}

/// 今の Serve 設定。未設定は空オブジェクト、読めなければ None
/// （「何も公開していない」と「分からない」を区別する。後者で公開すると、既存の公開を消しうる）。
pub async fn serve_config() -> Option<Value> {
    let bin = resolve_tailscale_bin()?;
    let cmd = [bin, "serve", "status", "--json"];
    let result = run_subprocess_safe(&cmd, SYSTEM_CMD_TIMEOUT_SEC, None).await?;
    if !result.success() {
        return None;
    }
    match serde_json::from_str(&result.stdout).ok()? {
        Value::Null => Some(json!({})),
        config @ Value::Object(_) => Some(config),
        _ => None,
    }
}

/// `127.0.0.1:<port>` を公開している HTTPS の URL。
pub async fn serve_url(port: u16) -> Option<String> {
    pick_serve_url(&serve_config().await?, port)
}

/// `127.0.0.1:<port>` をルートで公開している HTTPS の URL を返す（443 を優先）。
/// 443 が別のアプリを指すことがあるため、公開先が一致する入口だけを選ぶ。
pub fn pick_serve_url(status: &Value, port: u16) -> Option<String> {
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

/// 他の公開を置き換えずに使える入口のポート。
pub fn free_front_port(config: &Value) -> Option<u16> {
    SERVE_FRONT_PORTS
        .iter()
        .copied()
        .find(|front_port| !front_port_in_use(config, *front_port))
}

/// 入口のポートが、何かの公開に使われているか（一時的な `tailscale serve` も含む）。
fn front_port_in_use(config: &Value, front_port: u16) -> bool {
    let suffix = format!(":{front_port}");
    let used = |c: &Value| {
        !c["TCP"][front_port.to_string()].is_null()
            || c["Web"]
                .as_object()
                .is_some_and(|web| web.keys().any(|key| key.ends_with(&suffix)))
    };
    used(config)
        || config["Foreground"]
            .as_object()
            .is_some_and(|sessions| sessions.values().any(used))
}

#[derive(Debug, PartialEq, Eq)]
pub enum Published {
    Url(String),
    /// tailnet で HTTPS を有効にする必要がある。開いて有効にしてから、もう一度公開する。
    ConsentRequired(String),
}

pub fn serve_command(front_port: u16, port: u16) -> String {
    format!("tailscale serve --bg --https={front_port} http://127.0.0.1:{port}")
}

/// any-console を Tailscale Serve で公開する。`tailscale serve` は同じ入口の設定を
/// 確認なしに置き換えるため、使用中の入口では実行しない。
pub async fn publish(front_port: u16, port: u16) -> Result<Published, ApiError> {
    if !SERVE_FRONT_PORTS.contains(&front_port) {
        return Err(bad_request(format!(
            "https_port must be one of {SERVE_FRONT_PORTS:?}"
        )));
    }
    let Some(bin) = resolve_tailscale_bin() else {
        return Err(bad_request("Tailscale is not installed")
            .with_code("setup.tailscaleNotInstalled", json!({})));
    };
    let config = serve_config().await.ok_or_else(|| {
        service_unavailable("Could not read the Tailscale Serve status")
            .with_code("setup.tailscaleUnavailable", json!({}))
    })?;
    if let Some(url) = pick_serve_url(&config, port) {
        return Ok(Published::Url(url));
    }
    if front_port_in_use(&config, front_port) {
        return Err(conflict(format!(
            "Port {front_port} is already used by another Tailscale Serve entry"
        ))
        .with_code("setup.servePortInUse", json!({ "port": front_port })));
    }

    let output = run_serve(bin, front_port, port).await?;
    if let Some(url) = output.consent_url {
        return Ok(Published::ConsentRequired(url));
    }
    if let Some(url) = serve_url(port).await {
        tracing::info!("tailscale serve published url={url}");
        return Ok(Published::Url(url));
    }
    let reason: String = output.stderr.trim().chars().take(300).collect();
    tracing::warn!("tailscale serve failed: {reason}");
    let command = serve_command(front_port, port);
    Err(server_error(format!(
        "Tailscale Serve failed. Run this in a terminal instead: {command} ({reason})"
    ))
    .with_code(
        "setup.serveFailed",
        json!({ "command": command, "reason": reason }),
    ))
}

struct ServeOutput {
    consent_url: Option<String>,
    stderr: String,
}

/// HTTPS が未有効のとき、CLI は URL を出して有効になるまで待ち続ける。
/// 終了を待たず、URL の行が出た時点で打ち切る。
async fn run_serve(bin: &str, front_port: u16, port: u16) -> Result<ServeOutput, ApiError> {
    let mut command = tokio::process::Command::new(bin);
    command
        .args(["serve", "--bg", &format!("--https={front_port}")])
        .arg(format!("http://127.0.0.1:{port}"))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|e| server_error(format!("Could not run tailscale: {e}")))?;
    let (Some(stdout), Some(mut stderr)) = (child.stdout.take(), child.stderr.take()) else {
        return Err(server_error("Could not read the output of tailscale"));
    };
    let mut errors = String::new();
    let run = async {
        let mut lines = BufReader::new(stdout).lines();
        while let Some(line) = lines.next_line().await? {
            if line.trim().starts_with(CONSENT_URL_PREFIX) {
                return Ok(Some(line.trim().to_string()));
            }
        }
        stderr.read_to_string(&mut errors).await?;
        child.wait().await?;
        Ok::<_, std::io::Error>(None)
    };
    let consent_url = match tokio::time::timeout(SERVE_TIMEOUT, run).await {
        Ok(Ok(url)) => url,
        Ok(Err(e)) => {
            tracing::warn!("reading tailscale serve output failed: {e}");
            None
        }
        Err(_) => {
            tracing::warn!("tailscale serve timed out");
            None
        }
    };
    Ok(ServeOutput {
        consent_url,
        stderr: errors,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn free_front_port_prefers_443_and_is_none_when_all_are_used() {
        let app = "http://127.0.0.1:3000";
        let used = |fronts: &[u16]| {
            serve_status(
                &fronts
                    .iter()
                    .map(|f| (*f, "HTTPS", app))
                    .collect::<Vec<_>>(),
            )
        };
        assert_eq!(free_front_port(&used(&[])), Some(443));
        assert_eq!(free_front_port(&used(&[8443])), Some(443));
        assert_eq!(free_front_port(&used(&[443])), Some(8443));
        assert_eq!(free_front_port(&used(&[443, 8443])), None);
    }

    #[test]
    fn front_port_in_use_sees_background_tcp_and_foreground_entries() {
        let status = serve_status(&[(443, "HTTPS", "http://127.0.0.1:3000")]);
        assert!(front_port_in_use(&status, 443));
        assert!(!front_port_in_use(&status, 8443));
        assert!(!front_port_in_use(&json!({}), 443));
        assert!(front_port_in_use(
            &json!({"TCP": {"443": {"TCPForward": "127.0.0.1:22"}}}),
            443
        ));
        assert!(front_port_in_use(
            &json!({"Foreground": {"s1": status}}),
            443
        ));
    }
}

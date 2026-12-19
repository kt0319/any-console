//! `orchestrator` スコープのトークン向け API（開いているタブの状態取得とキー送信）。
//! 起動は `POST /dispatch`（direct と同じ制限）。
//!
//! 任意の文字を送れるため、範囲内のワークスペースではシェルへの入力と同等の権限になる。
//! 同じマシンからの直接接続に限り、`allowed_workspaces` の外は見えず送れず、
//! 送った内容はすべてログに残す（ADR 36 / ADR 37）。

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{ConnectInfo, FromRequestParts, Path, State};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::auth::{bearer_from_headers, DirectTokenLimits, API_TOKEN_SCOPE_ORCHESTRATOR};
use crate::dispatch::workspace_allowed;
use crate::errors::{bad_request, forbidden, not_found, server_error, unauthorized, ApiError};
use crate::state::AppState;
use crate::util::JsonBody;

const MAX_TEXT_LENGTH: usize = 2000;
const MAX_KEY_LENGTH: usize = 20;
const LOGGED_TEXT_LENGTH: usize = 200;

/// 認証済みの orchestrator トークン。
pub struct RequireOrchestrator {
    name: String,
    limits: DirectTokenLimits,
}

impl RequireOrchestrator {
    /// `allowed_workspaces` が無ければ全セッション、あれば属するワークスペースが
    /// 範囲内のものだけ（ワークスペースの無いセッションは範囲外）。
    fn allows_session(&self, state: &AppState, session: &Value) -> bool {
        let Some(allowed) = &self.limits.allowed_workspaces else {
            return true;
        };
        ["workspace", "worktree_base"]
            .iter()
            .filter_map(|key| session[*key].as_str())
            .any(|name| workspace_allowed(state, name, allowed))
    }
}

/// 同じマシンからの直接接続か。Tailscale Serve などのリバースプロキシ経由も接続元は
/// loopback になるため、Host と転送ヘッダも確かめる。
pub(crate) fn is_direct_local(
    peer: Option<SocketAddr>,
    uri: &http::Uri,
    headers: &http::HeaderMap,
) -> bool {
    let local_peer = peer.is_some_and(|p| p.ip().to_canonical().is_loopback());
    // HTTP/2 には Host ヘッダが無く、宛先は URI 側に入る。
    let local_host = headers
        .get(http::header::HOST)
        .and_then(|v| v.to_str().ok())
        .or_else(|| uri.authority().map(http::uri::Authority::as_str))
        .map(|host| match host.rsplit_once(':') {
            Some((name, port)) if port.chars().all(|c| c.is_ascii_digit()) => name,
            _ => host,
        })
        .is_some_and(|host| matches!(host, "127.0.0.1" | "localhost" | "[::1]"));
    let forwarded = ["forwarded", "x-forwarded-for", "x-forwarded-host"]
        .iter()
        .any(|name| headers.contains_key(*name));
    local_peer && local_host && !forwarded
}

impl FromRequestParts<Arc<AppState>> for RequireOrchestrator {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut http::request::Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let peer = parts
            .extensions
            .get::<ConnectInfo<SocketAddr>>()
            .map(|c| c.0);
        if !is_direct_local(peer, &parts.uri, &parts.headers) {
            return Err(ApiError::new(
                http::StatusCode::FORBIDDEN,
                "Orchestrator tokens are only available from this machine",
            ));
        }
        let entry = state
            .auth
            .verify_and_touch_api_token(bearer_from_headers(&parts.headers))
            .filter(|e| {
                e.get("scope").and_then(Value::as_str) == Some(API_TOKEN_SCOPE_ORCHESTRATOR)
            })
            .ok_or_else(|| unauthorized("Invalid token"))?;
        let name = entry.get("name").and_then(Value::as_str).unwrap_or("");
        Ok(RequireOrchestrator {
            name: name.to_string(),
            limits: DirectTokenLimits::from_entry(&entry),
        })
    }
}

pub async fn list_sessions(
    State(state): State<Arc<AppState>>,
    auth: RequireOrchestrator,
) -> Result<Json<Value>, ApiError> {
    let sessions = crate::terminal::session_entries(&state).await?;
    let states = crate::agent_watch::collect_states_on_demand(&state).await;
    let items: Vec<Value> = sessions
        .iter()
        .filter(|s| s["detached"] != json!(true))
        .filter(|s| auth.allows_session(&state, s))
        .map(|s| {
            let id = s["session_id"].as_str().unwrap_or_default();
            json!({
                "id": id,
                "workspace": s["workspace"],
                "job": if s["job_label"].is_null() { &s["job_name"] } else { &s["job_label"] },
                "state": states.get(id),
            })
        })
        .collect();
    Ok(Json(json!({ "sessions": items })))
}

#[derive(Deserialize)]
pub struct KeysRequest {
    /// そのまま入力する文字列。
    #[serde(default)]
    text: Option<String>,
    /// `Enter` `Escape` `C-c` などの tmux のキー名。
    #[serde(default)]
    key: Option<String>,
    /// `text` の後に Enter を送る。
    #[serde(default)]
    enter: bool,
}

fn is_key_name(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_KEY_LENGTH
        && !key.starts_with('-')
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

pub async fn send_keys(
    State(state): State<Arc<AppState>>,
    Path(session_id): Path<String>,
    auth: RequireOrchestrator,
    JsonBody(body): JsonBody<KeysRequest>,
) -> Result<Json<Value>, ApiError> {
    let ids = crate::tmux::list_session_ids(&state.paths.tmux_prefix)
        .await
        .ok_or_else(|| server_error("Failed to list tmux sessions"))?;
    if !ids.contains(&session_id) {
        return Err(not_found("Session not found"));
    }
    let sessions = crate::terminal::session_entries(&state).await?;
    let in_scope = sessions
        .iter()
        .find(|s| s["session_id"].as_str() == Some(session_id.as_str()))
        .is_some_and(|s| auth.allows_session(&state, s));
    if !in_scope {
        return Err(forbidden(
            "This token is not allowed to send keys to this session",
        ));
    }
    let tmux_name = state.paths.tmux_session_name(&session_id);
    let (sent, logged) = match (&body.text, &body.key) {
        (Some(text), None) if !text.is_empty() && text.chars().count() <= MAX_TEXT_LENGTH => {
            let shown: String = text.chars().take(LOGGED_TEXT_LENGTH).collect();
            (
                crate::tmux::send_literal_to_tmux(&tmux_name, text, body.enter).await,
                format!("text={shown:?} enter={}", body.enter),
            )
        }
        (None, Some(key)) if is_key_name(key) && !body.enter => (
            crate::tmux::send_key_to_tmux(&tmux_name, key).await,
            format!("key={key}"),
        ),
        _ => return Err(bad_request("Specify either text or key")),
    };
    let token_name = &auth.name;
    tracing::info!(
        "orchestrator keys token={token_name:?} session={session_id} {logged} ok={sent}"
    );
    if !sent {
        return Err(server_error("Failed to send keys"));
    }
    Ok(Json(json!({"status": "ok"})))
}

pub const WORKSPACE_GUIDE_FILE_NAME: &str = "AGENTS.md";

/// Set up が司令塔のディレクトリへ置く `AGENTS.md`。トークンの値は含めず、`.env` を読むよう案内する。
pub const WORKSPACE_GUIDE: &str = r#"# AGENTS.md

このディレクトリは any-console の司令塔（Manage workspaces）の作業場所。ここで動くエージェントは、any-console の API を通して、許可されたワークスペースの作業をまとめて進める。

## 接続

`.env` に接続先とトークンがある（コミットしない。値を出力・ログ・コミットメッセージに書かない）。

```bash
set -a; . ./.env; set +a
```

- `ANY_CONSOLE_URL`: any-console のアドレス（同じマシンの loopback）
- `ANY_CONSOLE_TOKEN`: `orchestrator` スコープのトークン。`Authorization: Bearer` で送る

## できること

トークンの `allowed_workspaces` の範囲内だけ。範囲外は 403。

```bash
# 開いているタブと状態（working / blocked / idle）
curl -s "$ANY_CONSOLE_URL/orchestrator/sessions" -H "Authorization: Bearer $ANY_CONSOLE_TOKEN"

# タブへ文字を送る（text は改行なしで入力し、enter で確定）
curl -s -X POST "$ANY_CONSOLE_URL/orchestrator/sessions/<id>/keys" \
  -H "Authorization: Bearer $ANY_CONSOLE_TOKEN" -H "Content-Type: application/json" \
  -d '{"text": "続けて", "enter": true}'

# ワークスペースで新しいエージェントのジョブを始める（worktree が必要）
curl -s -X POST "$ANY_CONSOLE_URL/dispatch" \
  -H "Authorization: Bearer $ANY_CONSOLE_TOKEN" -H "Content-Type: application/json" \
  -d '{"workspace": "<name>", "worktree": "<worktree>", "job": "<job>", "text": "<指示>", "direct": true}'
```

## 進め方

- 指示された作業を、ワークスペースごとのジョブに分けて始める。
- 定期的に `/orchestrator/sessions` で状態を確認する。`blocked` は人の判断待ちなので、勝手に承認せず報告する。
- 破壊的な操作（削除・force push・本番への反映）は、指示が無い限り始めない。
"#;

#[cfg(test)]
mod tests {
    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> http::HeaderMap {
        pairs
            .iter()
            .map(|(k, v)| (http::HeaderName::from_static(k), v.parse().unwrap()))
            .collect()
    }

    #[test]
    fn only_direct_local_connections_are_accepted() {
        let local: SocketAddr = "127.0.0.1:5000".parse().unwrap();
        let lan: SocketAddr = "192.168.1.5:5000".parse().unwrap();
        let path: http::Uri = "/orchestrator/sessions".parse().unwrap();
        let h2: http::Uri = "https://localhost:8888/orchestrator/sessions"
            .parse()
            .unwrap();
        assert!(is_direct_local(Some(local), &h2, &headers(&[])));
        assert!(!is_direct_local(Some(local), &path, &headers(&[])));
        for host in ["127.0.0.1:8888", "localhost", "[::1]:8888"] {
            assert!(is_direct_local(
                Some(local),
                &path,
                &headers(&[("host", host)])
            ));
        }
        let ok = headers(&[("host", "localhost:8888")]);
        assert!(!is_direct_local(Some(lan), &path, &ok));
        assert!(!is_direct_local(None, &path, &ok));
        assert!(!is_direct_local(
            Some(local),
            &path,
            &headers(&[("host", "mini.example.ts.net")])
        ));
        assert!(!is_direct_local(
            Some(local),
            &path,
            &headers(&[("host", "localhost"), ("x-forwarded-for", "100.64.0.1")])
        ));
    }

    #[test]
    fn key_names_cannot_be_options() {
        assert!(is_key_name("Escape") && is_key_name("C-c"));
        for key in ["", "-X", "a b", "Enter;ls"] {
            assert!(!is_key_name(key), "{key:?}");
        }
    }
}

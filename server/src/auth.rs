//! 認証コア。
//!
//! auth.json（メイントークン + api_tokens）の読み書きはこのファイルが担い、
//! devices.json は `crate::devices`（`DevicesState` 経由で排他制御）に委譲する。

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use axum::extract::State;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Map, Value};
use subtle::ConstantTimeEq;

use crate::util::now_epoch;

pub const COOKIE_DEVICE_ID: &str = "any_console_device";
pub const COOKIE_DEVICE_SECRET: &str = "any_console_secret";

/// スコープ付き API トークン。外部連携から /dispatch を呼ぶ際、全 API を解錠する
/// メイントークンをそのまま渡さないための用途限定トークン。
/// "dispatch" は承認キューへ積むだけ、"direct" は制限付きで即時実行する
/// （ADR 27 / ADR 34）。"manager" は direct と同じ制限つきの起動に加え、
/// タブの状態取得とキー送信を許可する（ADR 37）。
pub const API_TOKEN_SCOPE_DISPATCH: &str = "dispatch";
pub const API_TOKEN_SCOPE_DIRECT: &str = "direct";
pub const API_TOKEN_SCOPE_MANAGER: &str = "manager";
pub const DIRECT_TOKEN_DEFAULT_MAX_PER_DAY: u32 = 10;
/// manager のトークンを `.env` へ書くときのキー（管理のエージェントが読む）。
const MANAGER_ENV_URL_KEY: &str = "ANY_CONSOLE_URL";
pub const MANAGER_ENV_TOKEN_KEY: &str = "ANY_CONSOLE_TOKEN";
/// `max_per_day` がこの値のトークンは1日の実行回数に上限を設けない。
pub const DIRECT_TOKEN_UNLIMITED_PER_DAY: u32 = 0;
const DIRECT_TOKEN_MAX_ALLOWED_WORKSPACES: usize = 100;
pub const API_TOKEN_MAX_NAME_LEN: usize = 80;
/// last_used 更新はリクエストのたびに auth.json を read-modify-write するため、
/// 高頻度呼び出し（CI連携等）でのディスク I/O・ロック保持時間を抑える目的で間引く。
const API_TOKEN_LAST_USED_THROTTLE_SEC: i64 = 60;

/// どの経路で認証されたか。
/// 文字列プレフィックスの推測に頼らないための構造化。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AuthKind {
    Disabled,
    Main,
    Device,
}

#[derive(Debug, Clone)]
pub struct AuthResult {
    pub kind: AuthKind,
    pub label: String,
}

impl AuthResult {
    /// `AuthKind::Device` で認証された場合のみ device_id を返す（`label` は
    /// `"device:{id}"` 形式）。push通知の「その端末で今そのセッションを
    /// 見ているか」判定など、デバイス単位の状態と紐付けたい箇所で使う。
    pub fn device_id(&self) -> Option<&str> {
        if self.kind != AuthKind::Device {
            return None;
        }
        self.label.strip_prefix("device:")
    }
}

/// truthy な JSON 値を文字列化し、falsy な値だけ `""` にする。
/// `as_str().unwrap_or("")` だと手編集で数値になったトークンが `""` に落ち、`token.is_empty()` で
/// 認証全体が無効化される。
fn coerce_truthy_str(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => {
            if n.as_f64() == Some(0.0) {
                String::new()
            } else {
                n.to_string()
            }
        }
        Value::Bool(b) => {
            if *b {
                "True".to_string()
            } else {
                String::new()
            }
        }
        Value::Null => String::new(),
        Value::Array(a) if a.is_empty() => String::new(),
        Value::Object(o) if o.is_empty() => String::new(),
        other => other.to_string(),
    }
}

/// タイミング攻撃耐性のある文字列比較。
pub(crate) fn constant_time_eq(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    a.ct_eq(b).into()
}

#[derive(Debug, Default)]
struct TokenCache {
    token: String,
    mtime: Option<std::time::SystemTime>,
    loaded: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum UpdateApiTokenError {
    NotFound,
    UnsupportedScope,
}

/// direct スコープのトークンの制限（manager は `allowed_workspaces` だけが効く）。未指定フィールドの既定値は `Default`。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirectTokenLimits {
    pub max_per_day: u32,
    pub allowed_workspaces: Option<Vec<String>>,
    pub expires_at: Option<i64>,
}

impl Default for DirectTokenLimits {
    fn default() -> Self {
        Self {
            max_per_day: DIRECT_TOKEN_DEFAULT_MAX_PER_DAY,
            allowed_workspaces: None,
            expires_at: None,
        }
    }
}

impl DirectTokenLimits {
    /// 保存済みの api_tokens エントリから制限を読む（フィールドが無ければ既定値）。
    pub fn from_entry(entry: &Value) -> Self {
        Self {
            max_per_day: entry
                .get("max_per_day")
                .and_then(Value::as_u64)
                .and_then(|n| u32::try_from(n).ok())
                .unwrap_or(DIRECT_TOKEN_DEFAULT_MAX_PER_DAY),
            allowed_workspaces: entry
                .get("allowed_workspaces")
                .and_then(Value::as_array)
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                }),
            expires_at: entry.get("expires_at").and_then(Value::as_i64),
        }
    }
}

pub struct Auth {
    data_dir: PathBuf,
    disable_auth: bool,
    /// メイントークンのキャッシュ。auth.json の mtime が変わったら読み直す —
    /// トークンのローテーションや CLI 等の別プロセスによる書き換えがあっても
    /// 古いトークンで固まらないようにする。空文字は認証無効化
    /// （auth.json 不在 or token 未設定）。
    cache: std::sync::Mutex<TokenCache>,
    /// devices.json の排他制御（`devices.rs` の関数群と共有する）。
    devices: crate::devices::DevicesState,
    /// auth.json への書き込み（メイントークンのローテーション・api_tokens の
    /// auth.json への書き込み（ローテーション・api_tokens の create/revoke/last_used 更新）を直列化する。
    auth_file_lock: std::sync::Mutex<()>,
}

impl Auth {
    pub fn new(data_dir: PathBuf) -> Self {
        let disable_auth = std::env::var("ANY_CONSOLE_DISABLE_AUTH")
            .map(|v| v.trim() == "1")
            .unwrap_or(false);
        let auth = Self {
            data_dir,
            disable_auth,
            cache: std::sync::Mutex::new(TokenCache::default()),
            devices: crate::devices::DevicesState::new(),
            auth_file_lock: std::sync::Mutex::new(()),
        };
        auth.rename_legacy_orchestrator_scope();
        auth
    }

    /// 旧名 "orchestrator" のスコープを "manager" に書き換える（保存済みトークンを読めなくしないため）。
    fn rename_legacy_orchestrator_scope(&self) {
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        let mut tokens = self.load_api_tokens_unlocked();
        let mut renamed = 0;
        for token in tokens.iter_mut() {
            if token.get("scope").and_then(Value::as_str) == Some("orchestrator") {
                token["scope"] = json!(API_TOKEN_SCOPE_MANAGER);
                renamed += 1;
            }
        }
        if renamed > 0 {
            self.save_api_tokens_unlocked(&tokens);
            tracing::info!(
                "renamed legacy api token scope orchestrator -> manager count={renamed}"
            );
        }
    }

    /// 現在のメイントークン。auth.json の mtime を毎回 stat し、変化時のみ再読込する。
    ///
    /// 読み込み/パース失敗時、一度でも正常ロード済みならそのトークンを維持する
    /// （空トークン = 認証無効化に倒れ、全ルートが無認証になるのを防ぐ）。初回ロード失敗のみ「無効化」扱い。
    pub(crate) fn current_token(&self) -> String {
        if self.disable_auth {
            return String::new();
        }
        let path = self.data_dir.join("auth.json");
        let mtime = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
        let mut cache = self.cache.lock().expect("auth cache lock poisoned");
        if !cache.loaded || cache.mtime != mtime {
            let parsed = std::fs::read_to_string(&path)
                .ok()
                .and_then(|text| serde_json::from_str::<Value>(&text).ok());
            match parsed {
                Some(auth) => {
                    cache.token = auth.get("token").map(coerce_truthy_str).unwrap_or_default();
                    cache.mtime = mtime;
                    cache.loaded = true;
                }
                None if cache.loaded => {
                    tracing::warn!("auth.json の再読込に失敗したため直前のトークンを維持します");
                }
                None => {
                    cache.token = String::new();
                    cache.mtime = mtime;
                    cache.loaded = true;
                }
            }
        }
        cache.token.clone()
    }

    /// このプロセスのデータディレクトリ（`devices.rs`/`pairing.rs`/API トークン
    /// ハンドラが `data_dir` を必要とするために公開する）。
    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    /// devices.json の排他制御（`devices.rs` の関数群と共有する）。
    pub fn devices(&self) -> &crate::devices::DevicesState {
        &self.devices
    }

    /// 認証判定のコア（HTTP / WS 共通）。判定順: 無効化 → デバイス cookie → Bearer token。
    /// デバイス cookie 認証は `devices::verify_and_touch_device` に委譲する。
    pub fn authenticate(
        &self,
        bearer: &str,
        cookies: Option<&HashMap<String, String>>,
    ) -> Option<AuthResult> {
        let token = self.current_token();
        if token.is_empty() {
            return Some(AuthResult {
                kind: AuthKind::Disabled,
                label: String::new(),
            });
        }
        if let Some(cookies) = cookies {
            let id = cookies
                .get(COOKIE_DEVICE_ID)
                .map(String::as_str)
                .unwrap_or("");
            let secret = cookies
                .get(COOKIE_DEVICE_SECRET)
                .map(String::as_str)
                .unwrap_or("");
            if let Some(dev) =
                crate::devices::verify_and_touch_device(&self.data_dir, &self.devices, id, secret)
            {
                let dev_id = dev.get("id").and_then(Value::as_str).unwrap_or_default();
                return Some(AuthResult {
                    kind: AuthKind::Device,
                    label: format!("device:{dev_id}"),
                });
            }
        }
        if constant_time_eq(bearer, &token) {
            // label は activity ログ（dispatch実行のauthフィールド等）へ
            // そのまま永続記録されるため、生の Bearer トークンを入れてはならない。
            return Some(AuthResult {
                kind: AuthKind::Main,
                label: "main".to_string(),
            });
        }
        None
    }

    fn auth_file_path(&self) -> PathBuf {
        self.data_dir.join("auth.json")
    }

    /// auth.json 全体をロード（存在しない/壊れている場合は空オブジェクト）。
    /// `api_tokens` 等の他フィールドを保持したままトークンだけ更新するために、
    /// 呼び出し側は必ずこれをベースにマージして保存する。
    fn load_auth_file_raw(&self) -> Value {
        crate::json_store::load_json_file(
            &self.auth_file_path(),
            json!({}),
            Some(&|v: &Value| v.is_object()),
        )
    }

    fn save_auth_file_raw(&self, data: &Value) {
        crate::json_store::save_or_warn(&self.auth_file_path(), data, "auth.json");
    }

    /// メイントークンをローテーションする（`api_tokens` 等の他フィールドは保持）。
    /// `current_token()` のキャッシュも即座に更新するので、直後のリクエストから
    /// 新トークンが有効になる（mtime の解像度待ちをしない）。
    pub fn update_token(&self, new_token: &str) {
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        let mut data = self.load_auth_file_raw();
        data["token"] = json!(new_token);
        self.save_auth_file_raw(&data);
        let mtime = std::fs::metadata(self.auth_file_path())
            .and_then(|m| m.modified())
            .ok();
        let mut cache = self.cache.lock().expect("auth cache lock poisoned");
        cache.token = new_token.to_string();
        cache.mtime = mtime;
        cache.loaded = true;
    }

    fn load_api_tokens_unlocked(&self) -> Vec<Value> {
        self.load_auth_file_raw()
            .get("api_tokens")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    }

    fn save_api_tokens_unlocked(&self, tokens: &[Value]) {
        let mut data = self.load_auth_file_raw();
        data["api_tokens"] = Value::Array(tokens.to_vec());
        self.save_auth_file_raw(&data);
    }

    /// 新規スコープ付き API トークンを発行する。
    /// (secret_hash を除いたメタデータ, raw トークン) を返す。raw トークンは
    /// ここでしか取得できず、サーバには devices.json と同じ HMAC-SHA256 ハッシュ
    /// （data/server_key）のみを保存する。
    pub fn create_api_token(&self, name: &str, scope: &str) -> (Value, String) {
        self.insert_api_token(name, scope, Map::new())
    }

    /// dispatch スコープのトークンを発行する。`expires_at`（任意）を過ぎると認証できない。
    pub fn create_dispatch_api_token(
        &self,
        name: &str,
        expires_at: Option<i64>,
    ) -> (Value, String) {
        let mut extra = Map::new();
        if let Some(expires_at) = expires_at {
            extra.insert("expires_at".to_string(), json!(expires_at));
        }
        self.insert_api_token(name, API_TOKEN_SCOPE_DISPATCH, extra)
    }

    /// direct スコープのトークンを発行する。制限（1日の上限・ワークスペース・有効期限）は
    /// トークン自身に保存する。
    pub fn create_direct_api_token(
        &self,
        name: &str,
        limits: &DirectTokenLimits,
    ) -> (Value, String) {
        let mut extra = Map::new();
        extra.insert("max_per_day".to_string(), json!(limits.max_per_day));
        if let Some(workspaces) = &limits.allowed_workspaces {
            extra.insert("allowed_workspaces".to_string(), json!(workspaces));
        }
        if let Some(expires_at) = limits.expires_at {
            extra.insert("expires_at".to_string(), json!(expires_at));
        }
        self.insert_api_token(name, API_TOKEN_SCOPE_DIRECT, extra)
    }

    /// manager スコープのトークンを発行する。1日の回数は制限しない（管理のエージェントが複数の
    /// エージェントを起動するため。範囲は `allowed_workspaces` で絞る）。期限も持たず、止めるときは失効させる）。
    pub fn create_manager_api_token(
        &self,
        name: &str,
        allowed_workspaces: Option<&[String]>,
    ) -> (Value, String) {
        let mut extra = Map::new();
        extra.insert(
            "max_per_day".to_string(),
            json!(DIRECT_TOKEN_UNLIMITED_PER_DAY),
        );
        if let Some(workspaces) = allowed_workspaces {
            extra.insert("allowed_workspaces".to_string(), json!(workspaces));
        }
        self.insert_api_token(name, API_TOKEN_SCOPE_MANAGER, extra)
    }

    fn insert_api_token(
        &self,
        name: &str,
        scope: &str,
        extra: Map<String, Value>,
    ) -> (Value, String) {
        let token_id = format!("tok_{}", crate::util::token_hex(8));
        let raw_token = crate::util::token_urlsafe(32);
        let hash = crate::devices::hash_secret(&self.data_dir, &self.devices, &raw_token);
        let now = now_epoch();
        let display_name = {
            let trimmed = name.trim();
            if trimmed.is_empty() {
                "Unnamed token".to_string()
            } else {
                trimmed.chars().take(API_TOKEN_MAX_NAME_LEN).collect()
            }
        };
        let mut entry = Map::new();
        entry.insert("id".to_string(), json!(token_id));
        entry.insert("name".to_string(), json!(display_name));
        entry.insert("scope".to_string(), json!(scope));
        entry.insert("secret_hash".to_string(), json!(hash));
        entry.insert("created_at".to_string(), json!(now));
        entry.insert("last_used".to_string(), Value::Null);
        entry.extend(extra);
        let entry = Value::Object(entry);
        {
            let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
            let mut tokens = self.load_api_tokens_unlocked();
            tokens.push(entry.clone());
            self.save_api_tokens_unlocked(&tokens);
        }
        tracing::info!("api token created id={token_id} name={display_name} scope={scope}");
        (crate::devices::strip_secret_hash(entry), raw_token)
    }

    /// secret_hash を除いた一覧を返す（UI 表示用）。
    pub fn list_api_tokens(&self) -> Vec<Value> {
        self.load_api_tokens_unlocked()
            .into_iter()
            .map(crate::devices::strip_secret_hash)
            .collect()
    }

    pub fn get_api_token(&self, token_id: &str) -> Option<Value> {
        if token_id.is_empty() {
            return None;
        }
        self.load_api_tokens_unlocked()
            .into_iter()
            .find(|t| t.get("id").and_then(Value::as_str) == Some(token_id))
            .map(crate::devices::strip_secret_hash)
    }

    /// direct / manager トークンの `allowed_workspaces` を差し替える（None は全ワークスペース）。
    /// 範囲の判定はリクエストのたびに保存値を読むため、使用中のトークンにもすぐ効く。
    pub fn update_api_token_workspaces(
        &self,
        token_id: &str,
        workspaces: Option<Vec<String>>,
    ) -> Result<Value, UpdateApiTokenError> {
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        let mut tokens = self.load_api_tokens_unlocked();
        let entry = tokens
            .iter_mut()
            .find(|t| !token_id.is_empty() && t.get("id").and_then(Value::as_str) == Some(token_id))
            .ok_or(UpdateApiTokenError::NotFound)?;
        let scope = entry.get("scope").and_then(Value::as_str).unwrap_or("");
        if scope != API_TOKEN_SCOPE_DIRECT && scope != API_TOKEN_SCOPE_MANAGER {
            return Err(UpdateApiTokenError::UnsupportedScope);
        }
        let Value::Object(map) = entry else {
            return Err(UpdateApiTokenError::NotFound);
        };
        match workspaces {
            Some(items) => map.insert("allowed_workspaces".to_string(), json!(items)),
            None => map.remove("allowed_workspaces"),
        };
        let updated = crate::devices::strip_secret_hash(Value::Object(map.clone()));
        self.save_api_tokens_unlocked(&tokens);
        tracing::info!("api token workspaces updated id={token_id}");
        Ok(updated)
    }

    pub fn revoke_api_token(&self, token_id: &str) -> bool {
        if token_id.is_empty() {
            return false;
        }
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        let tokens = self.load_api_tokens_unlocked();
        let before = tokens.len();
        let filtered: Vec<Value> = tokens
            .into_iter()
            .filter(|t| t.get("id").and_then(Value::as_str) != Some(token_id))
            .collect();
        if filtered.len() == before {
            return false;
        }
        self.save_api_tokens_unlocked(&filtered);
        tracing::info!("api token revoked id={token_id}");
        true
    }

    /// raw_token が、期限内の manager トークンと一致すれば、その名前を返す（last_used は更新しない）。
    pub fn manager_token_name(&self, raw_token: &str) -> Option<String> {
        if raw_token.is_empty() {
            return None;
        }
        let expected = crate::devices::hash_secret(&self.data_dir, &self.devices, raw_token);
        let now = now_epoch();
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        self.load_api_tokens_unlocked().into_iter().find_map(|t| {
            let stored = t.get("secret_hash").and_then(Value::as_str).unwrap_or("");
            let is_manager =
                t.get("scope").and_then(Value::as_str) == Some(API_TOKEN_SCOPE_MANAGER);
            let expired = t
                .get("expires_at")
                .and_then(Value::as_i64)
                .is_some_and(|expires_at| expires_at <= now);
            (is_manager && !expired && constant_time_eq(stored, &expected)).then(|| {
                t.get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string()
            })
        })
    }

    /// raw_token がどれかの api_tokens エントリと一致すれば last_used を
    /// スロットリング付きで更新して返す（secret_hash を含む生の entry）。
    /// 一致しない・`expires_at` を過ぎている場合は None（期限切れは last_used も更新しない）。
    pub fn verify_and_touch_api_token(&self, raw_token: &str) -> Option<Value> {
        if raw_token.is_empty() {
            return None;
        }
        let expected = crate::devices::hash_secret(&self.data_dir, &self.devices, raw_token);
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        let mut tokens = self.load_api_tokens_unlocked();
        let idx = tokens.iter().position(|t| {
            let stored = t.get("secret_hash").and_then(Value::as_str).unwrap_or("");
            constant_time_eq(stored, &expected)
        })?;
        let now = now_epoch();
        if tokens[idx]
            .get("expires_at")
            .and_then(Value::as_i64)
            .is_some_and(|expires_at| expires_at <= now)
        {
            return None;
        }
        let last_used = tokens[idx].get("last_used").and_then(Value::as_i64);
        if last_used.is_none_or(|t| now - t >= API_TOKEN_LAST_USED_THROTTLE_SEC) {
            if let Value::Object(ref mut entry) = tokens[idx] {
                entry.insert("last_used".to_string(), json!(now));
            }
            self.save_api_tokens_unlocked(&tokens);
        }
        Some(tokens[idx].clone())
    }
}

//
// すべてメイントークン認証（`RequireAuth`）のみを要求する。dispatch / direct scope の
// API トークン自身でこれらのエンドポイントを呼ぶことはできない
// （API トークンを受け付けるのは `POST /dispatch` と `manager.rs` だけ）。

#[derive(serde::Deserialize, Default)]
pub struct CreateApiTokenBody {
    #[serde(default)]
    pub name: String,
    /// "dispatch"（既定）、"direct"、"manager" のいずれか。
    #[serde(default)]
    pub scope: Option<String>,
    /// `max_per_day` は direct のみ、`allowed_workspaces` は direct / manager で指定できる。
    #[serde(default)]
    pub max_per_day: Option<u32>,
    #[serde(default)]
    pub allowed_workspaces: Option<Vec<String>>,
    /// 有効期限（UNIX 秒）。どのスコープでも指定でき、省略すると無期限。
    #[serde(default)]
    pub expires_at: Option<i64>,
    /// manager のみ。指定したワークスペースの `.env` へトークンを書き込み、応答にはトークンを含めない。
    #[serde(default)]
    pub env_workspace: Option<String>,
}

fn validate_expires_at(expires_at: Option<i64>) -> Result<(), crate::errors::ApiError> {
    match expires_at {
        Some(at) if at <= now_epoch() => Err(crate::errors::bad_request(
            "expires_at must be in the future",
        )),
        _ => Ok(()),
    }
}

fn clean_allowed_workspaces(items: &[String]) -> Result<Vec<String>, crate::errors::ApiError> {
    let cleaned: Vec<String> = items.iter().map(|w| w.trim().to_string()).collect();
    if cleaned.is_empty()
        || cleaned.len() > DIRECT_TOKEN_MAX_ALLOWED_WORKSPACES
        || cleaned.iter().any(String::is_empty)
    {
        return Err(crate::errors::bad_request(
            "allowed_workspaces must be a non-empty list of workspace names",
        ));
    }
    Ok(cleaned)
}

fn direct_limits_from_body(
    body: &CreateApiTokenBody,
) -> Result<DirectTokenLimits, crate::errors::ApiError> {
    let max_per_day = body.max_per_day.unwrap_or(DIRECT_TOKEN_DEFAULT_MAX_PER_DAY);
    validate_expires_at(body.expires_at)?;
    let allowed_workspaces = body
        .allowed_workspaces
        .as_deref()
        .map(clean_allowed_workspaces)
        .transpose()?;
    Ok(DirectTokenLimits {
        max_per_day,
        allowed_workspaces,
        expires_at: body.expires_at,
    })
}

pub async fn create_api_token(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    _auth: RequireAuth,
    crate::util::JsonBody(body): crate::util::JsonBody<CreateApiTokenBody>,
) -> Result<Json<Value>, crate::errors::ApiError> {
    let trimmed = body.name.trim();
    let name = if trimmed.is_empty() {
        "Unnamed token"
    } else {
        trimmed
    };
    let has_direct_limits = body.max_per_day.is_some() || body.allowed_workspaces.is_some();
    let scope = body.scope.as_deref().unwrap_or(API_TOKEN_SCOPE_DISPATCH);
    // 発行の前に書き込み先を解決する（解決できないのにトークンだけ作らない）。
    let env_dir = match body
        .env_workspace
        .as_deref()
        .map(str::trim)
        .filter(|w| !w.is_empty())
    {
        None => None,
        Some(_) if scope != API_TOKEN_SCOPE_MANAGER => {
            return Err(crate::errors::bad_request(
                "env_workspace is only valid for scope \"manager\"",
            ));
        }
        Some(workspace) => {
            Some(crate::git_utils::resolve_workspace_path(&state.config, workspace).await?)
        }
    };
    let (mut meta, raw_token) = match scope {
        API_TOKEN_SCOPE_DISPATCH if has_direct_limits => {
            return Err(crate::errors::bad_request(
                "max_per_day / allowed_workspaces are only valid for scope \"direct\"",
            ));
        }
        API_TOKEN_SCOPE_DISPATCH => {
            validate_expires_at(body.expires_at)?;
            state.auth.create_dispatch_api_token(name, body.expires_at)
        }
        API_TOKEN_SCOPE_MANAGER => {
            if body.max_per_day.is_some() || body.expires_at.is_some() {
                return Err(crate::errors::bad_request(
                    "max_per_day / expires_at are not valid for scope \"manager\"",
                ));
            }
            let limits = direct_limits_from_body(&body)?;
            state
                .auth
                .create_manager_api_token(name, limits.allowed_workspaces.as_deref())
        }
        API_TOKEN_SCOPE_DIRECT => state
            .auth
            .create_direct_api_token(name, &direct_limits_from_body(&body)?),
        other => {
            return Err(crate::errors::bad_request(format!(
                "Unknown scope: {other}"
            )));
        }
    };
    let Some(dir) = env_dir else {
        if let Value::Object(ref mut map) = meta {
            map.insert("token".to_string(), json!(raw_token));
        }
        return Ok(Json(meta));
    };
    // トークンは画面に出さず、`.env` にだけ置く。書けなかったら、使えないトークンを残さない。
    let (_, port) = state.config.resolve_bind();
    let url = format!("http://127.0.0.1:{port}");
    let entries = [
        (MANAGER_ENV_URL_KEY, url.as_str()),
        (MANAGER_ENV_TOKEN_KEY, raw_token.as_str()),
    ];
    match crate::env_file::write_env_file(&dir, &entries).await {
        Ok(path) => {
            // 案内ファイルは補助。無くても使えるので、書けなくてもトークンは失効させない。
            let guide = crate::manager::render_workspace_guide(&state.paths, &dir, &url);
            if let Err(detail) = crate::env_file::write_file_if_missing(
                &dir,
                crate::manager::WORKSPACE_GUIDE_FILE_NAME,
                &guide,
            ) {
                tracing::warn!("manager guide not written: {detail}");
            }
            if let Value::Object(ref mut map) = meta {
                map.insert(
                    "env_file".to_string(),
                    json!(crate::paths::collapse_user_path(&path)),
                );
            }
            Ok(Json(meta))
        }
        Err(detail) => {
            if let Some(id) = meta["id"].as_str() {
                state.auth.revoke_api_token(id);
            }
            Err(crate::errors::server_error(detail))
        }
    }
}

#[derive(serde::Deserialize)]
pub struct UpdateApiTokenBody {
    /// ワークスペース名のリスト。`null` は全ワークスペース。キーの省略は受け付けない。
    pub allowed_workspaces: Value,
}

/// direct / manager トークンの `allowed_workspaces` を差し替える（メイントークンのみ）。
pub async fn update_api_token(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    axum::extract::Path(token_id): axum::extract::Path<String>,
    _auth: RequireAuth,
    crate::util::JsonBody(body): crate::util::JsonBody<UpdateApiTokenBody>,
) -> Result<Json<Value>, crate::errors::ApiError> {
    let workspaces = match body.allowed_workspaces {
        Value::Null => None,
        Value::Array(items) => {
            let names: Option<Vec<String>> = items
                .iter()
                .map(|v| v.as_str().map(str::to_string))
                .collect();
            let names = names.ok_or_else(|| {
                crate::errors::bad_request("allowed_workspaces must be a list of workspace names")
            })?;
            Some(clean_allowed_workspaces(&names)?)
        }
        _ => {
            return Err(crate::errors::bad_request(
                "allowed_workspaces must be a list of workspace names or null",
            ))
        }
    };
    let updated = state
        .auth
        .update_api_token_workspaces(&token_id, workspaces)
        .map_err(|e| match e {
            UpdateApiTokenError::NotFound => crate::errors::not_found("API token not found"),
            UpdateApiTokenError::UnsupportedScope => {
                crate::errors::bad_request("Only direct and manager tokens have allowed_workspaces")
            }
        })?;
    crate::activity::log_activity(
        &state.paths.data_dir,
        None,
        "api_token_workspaces_updated",
        crate::git_helpers::activity_fields(&[
            ("token_id", updated["id"].clone()),
            ("name", updated["name"].clone()),
            ("scope", updated["scope"].clone()),
            ("allowed_workspaces", updated["allowed_workspaces"].clone()),
        ]),
    );
    Ok(Json(updated))
}

pub async fn list_api_tokens(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    _auth: RequireAuth,
) -> Json<Vec<Value>> {
    Json(state.auth.list_api_tokens())
}

pub async fn revoke_api_token(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    axum::extract::Path(token_id): axum::extract::Path<String>,
    _auth: RequireAuth,
) -> Result<Json<Value>, crate::errors::ApiError> {
    if !state.auth.revoke_api_token(&token_id) {
        return Err(crate::errors::not_found("API token not found"));
    }
    Ok(Json(json!({"ok": true})))
}

pub async fn get_auth_settings(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    _auth: RequireAuth,
) -> Json<Value> {
    Json(json!({"auth_required": !state.auth.current_token().is_empty()}))
}

#[derive(serde::Deserialize)]
pub struct AuthSettingsBody {
    pub enabled: bool,
    #[serde(default)]
    pub token: String,
}

const MAX_TOKEN_LENGTH: usize = 256;

pub async fn put_auth_settings(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    _auth: RequireAuth,
    crate::util::JsonBody(body): crate::util::JsonBody<AuthSettingsBody>,
) -> Result<Json<Value>, crate::errors::ApiError> {
    if body.token.chars().count() > MAX_TOKEN_LENGTH {
        return Err(crate::errors::ApiError::new(
            http::StatusCode::UNPROCESSABLE_ENTITY,
            format!("token must be at most {MAX_TOKEN_LENGTH} characters"),
        ));
    }
    let trimmed = body.token.trim();
    if body.enabled && trimmed.is_empty() {
        return Err(crate::errors::bad_request(
            "Token is required when authentication is enabled",
        ));
    }
    let new_token = if body.enabled { trimmed } else { "" };
    state.auth.update_token(new_token);
    Ok(Json(json!({"auth_required": !new_token.is_empty()})))
}

/// `Authorization` ヘッダから Bearer トークンを取り出す。スキームは大小文字を区別しない（`bearer` / `BEARER` も受理）。
pub fn bearer_from_headers(headers: &http::HeaderMap) -> &str {
    headers
        .get(http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .map(extract_bearer_token)
        .unwrap_or("")
}

fn extract_bearer_token(value: &str) -> &str {
    match value.split_once(' ') {
        Some((scheme, token)) if scheme.eq_ignore_ascii_case("bearer") => token,
        _ => "",
    }
}

/// 認証必須ルート用の axum 抽出子。失敗時は 401 `{"detail": "Invalid token"}`。
pub struct RequireAuth(#[allow(dead_code)] pub AuthResult);

impl axum::extract::FromRequestParts<std::sync::Arc<crate::state::AppState>> for RequireAuth {
    type Rejection = crate::errors::ApiError;

    async fn from_request_parts(
        parts: &mut http::request::Parts,
        state: &std::sync::Arc<crate::state::AppState>,
    ) -> Result<Self, Self::Rejection> {
        let bearer = bearer_from_headers(&parts.headers);
        let cookies = parse_cookies(&parts.headers);
        let result = state
            .auth
            .authenticate(bearer, Some(&cookies))
            .ok_or_else(|| crate::errors::unauthorized("Invalid token"))?;
        Ok(RequireAuth(result))
    }
}

/// WebSocket 接続用の認証チェック。
/// クエリパラメータの token・デバイス cookie のいずれかで認証できれば
/// `Some(AuthResult)`（`terminal.rs`/`status_stream.rs` の WS ハンドシェイクで使う）。
/// `status_stream.rs` は `AuthResult::device_id()` で「どの端末からの接続か」を
/// push 通知の抑制判定に使う。
pub fn verify_ws_token(
    state: &crate::state::AppState,
    token: &str,
    headers: &http::HeaderMap,
) -> Option<AuthResult> {
    let cookies = parse_cookies(headers);
    state.auth.authenticate(token, Some(&cookies))
}

/// Cookie ヘッダ文字列を key→value にパースする（値の `=` を許容）。
pub fn parse_cookies(headers: &http::HeaderMap) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for value in headers.get_all(http::header::COOKIE) {
        let Ok(s) = value.to_str() else { continue };
        for pair in s.split(';') {
            if let Some((k, v)) = pair.trim().split_once('=') {
                out.insert(k.trim().to_string(), v.trim().to_string());
            }
        }
    }
    out
}

/// `GET /auth/check`。フロントエンドの起動時セッション確認（トークン/デバイス
/// cookie のいずれかで認証できればログイン状態とみなす）。
pub async fn auth_check(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    headers: http::HeaderMap,
) -> Result<Response, crate::errors::ApiError> {
    let bearer = bearer_from_headers(&headers);
    let cookies = parse_cookies(&headers);
    let result = state
        .auth
        .authenticate(bearer, Some(&cookies))
        .ok_or_else(|| crate::errors::unauthorized("Invalid token"))?;

    let (auth_method, device) = match result.kind {
        AuthKind::Device => {
            let device_id = result.device_id().unwrap_or("");
            let device = crate::devices::get_device(&state.paths.data_dir, device_id);
            ("device", device)
        }
        AuthKind::Main => ("token", None),
        AuthKind::Disabled => ("disabled", None),
    };

    let commit_date = crate::system::get_app_commit_date(&state.paths.project_root).await;
    let response = Json(json!({
        "status": "ok",
        "hostname": crate::system_info::hostname(),
        "commit_date": commit_date,
        "auth_method": auth_method,
        "device": device,
    }))
    .into_response();
    Ok(response)
}

/// `POST /auth/logout`。device cookie は HttpOnly なのでサーバ側でクリアする。
/// 現在の device は revoke して端末を確実にログアウトさせる（トークンを
/// 知っていれば再登録できる）。
pub async fn auth_logout(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    headers: http::HeaderMap,
) -> Response {
    let cookies = parse_cookies(&headers);
    if let Some(device_id) = cookies.get(COOKIE_DEVICE_ID).filter(|id| !id.is_empty()) {
        crate::devices::revoke_device(&state.paths.data_dir, state.auth.devices(), device_id);
    }
    let mut response = Json(json!({"ok": true})).into_response();
    crate::devices::clear_device_cookies(response.headers_mut());
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::json_store::save_json_file;
    use hmac::{Hmac, KeyInit, Mac};
    use serde_json::json;
    use sha2::Sha256;

    type HmacSha256 = Hmac<Sha256>;

    fn setup(dir: &tempfile::TempDir, token: &str) -> Auth {
        save_json_file(&dir.path().join("auth.json"), &json!({"token": token})).unwrap();
        Auth::new(dir.path().to_path_buf())
    }

    #[test]
    fn no_token_means_disabled() {
        let dir = tempfile::tempdir().unwrap();
        let auth = Auth::new(dir.path().to_path_buf());
        let r = auth.authenticate("", None).unwrap();
        assert_eq!(r.kind, AuthKind::Disabled);
    }

    #[test]
    fn main_token_matches_constant_time() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "secret-token");
        let r = auth.authenticate("secret-token", None).unwrap();
        assert_eq!(r.kind, AuthKind::Main);
        assert!(auth.authenticate("wrong", None).is_none());
        assert!(auth.authenticate("", None).is_none());
    }

    #[test]
    fn numeric_token_is_coerced_not_treated_as_disabled() {
        // auth.json の token が数値でも、truthy な値は有効なトークンとして扱う（認証全体が無効化される回帰の防止）。
        let dir = tempfile::tempdir().unwrap();
        save_json_file(&dir.path().join("auth.json"), &json!({"token": 123})).unwrap();
        let auth = Auth::new(dir.path().to_path_buf());
        let r = auth.authenticate("123", None).unwrap();
        assert_eq!(r.kind, AuthKind::Main);
        // 無関係な bearer や空文字では通らない（無認証化していないことの確認）。
        assert!(auth.authenticate("", None).is_none());
        assert!(auth.authenticate("wrong", None).is_none());
    }

    #[test]
    fn corrupt_reload_keeps_last_known_good_token() {
        // 一度でも正常ロード済みなら、稼働中に auth.json が壊れても空トークン（認証無効化）へ落とさない。
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "good-token");
        assert!(auth.authenticate("good-token", None).is_some());

        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.path().join("auth.json"), b"{not valid json").unwrap();
        let r = auth.authenticate("good-token", None).unwrap();
        assert_eq!(r.kind, AuthKind::Main);
        // 空 bearer では通らない（無認証化していないことの確認）。
        assert!(auth.authenticate("", None).is_none());

        // ファイルが正しい内容に戻れば追従する。
        std::thread::sleep(std::time::Duration::from_millis(20));
        save_json_file(
            &dir.path().join("auth.json"),
            &json!({"token": "rotated-token"}),
        )
        .unwrap();
        assert!(auth.authenticate("good-token", None).is_none());
        assert!(auth.authenticate("rotated-token", None).is_some());
    }

    #[test]
    fn first_load_failure_falls_back_to_disabled_like_missing_file() {
        // 一度も正常ロードしていない起動直後の失敗は、ファイル不在時と同じ「無効化」扱い。
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("auth.json"), b"{not valid json").unwrap();
        let auth = Auth::new(dir.path().to_path_buf());
        let r = auth.authenticate("", None).unwrap();
        assert_eq!(r.kind, AuthKind::Disabled);
    }

    #[test]
    fn bearer_scheme_is_case_insensitive() {
        assert_eq!(extract_bearer_token("Bearer tkn"), "tkn");
        assert_eq!(extract_bearer_token("bearer tkn"), "tkn");
        assert_eq!(extract_bearer_token("BEARER tkn"), "tkn");
        assert_eq!(extract_bearer_token("BeArEr tkn"), "tkn");
        assert_eq!(extract_bearer_token("Basic tkn"), "");
        assert_eq!(extract_bearer_token("tkn"), "");
        assert_eq!(extract_bearer_token(""), "");
    }

    #[test]
    fn zero_token_is_falsy_and_disables_auth() {
        // 0 のような falsy な数値は "" 扱いになる（token 未設定と同じ）。
        let dir = tempfile::tempdir().unwrap();
        save_json_file(&dir.path().join("auth.json"), &json!({"token": 0})).unwrap();
        let auth = Auth::new(dir.path().to_path_buf());
        let r = auth.authenticate("", None).unwrap();
        assert_eq!(r.kind, AuthKind::Disabled);
    }

    #[test]
    fn token_rotation_is_picked_up_without_reload() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "old-token");
        assert!(auth.authenticate("old-token", None).is_some());
        // 別プロセスによるローテーションを模す
        std::thread::sleep(std::time::Duration::from_millis(20));
        save_json_file(
            &dir.path().join("auth.json"),
            &json!({"token": "new-token"}),
        )
        .unwrap();
        assert!(auth.authenticate("old-token", None).is_none());
        assert!(auth.authenticate("new-token", None).is_some());
    }

    #[test]
    fn device_cookie_auth_matches_python_hash() {
        let dir = tempfile::tempdir().unwrap();
        // Python 側の _load_or_create_server_key / _hash_secret を再現
        let key: Vec<u8> = (0u8..32).collect();
        std::fs::write(dir.path().join("server_key"), &key).unwrap();
        let raw_secret = "device-raw-secret";
        let mut mac = HmacSha256::new_from_slice(&key).unwrap();
        mac.update(raw_secret.as_bytes());
        let hash: String = mac
            .finalize()
            .into_bytes()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        save_json_file(
            &dir.path().join("devices.json"),
            &json!({"devices": [{"id": "dev_1", "secret_hash": hash, "last_seen_at": 0}]}),
        )
        .unwrap();
        let auth = setup(&dir, "main-token");

        let mut cookies = HashMap::new();
        cookies.insert(COOKIE_DEVICE_ID.to_string(), "dev_1".to_string());
        cookies.insert(COOKIE_DEVICE_SECRET.to_string(), raw_secret.to_string());
        let r = auth.authenticate("", Some(&cookies)).unwrap();
        assert_eq!(r.kind, AuthKind::Device);
        assert_eq!(r.label, "device:dev_1");

        cookies.insert(COOKIE_DEVICE_SECRET.to_string(), "wrong".to_string());
        assert!(auth.authenticate("", Some(&cookies)).is_none());
    }

    #[test]
    fn parse_cookies_basic() {
        let mut headers = http::HeaderMap::new();
        headers.insert(
            http::header::COOKIE,
            "any_console_device=dev_1; any_console_secret=a=b"
                .parse()
                .unwrap(),
        );
        let c = parse_cookies(&headers);
        assert_eq!(c["any_console_device"], "dev_1");
        assert_eq!(c["any_console_secret"], "a=b");
    }

    #[test]
    fn update_token_rotates_and_is_immediately_effective() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "old-token");
        assert!(auth.authenticate("old-token", None).is_some());
        auth.update_token("new-token");
        assert!(auth.authenticate("old-token", None).is_none());
        assert!(auth.authenticate("new-token", None).is_some());
    }

    #[test]
    fn update_token_preserves_other_auth_json_fields() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "old-token");
        auth.create_api_token("ci token", API_TOKEN_SCOPE_DISPATCH);
        auth.update_token("new-token");
        assert_eq!(
            auth.list_api_tokens().len(),
            1,
            "rotating token must not drop api_tokens"
        );
    }

    #[test]
    fn create_api_token_persists_and_verifies() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth.create_api_token("CI", API_TOKEN_SCOPE_DISPATCH);
        assert!(meta.get("secret_hash").is_none());
        assert_eq!(meta["scope"], API_TOKEN_SCOPE_DISPATCH);
        let token_id = meta["id"].as_str().unwrap().to_string();
        assert!(token_id.starts_with("tok_"));

        let entry = auth
            .verify_and_touch_api_token(&raw)
            .expect("raw token verifies");
        assert_eq!(entry["id"], token_id);
        assert!(auth.verify_and_touch_api_token("wrong").is_none());
        assert!(auth.verify_and_touch_api_token("").is_none());
    }

    #[test]
    fn create_api_token_blank_name_and_truncation() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, _) = auth.create_api_token("   ", API_TOKEN_SCOPE_DISPATCH);
        assert_eq!(meta["name"], "Unnamed token");

        let long_name = "n".repeat(API_TOKEN_MAX_NAME_LEN + 20);
        let (meta2, _) = auth.create_api_token(&long_name, API_TOKEN_SCOPE_DISPATCH);
        assert_eq!(
            meta2["name"].as_str().unwrap().len(),
            API_TOKEN_MAX_NAME_LEN
        );
    }

    #[test]
    fn list_and_get_api_tokens_strip_secret_hash() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta_a, _) = auth.create_api_token("a", API_TOKEN_SCOPE_DISPATCH);
        auth.create_api_token("b", API_TOKEN_SCOPE_DISPATCH);
        let all = auth.list_api_tokens();
        assert_eq!(all.len(), 2);
        for t in &all {
            assert!(t.get("secret_hash").is_none());
        }
        let id_a = meta_a["id"].as_str().unwrap();
        let fetched = auth.get_api_token(id_a).unwrap();
        assert!(fetched.get("secret_hash").is_none());
        assert_eq!(fetched["id"], id_a);
        assert!(auth.get_api_token("").is_none());
        assert!(auth.get_api_token("tok_missing").is_none());
    }

    #[test]
    fn revoke_api_token_removes_entry_and_reports_missing() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, _) = auth.create_api_token("a", API_TOKEN_SCOPE_DISPATCH);
        let id = meta["id"].as_str().unwrap().to_string();
        assert!(auth.revoke_api_token(&id));
        assert!(auth.get_api_token(&id).is_none());
        assert!(!auth.revoke_api_token(&id));
        assert!(!auth.revoke_api_token(""));
    }

    #[test]
    fn verify_api_token_throttles_last_used_update() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth.create_api_token("a", API_TOKEN_SCOPE_DISPATCH);
        assert_eq!(
            meta["last_used"],
            Value::Null,
            "unused token starts with no last_used"
        );

        let first = auth.verify_and_touch_api_token(&raw).unwrap();
        assert!(first["last_used"].is_i64(), "first verify stamps last_used");
        let second = auth.verify_and_touch_api_token(&raw).unwrap();
        // 直後の再検証は throttle 内なので last_used は変わらない。
        assert_eq!(first["last_used"], second["last_used"]);
    }

    #[test]
    fn manager_token_has_no_daily_limit_and_no_expiry() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let workspaces = vec!["proj".to_string()];
        let (meta, raw) = auth.create_manager_api_token("boss", Some(&workspaces));
        assert_eq!(meta["scope"], API_TOKEN_SCOPE_MANAGER);
        assert!(meta.get("expires_at").is_none());
        let entry = auth.verify_and_touch_api_token(&raw).unwrap();
        let stored = DirectTokenLimits::from_entry(&entry);
        assert_eq!(stored.max_per_day, DIRECT_TOKEN_UNLIMITED_PER_DAY);
        assert_eq!(stored.allowed_workspaces, Some(workspaces));
        assert_eq!(stored.expires_at, None);
    }

    #[test]
    fn legacy_orchestrator_scope_is_renamed_to_manager_on_startup() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("auth.json"),
            r#"{"token":"main","api_tokens":[{"id":"tok_1","name":"boss","scope":"orchestrator","secret_hash":"h"},{"id":"tok_2","name":"cron","scope":"direct","secret_hash":"i"}]}"#,
        )
        .unwrap();
        let auth = Auth::new(dir.path().to_path_buf());
        let scopes: Vec<String> = auth
            .list_api_tokens()
            .iter()
            .map(|t| t["scope"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(scopes, vec!["manager", "direct"]);
    }

    #[test]
    fn manager_token_name_matches_only_live_manager_tokens() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth.create_manager_api_token("boss", None);
        let (_, direct_raw) = auth.create_direct_api_token("cron", &DirectTokenLimits::default());
        assert_eq!(auth.manager_token_name(&raw).as_deref(), Some("boss"));
        assert_eq!(auth.manager_token_name(&direct_raw), None);
        assert_eq!(auth.manager_token_name(""), None);
        assert_eq!(auth.manager_token_name("unknown"), None);
        assert!(auth.revoke_api_token(meta["id"].as_str().unwrap()));
        assert_eq!(auth.manager_token_name(&raw), None);
    }

    #[test]
    fn direct_token_stores_limits_and_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth.create_direct_api_token("cron", &DirectTokenLimits::default());
        assert_eq!(meta["scope"], API_TOKEN_SCOPE_DIRECT);
        assert_eq!(meta["max_per_day"], DIRECT_TOKEN_DEFAULT_MAX_PER_DAY);
        assert!(meta.get("allowed_workspaces").is_none());
        assert!(meta.get("expires_at").is_none());
        assert!(meta.get("secret_hash").is_none());

        let entry = auth.verify_and_touch_api_token(&raw).unwrap();
        assert_eq!(
            DirectTokenLimits::from_entry(&entry),
            DirectTokenLimits::default()
        );

        let limits = DirectTokenLimits {
            max_per_day: 3,
            allowed_workspaces: Some(vec!["proj".to_string()]),
            expires_at: Some(now_epoch() + 3600),
        };
        let (_meta, raw2) = auth.create_direct_api_token("limited", &limits);
        let entry2 = auth.verify_and_touch_api_token(&raw2).unwrap();
        assert_eq!(DirectTokenLimits::from_entry(&entry2), limits);
    }

    #[test]
    fn direct_token_from_entry_defaults_when_fields_are_missing_or_invalid() {
        let legacy = json!({"id": "tok_x", "scope": "dispatch"});
        assert_eq!(
            DirectTokenLimits::from_entry(&legacy),
            DirectTokenLimits::default()
        );
        let unlimited = json!({"max_per_day": 0});
        assert_eq!(
            DirectTokenLimits::from_entry(&unlimited).max_per_day,
            DIRECT_TOKEN_UNLIMITED_PER_DAY
        );
    }

    #[test]
    fn expired_api_token_does_not_verify_and_is_not_touched() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let limits = DirectTokenLimits {
            expires_at: Some(now_epoch() - 1),
            ..Default::default()
        };
        let (meta, raw) = auth.create_direct_api_token("old", &limits);
        assert!(auth.verify_and_touch_api_token(&raw).is_none());
        let stored = auth.get_api_token(meta["id"].as_str().unwrap()).unwrap();
        assert_eq!(stored["last_used"], Value::Null);
    }

    #[test]
    fn direct_token_can_be_revoked() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth.create_direct_api_token("cron", &DirectTokenLimits::default());
        assert!(auth.verify_and_touch_api_token(&raw).is_some());
        assert!(auth.revoke_api_token(meta["id"].as_str().unwrap()));
        assert!(auth.verify_and_touch_api_token(&raw).is_none());
    }

    #[test]
    fn dispatch_token_is_unchanged_by_direct_limits() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth.create_api_token("ci", API_TOKEN_SCOPE_DISPATCH);
        for field in ["max_per_day", "allowed_workspaces", "expires_at"] {
            assert!(meta.get(field).is_none(), "{field}");
        }
        assert!(auth.verify_and_touch_api_token(&raw).is_some());
    }

    #[test]
    fn issuing_a_direct_token_validates_the_limits() {
        let ok = CreateApiTokenBody {
            scope: Some("direct".to_string()),
            max_per_day: Some(5),
            allowed_workspaces: Some(vec![" proj ".to_string()]),
            expires_at: Some(now_epoch() + 60),
            ..Default::default()
        };
        let limits = direct_limits_from_body(&ok).unwrap();
        assert_eq!(limits.allowed_workspaces, Some(vec!["proj".to_string()]));

        let unlimited = CreateApiTokenBody {
            max_per_day: Some(0),
            ..Default::default()
        };
        assert_eq!(
            direct_limits_from_body(&unlimited).unwrap().max_per_day,
            DIRECT_TOKEN_UNLIMITED_PER_DAY
        );
        let past = CreateApiTokenBody {
            expires_at: Some(now_epoch() - 1),
            ..Default::default()
        };
        assert!(direct_limits_from_body(&past).is_err());
        for bad in [vec![], vec!["".to_string()]] {
            let body = CreateApiTokenBody {
                allowed_workspaces: Some(bad),
                ..Default::default()
            };
            assert!(direct_limits_from_body(&body).is_err());
        }
        assert_eq!(
            direct_limits_from_body(&CreateApiTokenBody::default()).unwrap(),
            DirectTokenLimits::default()
        );
    }

    #[test]
    fn dispatch_token_can_expire() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth.create_dispatch_api_token("ci", Some(now_epoch() + 3600));
        assert_eq!(meta["scope"], API_TOKEN_SCOPE_DISPATCH);
        assert!(meta["expires_at"].is_i64());
        assert!(auth.verify_and_touch_api_token(&raw).is_some());

        let (_meta, expired) = auth.create_dispatch_api_token("old", Some(now_epoch() - 1));
        assert!(auth.verify_and_touch_api_token(&expired).is_none());

        let (meta, _raw) = auth.create_dispatch_api_token("forever", None);
        assert!(meta.get("expires_at").is_none());
    }

    #[test]
    fn validate_expires_at_rejects_only_past_values() {
        assert!(validate_expires_at(None).is_ok());
        assert!(validate_expires_at(Some(now_epoch() + 60)).is_ok());
        assert!(validate_expires_at(Some(now_epoch() - 1)).is_err());
    }
}

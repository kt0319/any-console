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
/// （ADR 27 / ADR 34）。
pub const API_TOKEN_SCOPE_DISPATCH: &str = "dispatch";
pub const API_TOKEN_SCOPE_DIRECT: &str = "direct";
pub const DIRECT_TOKEN_DEFAULT_MAX_PER_DAY: u32 = 10;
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
}

fn invalid_auth_file(reason: impl Into<String>) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, reason.into())
}

/// auth.json を読む。ファイルが無ければ `None`、読めない・JSON のオブジェクトでなければエラー。
fn read_auth_file(path: &Path) -> std::io::Result<Option<Map<String, Value>>> {
    use std::io::ErrorKind;
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
            return Ok(None)
        }
        Err(e) => return Err(e),
    };
    match serde_json::from_str(&text) {
        Ok(Value::Object(data)) => Ok(Some(data)),
        Ok(_) => Err(invalid_auth_file("not a JSON object")),
        Err(e) => Err(invalid_auth_file(format!("invalid JSON: {e}"))),
    }
}

/// メイントークンを取り出す。空文字は、画面で認証を切ったときに保存される値。
/// 項目ごと無いのは切ったのか壊れたのか区別できないため、認証オフとは扱わずエラーにする。
fn main_token_from(data: &Map<String, Value>) -> std::io::Result<String> {
    data.get("token").map(coerce_truthy_str).ok_or_else(|| {
        invalid_auth_file(
            "no \"token\" entry; add your token, or \"\" if authentication is off on purpose",
        )
    })
}

#[derive(Debug)]
pub enum UpdateApiTokenError {
    NotFound,
    UnsupportedScope,
    NotSaved(std::io::Error),
}

/// direct スコープのトークンの制限。未指定フィールドの既定値は `Default`。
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
    /// （auth.json 不在 or 空のトークンが保存されている）。
    cache: std::sync::Mutex<TokenCache>,
    /// devices.json の排他制御（`devices.rs` の関数群と共有する）。
    devices: crate::devices::DevicesState,
    /// auth.json への書き込み（メイントークンのローテーション・api_tokens の
    /// auth.json への書き込み（ローテーション・api_tokens の create/revoke/last_used 更新）を直列化する。
    auth_file_lock: std::sync::Mutex<()>,
}

impl Auth {
    /// auth.json が壊れていて、認証が必要かどうか分からなければエラーにする
    /// （空トークン = 認証無効として起動しないため）。
    pub fn new(data_dir: PathBuf) -> std::io::Result<Self> {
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
        if !auth.disable_auth {
            let loaded = auth.load_main_token().map_err(|e| {
                std::io::Error::new(
                    e.kind(),
                    format!(
                        "{path} is broken ({e}). any-console stops here, because it would otherwise run without authentication. \
                         Repair the file or restore it from a backup. If you cannot, move it aside (mv '{path}' '{path}.broken') \
                         and run './any-console setup' to create a new token: signed-in devices stay signed in, but API tokens must be created again. \
                         Do not start the service while the file is missing: it would run without authentication.",
                        path = auth.auth_file_path().display()
                    ),
                )
            })?;
            *auth.cache.lock().expect("auth cache lock poisoned") = loaded.unwrap_or_default();
        }
        auth.remove_retired_manager_tokens();
        Ok(auth)
    }

    /// 廃止した管理トークン（旧名 "orchestrator" を含む）を、起動時に auth.json から取り除く。
    fn remove_retired_manager_tokens(&self) {
        const RETIRED_SCOPES: [&str; 2] = ["manager", "orchestrator"];
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        let tokens = self.load_api_tokens();
        let kept: Vec<Value> = tokens
            .iter()
            .filter(|t| {
                !t.get("scope")
                    .and_then(Value::as_str)
                    .is_some_and(|scope| RETIRED_SCOPES.contains(&scope))
            })
            .cloned()
            .collect();
        let removed = tokens.len() - kept.len();
        if removed > 0 {
            match self.save_api_tokens_unlocked(&kept) {
                Ok(()) => tracing::info!("removed retired manager api tokens count={removed}"),
                Err(e) => tracing::warn!("auth.json write failed: {e}"),
            }
        }
    }

    /// 現在のメイントークン。auth.json の mtime を毎回 stat し、変化時のみ再読込する。
    ///
    /// 稼働中に消えた・壊れたときは、直前のトークンを維持する
    /// （空トークン = 認証無効化に倒れ、全ルートが無認証になるのを防ぐ）。
    pub(crate) fn current_token(&self) -> String {
        if self.disable_auth {
            return String::new();
        }
        let mut cache = self.cache.lock().expect("auth cache lock poisoned");
        if cache.mtime != self.auth_file_mtime() {
            let problem = match self.load_main_token() {
                Ok(Some(loaded)) => {
                    *cache = loaded;
                    None
                }
                Ok(None) => Some("file not found".to_string()),
                Err(e) => Some(e.to_string()),
            };
            if let Some(problem) = problem {
                tracing::warn!(
                    "auth.json の再読込に失敗したため直前のトークンを維持します: {problem}"
                );
            }
        }
        cache.token.clone()
    }

    fn auth_file_mtime(&self) -> Option<std::time::SystemTime> {
        std::fs::metadata(self.auth_file_path())
            .and_then(|m| m.modified())
            .ok()
    }

    /// auth.json のメイントークンを読む。ファイルが無ければ `None`。
    fn load_main_token(&self) -> std::io::Result<Option<TokenCache>> {
        // 読んだ後の書き換えを次回検出できるよう、mtime は内容より先に取る。
        let mtime = self.auth_file_mtime();
        read_auth_file(&self.auth_file_path())?
            .map(|data| main_token_from(&data).map(|token| TokenCache { token, mtime }))
            .transpose()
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

    /// auth.json の1項目だけを差し替えて保存する（他の項目は保持）。
    /// 今のファイルが壊れていれば、直せば戻る中身を消さないよう、上書きせずエラーを返す。
    fn save_auth_field_unlocked(&self, key: &str, value: Value) -> std::io::Result<()> {
        let path = self.auth_file_path();
        let mut data = read_auth_file(&path)?.unwrap_or_default();
        data.insert(key.to_string(), value);
        // `token` の無いファイルは次の起動で断られるため、いま有効な値を補う。環境変数で認証を
        // 切っているときは、保存済みのトークンが分からないので補わない。
        if !self.disable_auth && !data.contains_key("token") {
            let cache = self.cache.lock().expect("auth cache lock poisoned");
            data.insert("token".to_string(), json!(cache.token));
        }
        crate::json_store::save_json_file(&path, &Value::Object(data))
    }

    /// メイントークンをローテーションする（`api_tokens` 等の他フィールドは保持）。
    /// `current_token()` のキャッシュも即座に更新するので、直後のリクエストから
    /// 新トークンが有効になる（mtime の解像度待ちをしない）。
    ///
    /// ファイルへ保存できなければ `Err` を返し、このプロセスでも前のトークンのままにする
    /// （再起動の前後で有効なトークンが変わらないようにするため）。
    pub fn update_token(&self, new_token: &str) -> std::io::Result<()> {
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        self.save_auth_field_unlocked("token", json!(new_token))?;
        *self.cache.lock().expect("auth cache lock poisoned") = TokenCache {
            token: new_token.to_string(),
            mtime: self.auth_file_mtime(),
        };
        Ok(())
    }

    fn read_api_tokens(&self) -> std::io::Result<Vec<Value>> {
        let mut data = read_auth_file(&self.auth_file_path())?.unwrap_or_default();
        Ok(crate::json_store::section_as_array(
            data.remove("api_tokens"),
        ))
    }

    /// 読めないときは空（どの API トークンも通さない）。書き戻す処理は `read_api_tokens` を使う。
    fn load_api_tokens(&self) -> Vec<Value> {
        self.read_api_tokens().unwrap_or_else(|e| {
            tracing::warn!("auth.json read failed: {e}");
            Vec::new()
        })
    }

    fn save_api_tokens_unlocked(&self, tokens: &[Value]) -> std::io::Result<()> {
        self.save_auth_field_unlocked("api_tokens", Value::Array(tokens.to_vec()))
    }

    /// 新規スコープ付き API トークンを発行する。
    /// (secret_hash を除いたメタデータ, raw トークン) を返す。raw トークンは
    /// ここでしか取得できず、サーバには devices.json と同じ HMAC-SHA256 ハッシュ
    /// （data/server_key）のみを保存する。保存できなければ `Err`（トークンは使えない）。
    pub fn create_api_token(&self, name: &str, scope: &str) -> std::io::Result<(Value, String)> {
        self.insert_api_token(name, scope, Map::new())
    }

    /// dispatch スコープのトークンを発行する。`expires_at`（任意）を過ぎると認証できない。
    pub fn create_dispatch_api_token(
        &self,
        name: &str,
        expires_at: Option<i64>,
    ) -> std::io::Result<(Value, String)> {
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
    ) -> std::io::Result<(Value, String)> {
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

    fn insert_api_token(
        &self,
        name: &str,
        scope: &str,
        extra: Map<String, Value>,
    ) -> std::io::Result<(Value, String)> {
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
            let mut tokens = self.read_api_tokens()?;
            tokens.push(entry.clone());
            self.save_api_tokens_unlocked(&tokens)?;
        }
        tracing::info!("api token created id={token_id} name={display_name} scope={scope}");
        Ok((crate::devices::strip_secret_hash(entry), raw_token))
    }

    /// secret_hash を除いた一覧を返す（UI 表示用）。
    pub fn list_api_tokens(&self) -> Vec<Value> {
        self.load_api_tokens()
            .into_iter()
            .map(crate::devices::strip_secret_hash)
            .collect()
    }

    pub fn get_api_token(&self, token_id: &str) -> Option<Value> {
        if token_id.is_empty() {
            return None;
        }
        self.load_api_tokens()
            .into_iter()
            .find(|t| t.get("id").and_then(Value::as_str) == Some(token_id))
            .map(crate::devices::strip_secret_hash)
    }

    /// direct トークンの `allowed_workspaces` を差し替える（None は全ワークスペース）。
    /// 範囲の判定はリクエストのたびに保存値を読むため、使用中のトークンにもすぐ効く。
    pub fn update_api_token_workspaces(
        &self,
        token_id: &str,
        workspaces: Option<Vec<String>>,
    ) -> Result<Value, UpdateApiTokenError> {
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        let mut tokens = self
            .read_api_tokens()
            .map_err(UpdateApiTokenError::NotSaved)?;
        let entry = tokens
            .iter_mut()
            .find(|t| !token_id.is_empty() && t.get("id").and_then(Value::as_str) == Some(token_id))
            .ok_or(UpdateApiTokenError::NotFound)?;
        let scope = entry.get("scope").and_then(Value::as_str).unwrap_or("");
        if scope != API_TOKEN_SCOPE_DIRECT {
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
        self.save_api_tokens_unlocked(&tokens)
            .map_err(UpdateApiTokenError::NotSaved)?;
        tracing::info!("api token workspaces updated id={token_id}");
        Ok(updated)
    }

    /// 該当するトークンが無ければ `Ok(false)`。`Err` のときは失効していない。
    pub fn revoke_api_token(&self, token_id: &str) -> std::io::Result<bool> {
        if token_id.is_empty() {
            return Ok(false);
        }
        let _guard = self.auth_file_lock.lock().expect("auth_file lock poisoned");
        let tokens = self.read_api_tokens()?;
        let before = tokens.len();
        let filtered: Vec<Value> = tokens
            .into_iter()
            .filter(|t| t.get("id").and_then(Value::as_str) != Some(token_id))
            .collect();
        if filtered.len() == before {
            return Ok(false);
        }
        self.save_api_tokens_unlocked(&filtered)?;
        tracing::info!("api token revoked id={token_id}");
        Ok(true)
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
        let mut tokens = self.load_api_tokens();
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
            // last_used は表示用なので、保存できなくても認証は通す。
            if let Err(e) = self.save_api_tokens_unlocked(&tokens) {
                tracing::warn!("auth.json write failed: {e}");
            }
        }
        Some(tokens[idx].clone())
    }
}

//
// すべてメイントークン認証（`RequireAuth`）のみを要求する。dispatch / direct scope の
// API トークン自身でこれらのエンドポイントを呼ぶことはできない
// （API トークンを受け付けるのは `POST /dispatch` だけ）。

#[derive(serde::Deserialize, Default)]
pub struct CreateApiTokenBody {
    #[serde(default)]
    pub name: String,
    /// "dispatch"（既定）、"direct" のいずれか。
    #[serde(default)]
    pub scope: Option<String>,
    /// `max_per_day` と `allowed_workspaces` は direct のみ。
    #[serde(default)]
    pub max_per_day: Option<u32>,
    #[serde(default)]
    pub allowed_workspaces: Option<Vec<String>>,
    /// 有効期限（UNIX 秒）。どのスコープでも指定でき、省略すると無期限。
    #[serde(default)]
    pub expires_at: Option<i64>,
}

fn auth_file_not_saved(e: std::io::Error) -> crate::errors::ApiError {
    tracing::warn!("auth.json write failed: {e}");
    crate::errors::server_error(format!(
        "Nothing was changed: data/auth.json could not be updated ({e})"
    ))
    .with_code("auth.fileNotSaved", json!({"reason": e.to_string()}))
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
        API_TOKEN_SCOPE_DIRECT => state
            .auth
            .create_direct_api_token(name, &direct_limits_from_body(&body)?),
        other => {
            return Err(crate::errors::bad_request(format!(
                "Unknown scope: {other}"
            )));
        }
    }
    .map_err(auth_file_not_saved)?;
    if let Value::Object(ref mut map) = meta {
        map.insert("token".to_string(), json!(raw_token));
    }
    Ok(Json(meta))
}

#[derive(serde::Deserialize)]
pub struct UpdateApiTokenBody {
    /// ワークスペース名のリスト。`null` は全ワークスペース。キーの省略は受け付けない。
    pub allowed_workspaces: Value,
}

/// direct トークンの `allowed_workspaces` を差し替える（メイントークンのみ）。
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
                crate::errors::bad_request("Only direct tokens have allowed_workspaces")
            }
            UpdateApiTokenError::NotSaved(e) => auth_file_not_saved(e),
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
    if !state
        .auth
        .revoke_api_token(&token_id)
        .map_err(auth_file_not_saved)?
    {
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
    state
        .auth
        .update_token(new_token)
        .map_err(auth_file_not_saved)?;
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
        Auth::new(dir.path().to_path_buf()).unwrap()
    }

    #[test]
    fn no_token_means_disabled() {
        let dir = tempfile::tempdir().unwrap();
        let auth = Auth::new(dir.path().to_path_buf()).unwrap();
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
        let auth = Auth::new(dir.path().to_path_buf()).unwrap();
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
    fn broken_auth_file_is_an_error_not_disabled_auth() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("auth.json");
        for broken in [
            &b""[..],
            b"{\n  \"token\": \"tok",
            b"[]",
            b"{\"api_tokens\": []}",
            b"\xff\xfe",
        ] {
            std::fs::write(&path, broken).unwrap();
            let Err(e) = Auth::new(dir.path().to_path_buf()) else {
                panic!("must not start: {broken:?}");
            };
            let message = e.to_string();
            assert!(message.contains(path.to_str().unwrap()), "{message}");
            assert!(message.contains("./any-console setup"), "{message}");
            assert_eq!(std::fs::read(&path).unwrap(), broken);
        }
    }

    #[test]
    fn explicitly_empty_token_keeps_auth_disabled() {
        let dir = tempfile::tempdir().unwrap();
        setup(&dir, "secret").update_token("").unwrap();
        let auth = Auth::new(dir.path().to_path_buf()).unwrap();
        assert_eq!(
            auth.authenticate("", None).unwrap().kind,
            AuthKind::Disabled
        );
    }

    #[test]
    fn saving_does_not_overwrite_a_file_that_broke_while_running() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "good-token");
        let (meta, _) = auth
            .create_api_token("a", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
        let path = dir.path().join("auth.json");
        let text = std::fs::read_to_string(&path).unwrap();
        let broken = &text[..text.len() - 5];
        std::fs::write(&path, broken).unwrap();

        assert!(auth.update_token("new-token").is_err());
        assert!(auth
            .create_api_token("b", API_TOKEN_SCOPE_DISPATCH)
            .is_err());
        assert!(auth.revoke_api_token(meta["id"].as_str().unwrap()).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), broken);
        assert!(auth.authenticate("good-token", None).is_some());
        assert!(auth.authenticate("", None).is_none());
    }

    #[test]
    fn file_without_a_token_entry_does_not_disable_auth_while_running() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "good-token");
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(dir.path().join("auth.json"), r#"{"api_tokens": []}"#).unwrap();
        assert!(auth.authenticate("", None).is_none());
        assert!(auth.authenticate("good-token", None).is_some());
    }

    #[test]
    fn creating_an_api_token_keeps_the_main_token_when_the_file_was_deleted() {
        // `token` の無いファイルを自分で作ると、次に読んだときに認証の状態が分からなくなる。
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "good-token");
        std::fs::remove_file(dir.path().join("auth.json")).unwrap();
        auth.create_api_token("a", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
        let reopened = Auth::new(dir.path().to_path_buf()).unwrap();
        assert!(reopened.authenticate("", None).is_none());
        assert!(reopened.authenticate("good-token", None).is_some());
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
        let auth = Auth::new(dir.path().to_path_buf()).unwrap();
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
        auth.update_token("new-token").unwrap();
        assert!(auth.authenticate("old-token", None).is_none());
        assert!(auth.authenticate("new-token", None).is_some());
    }

    #[test]
    fn update_token_keeps_the_previous_token_when_it_cannot_be_saved() {
        let dir = tempfile::tempdir().unwrap();
        let data_dir = dir.path().join("data");
        save_json_file(&data_dir.join("auth.json"), &json!({"token": "old-token"})).unwrap();
        let auth = Auth::new(data_dir.clone()).unwrap();
        // ディレクトリの場所にファイルを置き、保存だけを失敗させる（root でも失敗する）。
        std::fs::remove_dir_all(&data_dir).unwrap();
        std::fs::write(&data_dir, "").unwrap();
        for new_token in ["new-token", ""] {
            assert!(auth.update_token(new_token).is_err());
            assert!(auth.authenticate("old-token", None).is_some());
            assert!(auth.authenticate(new_token, None).is_none());
        }
    }

    #[test]
    fn update_token_preserves_other_auth_json_fields() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "old-token");
        auth.create_api_token("ci token", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
        auth.update_token("new-token").unwrap();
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
        let (meta, raw) = auth
            .create_api_token("CI", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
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
        let (meta, _) = auth
            .create_api_token("   ", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
        assert_eq!(meta["name"], "Unnamed token");

        let long_name = "n".repeat(API_TOKEN_MAX_NAME_LEN + 20);
        let (meta2, _) = auth
            .create_api_token(&long_name, API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
        assert_eq!(
            meta2["name"].as_str().unwrap().len(),
            API_TOKEN_MAX_NAME_LEN
        );
    }

    #[test]
    fn list_and_get_api_tokens_strip_secret_hash() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta_a, _) = auth
            .create_api_token("a", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
        auth.create_api_token("b", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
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
        let (meta, _) = auth
            .create_api_token("a", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
        let id = meta["id"].as_str().unwrap().to_string();
        assert!(auth.revoke_api_token(&id).unwrap());
        assert!(auth.get_api_token(&id).is_none());
        assert!(!auth.revoke_api_token(&id).unwrap());
        assert!(!auth.revoke_api_token("").unwrap());
    }

    #[test]
    fn verify_api_token_throttles_last_used_update() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth
            .create_api_token("a", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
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
    fn retired_manager_tokens_are_removed_on_startup() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(
            dir.path().join("auth.json"),
            r#"{"token":"main","api_tokens":[{"id":"tok_1","name":"a","scope":"orchestrator","secret_hash":"h"},{"id":"tok_2","name":"b","scope":"manager","secret_hash":"i"},{"id":"tok_3","name":"cron","scope":"direct","secret_hash":"j"}]}"#,
        )
        .unwrap();
        let auth = Auth::new(dir.path().to_path_buf()).unwrap();
        let tokens = auth.list_api_tokens();
        assert_eq!(tokens.len(), 1);
        assert_eq!(tokens[0]["scope"], "direct");
    }

    #[test]
    fn direct_token_stores_limits_and_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth
            .create_direct_api_token("cron", &DirectTokenLimits::default())
            .unwrap();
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
        let (_meta, raw2) = auth.create_direct_api_token("limited", &limits).unwrap();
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
        let (meta, raw) = auth.create_direct_api_token("old", &limits).unwrap();
        assert!(auth.verify_and_touch_api_token(&raw).is_none());
        let stored = auth.get_api_token(meta["id"].as_str().unwrap()).unwrap();
        assert_eq!(stored["last_used"], Value::Null);
    }

    #[test]
    fn direct_token_can_be_revoked() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth
            .create_direct_api_token("cron", &DirectTokenLimits::default())
            .unwrap();
        assert!(auth.verify_and_touch_api_token(&raw).is_some());
        assert!(auth.revoke_api_token(meta["id"].as_str().unwrap()).unwrap());
        assert!(auth.verify_and_touch_api_token(&raw).is_none());
    }

    #[test]
    fn dispatch_token_is_unchanged_by_direct_limits() {
        let dir = tempfile::tempdir().unwrap();
        let auth = setup(&dir, "main-token");
        let (meta, raw) = auth
            .create_api_token("ci", API_TOKEN_SCOPE_DISPATCH)
            .unwrap();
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
        let (meta, raw) = auth
            .create_dispatch_api_token("ci", Some(now_epoch() + 3600))
            .unwrap();
        assert_eq!(meta["scope"], API_TOKEN_SCOPE_DISPATCH);
        assert!(meta["expires_at"].is_i64());
        assert!(auth.verify_and_touch_api_token(&raw).is_some());

        let (_meta, expired) = auth
            .create_dispatch_api_token("old", Some(now_epoch() - 1))
            .unwrap();
        assert!(auth.verify_and_touch_api_token(&expired).is_none());

        let (meta, _raw) = auth.create_dispatch_api_token("forever", None).unwrap();
        assert!(meta.get("expires_at").is_none());
    }

    #[test]
    fn validate_expires_at_rejects_only_past_values() {
        assert!(validate_expires_at(None).is_ok());
        assert!(validate_expires_at(Some(now_epoch() + 60)).is_ok());
        assert!(validate_expires_at(Some(now_epoch() - 1)).is_err());
    }
}

//! 1回限りのサインイン用リンク（ADR 43）。
//!
//! 発行は CLI（`any-console-server auth setup-link`）、照合は稼働中のサーバ（`pairing.rs` の
//! claim）が行う。プロセス間の受け渡しに `data/setup_link.json` を使うため、認証トークンを
//! HTTP で送らずに済む。ファイルに残すのは値のハッシュと期限だけ。発行のたびに前のリンクは無効になる。

use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::auth::constant_time_eq;
use crate::json_store::{load_json_file, save_json_file};
use crate::util::now_epoch;

pub const SETUP_LINK_TTL_SEC: i64 = 600;
const ID_PREFIX: &str = "su_";

pub struct SetupLink {
    pub id: String,
    pub token: String,
}

#[derive(Debug)]
pub enum ConsumeError {
    /// 未発行・使用済み・期限切れ。
    Gone,
    WrongToken,
    Io(std::io::Error),
}

fn link_file(data_dir: &Path) -> PathBuf {
    data_dir.join("setup_link.json")
}

/// 値は 24 バイトの乱数で総当たりできないため、鍵なしのハッシュで足りる。
fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn is_setup_link_id(id: &str) -> bool {
    id.starts_with(ID_PREFIX)
}

pub fn issue(data_dir: &Path) -> std::io::Result<SetupLink> {
    let link = SetupLink {
        id: format!("{ID_PREFIX}{}", crate::util::token_hex(8)),
        token: crate::util::token_urlsafe(24),
    };
    save_json_file(
        &link_file(data_dir),
        &json!({
            "id": link.id,
            "token_hash": hash_token(&link.token),
            "expires_at": now_epoch() + SETUP_LINK_TTL_SEC,
        }),
    )?;
    Ok(link)
}

/// リンクを照合して使い切る。ファイルを消せたときだけ成功にする（消せないまま通すと再利用できてしまう）。
pub fn consume(data_dir: &Path, id: &str, token: &str) -> Result<(), ConsumeError> {
    let path = link_file(data_dir);
    let link = load_json_file(&path, json!({}), Some(&|v: &Value| v.is_object()));
    let expires_at = link["expires_at"].as_i64().unwrap_or(0);
    if link["id"].as_str() != Some(id) || expires_at <= now_epoch() {
        return Err(ConsumeError::Gone);
    }
    let expected = link["token_hash"].as_str().unwrap_or("");
    if !constant_time_eq(&hash_token(token), expected) {
        return Err(ConsumeError::WrongToken);
    }
    std::fs::remove_file(&path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => ConsumeError::Gone,
        _ => ConsumeError::Io(e),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_works_once_and_a_wrong_token_does_not_spend_it() {
        let dir = tempfile::tempdir().unwrap();
        let link = issue(dir.path()).unwrap();
        assert!(matches!(
            consume(dir.path(), &link.id, "wrong"),
            Err(ConsumeError::WrongToken)
        ));
        assert!(consume(dir.path(), &link.id, &link.token).is_ok());
        assert!(matches!(
            consume(dir.path(), &link.id, &link.token),
            Err(ConsumeError::Gone)
        ));
    }

    #[test]
    fn issuing_again_invalidates_the_previous_link() {
        let dir = tempfile::tempdir().unwrap();
        let old = issue(dir.path()).unwrap();
        let new = issue(dir.path()).unwrap();
        assert!(matches!(
            consume(dir.path(), &old.id, &old.token),
            Err(ConsumeError::Gone)
        ));
        assert!(consume(dir.path(), &new.id, &new.token).is_ok());
    }

    #[test]
    fn expired_link_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        let link = issue(dir.path()).unwrap();
        let mut stored = load_json_file(&link_file(dir.path()), json!({}), None);
        stored["expires_at"] = json!(now_epoch());
        save_json_file(&link_file(dir.path()), &stored).unwrap();
        assert!(matches!(
            consume(dir.path(), &link.id, &link.token),
            Err(ConsumeError::Gone)
        ));
    }

    #[test]
    fn file_is_owner_only_and_does_not_hold_the_token() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let link = issue(dir.path()).unwrap();
        let path = link_file(dir.path());
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains(&link.token));
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }
}

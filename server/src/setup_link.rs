//! 1回限りのサインイン用リンク（ADR 43）。
//!
//! 発行は CLI（`any-console-server auth setup-link` / `auth phone-link`）、照合は稼働中のサーバ
//! （`pairing.rs` の claim）が行う。プロセス間の受け渡しに `data/` のファイルを使うため、認証トークンを
//! HTTP で送らずに済む。ファイルに残すのは値のハッシュと期限だけ。種類ごとに1件だけ持ち、発行のたびに
//! 同じ種類の前のリンクは無効になる。

use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::auth::constant_time_eq;
use crate::json_store::{load_json_file, save_json_file};
use crate::util::now_epoch;

/// 種類ごとにファイルを分けるのは、`setup` が続けて出す2つのリンクを、どちらも使えるようにするため。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkKind {
    /// `./any-console open` がブラウザで開くリンク。
    Browser,
    /// `setup` の最後に QR で見せるリンク。id を `su_` にすると、スマホで初回設定が開いてしまう（`ui/utils/pairing.ts`）。
    Phone,
}

impl LinkKind {
    /// リンクの id から種類を返す。`None` は、画面で作るペアリング（`pairing.rs`）の id。
    pub fn from_id(id: &str) -> Option<Self> {
        [Self::Browser, Self::Phone]
            .into_iter()
            .find(|kind| id.starts_with(kind.id_prefix()))
    }

    fn id_prefix(self) -> &'static str {
        match self {
            Self::Browser => "su_",
            Self::Phone => "ph_",
        }
    }

    fn ttl_sec(self) -> i64 {
        match self {
            Self::Browser => 600,
            Self::Phone => crate::pairing::PAIRING_TTL_SEC,
        }
    }

    fn file(self, data_dir: &Path) -> PathBuf {
        data_dir.join(match self {
            Self::Browser => "setup_link.json",
            Self::Phone => "phone_link.json",
        })
    }
}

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

/// 値は 24 バイトの乱数で総当たりできないため、鍵なしのハッシュで足りる。
fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn issue(data_dir: &Path, kind: LinkKind) -> std::io::Result<SetupLink> {
    let link = SetupLink {
        id: format!("{}{}", kind.id_prefix(), crate::util::token_hex(8)),
        token: crate::util::token_urlsafe(24),
    };
    save_json_file(
        &kind.file(data_dir),
        &json!({
            "id": link.id,
            "token_hash": hash_token(&link.token),
            "expires_at": now_epoch() + kind.ttl_sec(),
        }),
    )?;
    Ok(link)
}

/// リンクを照合して使い切る。ファイルを消せたときだけ成功にする（消せないまま通すと再利用できてしまう）。
pub fn consume(data_dir: &Path, kind: LinkKind, id: &str, token: &str) -> Result<(), ConsumeError> {
    let path = kind.file(data_dir);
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

    const KINDS: [LinkKind; 2] = [LinkKind::Browser, LinkKind::Phone];

    #[test]
    fn link_works_once_and_a_wrong_token_does_not_spend_it() {
        for kind in KINDS {
            let dir = tempfile::tempdir().unwrap();
            let link = issue(dir.path(), kind).unwrap();
            assert!(matches!(
                consume(dir.path(), kind, &link.id, "wrong"),
                Err(ConsumeError::WrongToken)
            ));
            assert!(consume(dir.path(), kind, &link.id, &link.token).is_ok());
            assert!(matches!(
                consume(dir.path(), kind, &link.id, &link.token),
                Err(ConsumeError::Gone)
            ));
        }
    }

    #[test]
    fn issuing_again_invalidates_only_the_previous_link_of_the_same_kind() {
        for (kind, other) in [
            (LinkKind::Browser, LinkKind::Phone),
            (LinkKind::Phone, LinkKind::Browser),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let kept = issue(dir.path(), other).unwrap();
            let old = issue(dir.path(), kind).unwrap();
            let new = issue(dir.path(), kind).unwrap();
            assert!(matches!(
                consume(dir.path(), kind, &old.id, &old.token),
                Err(ConsumeError::Gone)
            ));
            assert!(consume(dir.path(), kind, &new.id, &new.token).is_ok());
            assert!(consume(dir.path(), other, &kept.id, &kept.token).is_ok());
        }
    }

    #[test]
    fn expired_link_is_gone() {
        for (kind, ttl) in [(LinkKind::Browser, 600), (LinkKind::Phone, 90)] {
            let dir = tempfile::tempdir().unwrap();
            let before = now_epoch();
            let link = issue(dir.path(), kind).unwrap();
            let mut stored = load_json_file(&kind.file(dir.path()), json!({}), None);
            let expires_at = stored["expires_at"].as_i64().unwrap();
            assert!((before + ttl..=now_epoch() + ttl).contains(&expires_at));
            stored["expires_at"] = json!(now_epoch());
            save_json_file(&kind.file(dir.path()), &stored).unwrap();
            assert!(matches!(
                consume(dir.path(), kind, &link.id, &link.token),
                Err(ConsumeError::Gone)
            ));
        }
    }

    #[test]
    fn file_is_owner_only_and_does_not_hold_the_token() {
        use std::os::unix::fs::PermissionsExt;
        for kind in KINDS {
            let dir = tempfile::tempdir().unwrap();
            let link = issue(dir.path(), kind).unwrap();
            let path = kind.file(dir.path());
            assert!(!std::fs::read_to_string(&path)
                .unwrap()
                .contains(&link.token));
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[test]
    fn kind_is_read_from_the_id() {
        for kind in KINDS {
            let dir = tempfile::tempdir().unwrap();
            let link = issue(dir.path(), kind).unwrap();
            assert_eq!(LinkKind::from_id(&link.id), Some(kind));
        }
        assert_eq!(LinkKind::from_id("pr_0123"), None);
    }
}

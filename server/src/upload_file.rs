//! `POST /upload-file`（任意ファイルのアップロード）。
//!
//! ターミナルへのファイルドロップ用。保存したパスを返し、ターミナル側がそのパスを入力して
//! エージェントに読ませる。画像（`/upload-image`）と違いクリップボードには触れない。

use axum::extract::{Multipart, State};
use serde_json::{json, Value};

use crate::auth::RequireAuth;
use crate::errors::{bad_request, too_large, ApiError};
use crate::upload_image::{prune_old_uploads, timestamp_compact, InFlightUpload};
use crate::util::{MAX_UPLOAD_SIZE, MSG_UPLOAD_TOO_LARGE};

/// 保持するアップロードファイルの最大件数（保存先が再起動を跨いで残るため上限を設ける）。
const MAX_KEPT_FILES: usize = 20;
const MAX_NAME_CHARS: usize = 80;
const FALLBACK_NAME: &str = "file";

/// ターミナルへそのまま入力できるよう、英数字（Unicode 含む）と `._-` 以外を `_` にする。
fn safe_file_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .take(MAX_NAME_CHARS)
        .collect();
    let trimmed = cleaned.trim_start_matches('.');
    if trimmed.is_empty() {
        FALLBACK_NAME.to_string()
    } else {
        trimmed.to_string()
    }
}

pub async fn upload_file(
    State(state): State<std::sync::Arc<crate::state::AppState>>,
    _auth: RequireAuth,
    mut multipart: Multipart,
) -> Result<axum::Json<Value>, ApiError> {
    let mut file_name = String::new();
    let mut data: Option<axum::body::Bytes> = None;
    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| bad_request(format!("Invalid multipart body: {e}")))?
    {
        if field.name() == Some("file") {
            file_name = field.file_name().unwrap_or_default().to_string();
            data = Some(
                field
                    .bytes()
                    .await
                    .map_err(|_| too_large(MSG_UPLOAD_TOO_LARGE))?,
            );
        }
    }
    let Some(data) = data else {
        return Err(crate::errors::unprocessable("file field required"));
    };
    if data.len() > MAX_UPLOAD_SIZE {
        return Err(too_large(MSG_UPLOAD_TOO_LARGE));
    }

    let dir = state.paths.uploads_dir().join("files");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| crate::errors::server_error(format!("Cannot create upload dir: {e}")))?;
    let filename = format!(
        "{}-{}-{}",
        timestamp_compact(),
        crate::util::token_hex(4),
        safe_file_name(&file_name)
    );
    let filepath = dir.join(&filename);
    let _in_flight = InFlightUpload::register(filepath.clone());
    tokio::fs::write(&filepath, &data)
        .await
        .map_err(|e| crate::errors::server_error(format!("Cannot write upload: {e}")))?;
    prune_old_uploads(&dir, MAX_KEPT_FILES - 1);
    tracing::info!("upload-file saved bytes={}", data.len());

    Ok(axum::Json(json!({
        "status": "ok",
        "path": filepath.to_string_lossy(),
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_file_name_strips_directories_and_unsafe_chars() {
        assert_eq!(safe_file_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_file_name("my notes (1).txt"), "my_notes__1_.txt");
        assert_eq!(safe_file_name("メモ.md"), "メモ.md");
        assert_eq!(safe_file_name("a;rm -rf $HOME"), "a_rm_-rf__HOME");
    }

    #[test]
    fn safe_file_name_never_returns_hidden_or_empty() {
        assert_eq!(safe_file_name(".env"), "env");
        assert_eq!(safe_file_name(""), FALLBACK_NAME);
        assert_eq!(safe_file_name("..."), FALLBACK_NAME);
        assert_eq!(safe_file_name("dir/"), FALLBACK_NAME);
    }

    #[test]
    fn safe_file_name_truncates_long_names() {
        assert_eq!(
            safe_file_name(&"a".repeat(300)).chars().count(),
            MAX_NAME_CHARS
        );
    }
}

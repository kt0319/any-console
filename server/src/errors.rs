//! API エラー応答。エラーフィールドは `detail` を使用する（Backend API ルール。
//! ワイヤフォーマットは tests/e2e/api-contract.spec.js が検証する）。

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: StatusCode,
    pub detail: String,
    /// 画面が翻訳に使う機械可読のコード（任意）。`detail`（英語）は、コードの有無によらず常に返す。
    pub code: Option<&'static str>,
    pub params: Option<serde_json::Value>,
}

impl ApiError {
    pub fn new(status: StatusCode, detail: impl Into<String>) -> Self {
        Self {
            status,
            detail: detail.into(),
            code: None,
            params: None,
        }
    }

    /// 翻訳用のコードと、文に埋め込む値を付ける。コードは UI の `error.<code>` と対応する。
    pub fn with_code(mut self, code: &'static str, params: serde_json::Value) -> Self {
        self.code = Some(code);
        self.params = Some(params);
        self
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut body = json!({ "detail": self.detail });
        if let Some(code) = self.code {
            body["code"] = json!(code);
            body["params"] = self.params.unwrap_or_else(|| json!({}));
        }
        (self.status, Json(body)).into_response()
    }
}

macro_rules! error_ctor {
    ($name:ident, $status:expr) => {
        #[allow(dead_code)]
        pub fn $name(detail: impl Into<String>) -> ApiError {
            ApiError::new($status, detail)
        }
    };
}

error_ctor!(bad_request, StatusCode::BAD_REQUEST);
error_ctor!(unauthorized, StatusCode::UNAUTHORIZED);
error_ctor!(forbidden, StatusCode::FORBIDDEN);
error_ctor!(not_found, StatusCode::NOT_FOUND);
error_ctor!(conflict, StatusCode::CONFLICT);
error_ctor!(gone, StatusCode::GONE);
error_ctor!(unprocessable, StatusCode::UNPROCESSABLE_ENTITY);
error_ctor!(too_large, StatusCode::PAYLOAD_TOO_LARGE);
error_ctor!(too_many_requests, StatusCode::TOO_MANY_REQUESTS);
error_ctor!(server_error, StatusCode::INTERNAL_SERVER_ERROR);
error_ctor!(service_unavailable, StatusCode::SERVICE_UNAVAILABLE);
error_ctor!(timeout_error, StatusCode::GATEWAY_TIMEOUT);

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;

    #[tokio::test]
    async fn error_body_uses_detail_field() {
        let resp = bad_request("Workspace name is required").into_response();
        assert_eq!(resp.status(), StatusCode::BAD_REQUEST);
        let body = to_bytes(resp.into_body(), 1024).await.unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["detail"], "Workspace name is required");
        assert!(parsed.get("message").is_none());
        assert!(
            parsed.get("code").is_none(),
            "コードを付けない応答に code は出さない"
        );
    }

    #[tokio::test]
    async fn error_body_adds_code_and_params_next_to_the_english_detail() {
        let resp = conflict("'proj' is already registered")
            .with_code("workspace.nameTaken", json!({"name": "proj"}))
            .into_response();
        assert_eq!(resp.status(), StatusCode::CONFLICT);
        let body = to_bytes(resp.into_body(), 1024).await.unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed["detail"], "'proj' is already registered");
        assert_eq!(parsed["code"], "workspace.nameTaken");
        assert_eq!(parsed["params"]["name"], "proj");
    }
}

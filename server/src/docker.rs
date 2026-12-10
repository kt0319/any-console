//! Docker コンテナ検出（`docker ps` サブプロセス実行、`GET /docker/containers` で返す）。
//!
//! dev server 検出（`preview.rs`）と異なりポート待受ではなく `docker ps` を
//! そのまま叩くだけなので、常時バックグラウンドスキャンは持たない — パネルを
//! 開いている間のポーリング（`GET /docker/containers`）のたびに毎回実行する。
//!
//! ワークスペース紐付けは Docker Compose が自動で付与する
//! `com.docker.compose.project.working_dir` ラベルを使う（compose を使わない
//! `docker run` 単体のコンテナは workspace=None のまま返す）。

use std::collections::HashMap;
use std::sync::Arc;

use axum::extract::State;
use axum::Json;
use serde::Serialize;

use crate::auth::RequireAuth;
use crate::config::ConfigStore;
use crate::state::AppState;
use crate::subprocess::{run_cmd_safe, SYSTEM_CMD_TIMEOUT_SEC};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DetectedContainer {
    pub id: String,
    pub name: String,
    pub image: String,
    /// `docker ps --format {{.State}}` の生値（running/paused/restarting/exited 等）。
    pub state: String,
    /// 稼働時間・healthcheck・終了コードを含む表示用文字列（`Up 2 days (healthy)` 等）。
    pub status: String,
    /// `0.0.0.0:80->80/tcp, 5432/tcp` 形式の生値。
    pub ports: String,
    /// compose のサービス名。compose 以外のコンテナは空文字。
    pub service: String,
    pub workspace: Option<String>,
}

/// タブ区切りの1行1コンテナ。ラベル値はcomposeプロジェクトのみ持つため末尾は空文字になりうる。
const DOCKER_PS_FORMAT: &str = "{{.ID}}\t{{.Names}}\t{{.Image}}\t{{.State}}\t{{.Status}}\t{{.Ports}}\t{{.Label \"com.docker.compose.service\"}}\t{{.Label \"com.docker.compose.project.working_dir\"}}";

/// `workspace` は未解決のまま、compose の working_dir を併せて返す。
fn parse_docker_ps_output(stdout: &str) -> Vec<(DetectedContainer, String)> {
    stdout
        .lines()
        .filter_map(|line| {
            let mut parts = line.splitn(8, '\t');
            let id = parts.next()?.to_string();
            let name = parts.next()?.to_string();
            let image = parts.next()?.to_string();
            let state = parts.next()?.to_string();
            // 出力末尾の空フィールドは区切りごと欠けうる。
            let mut optional = || parts.next().unwrap_or("").trim().to_string();
            let container = DetectedContainer {
                id,
                name,
                image,
                state,
                status: optional(),
                ports: optional(),
                service: optional(),
                workspace: None,
            };
            Some((container, optional()))
        })
        .collect()
}

/// `docker` コマンドが無い・daemonが動いていない環境では空一覧を返す
/// （dev server 検出の `ss`/`lsof` 同様、失敗を握りつぶして機能自体を無効化する）。
/// 停止中のコンテナも含めて返すため、稼働中かどうかは呼び出し側が `state` で判定する。
async fn list_containers(config: &ConfigStore) -> Vec<DetectedContainer> {
    let Some(stdout) = run_cmd_safe(
        &["docker", "ps", "--all", "--format", DOCKER_PS_FORMAT],
        SYSTEM_CMD_TIMEOUT_SEC,
        None,
    )
    .await
    else {
        return Vec::new();
    };

    // 同じ compose プロジェクトのコンテナは working_dir が共通で、解決には git の起動を伴いうる。
    let mut workspaces: HashMap<String, Option<String>> = HashMap::new();
    let mut items = Vec::new();
    for (mut container, working_dir) in parse_docker_ps_output(&stdout) {
        if !working_dir.is_empty() {
            if !workspaces.contains_key(&working_dir) {
                let matched =
                    crate::git_utils::match_workspace_with_worktree(config, &working_dir).await;
                workspaces.insert(working_dir.clone(), matched);
            }
            container.workspace = workspaces[&working_dir].clone();
        }
        items.push(container);
    }
    items
}

pub async fn list_detected_containers(
    State(state): State<Arc<AppState>>,
    _auth: RequireAuth,
) -> Json<Vec<DetectedContainer>> {
    Json(list_containers(&state.config).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_docker_ps_output_splits_tab_separated_rows() {
        let stdout = "abc123\tweb-1\tnginx:latest\trunning\tUp 2 days\t0.0.0.0:80->80/tcp\tweb\t/Users/dev/my-app\n\
                       def456\tredis-1\tredis:7\texited\tExited (0) 3 hours ago\n";
        let rows = parse_docker_ps_output(stdout);
        assert_eq!(rows.len(), 2);

        let (web, working_dir) = &rows[0];
        assert_eq!(web.name, "web-1");
        assert_eq!(web.status, "Up 2 days");
        assert_eq!(web.ports, "0.0.0.0:80->80/tcp");
        assert_eq!(web.service, "web");
        assert_eq!(working_dir, "/Users/dev/my-app");

        let (redis, working_dir) = &rows[1];
        assert_eq!(redis.status, "Exited (0) 3 hours ago");
        assert_eq!(redis.ports, "");
        assert_eq!(redis.service, "");
        assert_eq!(working_dir, "");
    }

    #[test]
    fn parse_docker_ps_output_ignores_blank_lines() {
        assert!(parse_docker_ps_output("").is_empty());
        assert!(parse_docker_ps_output("\n\n").is_empty());
    }
}

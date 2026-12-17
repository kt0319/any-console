# server/AGENTS.md

バックエンド（Rust / axum）の規約。ルートの `AGENTS.md` を前提とし、ここには `server/` 固有のルールだけを書く。
検証コマンドはルートの「変更範囲に応じた必須検証」を参照。モジュール構成は `docs/ARCHITECTURE.md`。

## API (**MUST**)

- エラーフィールドは `detail` を使う。`message` は使わない。ハンドラのエラー応答は `src/errors.rs` の `ApiError`（`{"detail": ...}` を返す）を使う
- ワイヤ形式（エラー形式・セキュリティヘッダ・キャッシュ規則・認証系の応答形）を変える変更は、`tests/e2e/api-contract.spec.js` を変更前後の両方で通す（`tests/AGENTS.md`）

## 外部コマンド (**MUST**)

`std::process::Command` を直接叩かず、ヘルパー経由で実行する（タイムアウト・コマンド不在・OS エラーの扱いを統一するため）。

- 一般コマンド: `src/subprocess.rs`
- git: `src/git_utils.rs`（ワークスペースロックは `src/git_lock.rs`）
- tmux: `src/tmux.rs`

## 永続ファイル (**MUST**)

サーバが読み書きする永続ファイル（`data/` 配下・`config.json`・キュー等の状態ファイル）のパスは、`src/paths.rs` が解決する `data_dir` / `config_file` / `project_root` 経由で組み立てる。パスの直接組み立ては禁止。`ANY_CONSOLE_DATA_DIR` による隔離（E2E の使い捨てサーバ）が効かなくなり、テストが実運用の状態を読み書きしてしまう（`paths.rs` 内のユニットテストが隔離を検証している）。

## エラー処理 (**MUST NOT**)

エラーを握りつぶさない。`Result` を `let _ =` や `.ok()` で無条件に捨てない。無視してよいケースはコメントで理由を残す。

## 設計判断の照合

触る領域の ADR（`docs/DECISIONS.md`）を先に確認する。Superseded / 撤回のものは現行ではない。

- 単一プロセス・Git は subprocess のみ: ADR 1, 2
- 認証・トークン: ADR 3, 27, 28, 34, 36
- ターミナル（tmux × PTY × WebSocket）: ADR 4, 16, 29
- 接続監視: ADR 19

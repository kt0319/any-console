# AGENTS.md

このリポジトリで作業するコーディングエージェント（Codex・Claude Code）共通の指示。全体に適用するルールだけをここに書き、領域固有のルールは子ディレクトリの AGENTS.md に置く。同じルールを複数箇所に書かない。

## 子ディレクトリの AGENTS.md (**MUST**)

| 作業対象 | 読むファイル |
|---------|------------|
| `ui/`（Vue・CSS・UI の設計規約、Confirm / Dialog、a11y） | `ui/AGENTS.md` |
| `server/`（Rust・API・外部コマンド・永続ファイル） | `server/AGENTS.md` |
| `tests/`（Vitest・Playwright E2E・ストレステスト） | `tests/AGENTS.md` |

- 該当ディレクトリのファイルを読む・編集する前に、そのディレクトリの AGENTS.md を読む。複数にまたがる変更は、関係するものをすべて読む
- ルートから作業を始めると、子の AGENTS.md は自動では読み込まれないことがある。自分で読むこと
- 子の規約はルートを前提とする。矛盾する場合は、より具体的な子を優先する
- `CLAUDE.md` は置かない（DECISIONS.md ADR 7）。ツールごとに同じ規約を複製しない

## ガードレールのレベル

- **MUST / MUST NOT** — 破ったら不具合・事故に直結する。例外を作らない
- **SHOULD / SHOULD NOT** — 原則やらない。明確な根拠があれば例外を許容する
- **PREFER / PREFER NOT** — 推奨 / 非推奨。状況により選択可能

ラベルが無い項目は文意から判断する。

---

# プロジェクト概要

Web操作コンソール。スマホを主軸に、PC でも同等の操作ができるブラウザ UI。Tailscale 経由でジョブ実行・Git操作・Webターミナルを提供する。

UI は **モバイルファースト** で設計しつつ、**PC でもシームレスに使える** ことを目指す（同一 URL・同一機能・画面サイズや入力デバイスに応じた自然な最適化）。

OS 固有機能の追加は最小限にする（クロスプラットフォームで動く方を優先する）。本番運用は tmux を前提とし、常駐サービスは Linux = systemd / macOS = launchd の二系統を一級でサポートする（`./any-console` が `uname` で分岐）。

## 構成の要点

- **Backend**: Rust (axum)、`server/`。単一プロセス前提（singleton lock。セッション・レートリミッタ・キャッシュはプロセスメモリ）。ターミナルは tmux × PTY × WebSocket ブリッジ。Git はライブラリを使わず subprocess のみ。認証は単一共有トークン + デバイスクッキー + スコープ付き API トークン
- **Frontend**: Vue 3 + Pinia (Vite ビルド)、`ui/`。ビルド成果物はリポジトリ直下の `dist/`（`vite.config.js` の `outDir: "../dist"`）で、サーバが `dist/` を静的配信する。実装は TypeScript に統一済み
- **`agent_manifests/`**: エージェント状態検出マニフェスト（TOML）。release バイナリには `dist/` とともに embed-assets feature で同梱される
- モジュール単位の詳細は `docs/ARCHITECTURE.md`

---

# 禁止事項

- **業務情報を入れない (MUST NOT)**: 個人プロジェクトのため、業務の情報（業務システムの名称・Backlog のチケットキーや課題名・社内の固有名詞・URL・データ）を、コミットメッセージ・ドキュメント・コード・テストデータに入れない
- 大規模リファクタリング・設計変更・命名変更・UI 思想変更をしない。既存設計・命名・UI トーンとの整合を優先する
- テストを通すために、仕様やテストの期待結果を変更しない

# 変更範囲に応じた必須検証 (**MUST**)

コミット前に通す。CI が落ちてからの修正コミットを増やさないため。

| 変更範囲 | 実行するもの |
|---------|------------|
| `server/` | `cd server && cargo test` / `cargo clippy --all-targets -- -D warnings` / `cargo fmt --check` |
| `ui/` | `npm test` / `npm run typecheck`（vue-tsc。テンプレートの型エラーも検出） |
| `tests/e2e/`・API のワイヤ形式・`ui/` と `server/` の両方に及ぶ変更 | 上記すべて + `tests/AGENTS.md` の E2E |

- 新しいモジュール・エンドポイント・関数を追加したら、同じ範囲のテストも追加する。Rust は該当ファイル内の `#[cfg(test)] mod tests` または `server/tests/test_*.rs`、UI のロジックは `tests/ui/test_*.js`
- 変更の影響範囲が分からない場合は、上記をすべて実行する
- 実行していない検証を成功として報告しない。実機・実ブラウザで確認していない点は、確認していないと明記する

# 共通の開発方針

- 重要な設計判断は `docs/DECISIONS.md` の ADR と照合する。ADR と矛盾する変更をする場合は、理由を報告に明記し、ADR も更新する
- 不具合修正は、可能な限り再現テストを先に書く。テストの期待結果は、要求・仕様を根拠にする（現状の挙動をそのまま期待値にしない）
- 同じ修正方針で 2 回失敗したら、前提と根本原因を調べ直す。原因が不明なまま対症療法を重ねない

# コードコメント

コメントは既定で書かない (**SHOULD NOT**)。書くのは非自明な WHY（隠れた制約・特定バグの回避策・読者が驚く挙動・不変条件）がある時だけ。コードを読めば分かる WHAT は、命名で伝える。

- 1〜2 行で言えることを 3 行以上に広げない
- 他コンポーネント・他ファイルの実装詳細を転記しない（参照だけに留める）
- 実装を変更したら、それを説明していた既存コメントも同時に見直す。矛盾・重複を残さない
- 同じ内容を複数箇所（JSDoc・呼び出し元・変更履歴的な注記）で繰り返さない
- 過去の実装や検討経緯は、今のコードの制約を理解する上で必要な場合のみ残す

# コミットメッセージ (**MUST**)

日本語の Conventional Commits 形式にする。

- 形式: `type: 日本語の説明`
- type: `feat` / `fix` / `docs` / `refactor` / `perf` / `test` / `build` / `ci` / `deps`
- スコープは使わない

例: `feat: ターミナルの選択中に Ctrl+C をコピーに割り当てる` / `fix: ブランチパネルの Fetch 完了トーストの表示順を修正` / `docs: README に Tailscale HTTPS 設定の手順を追加`

CHANGELOG は release-please が `type:` から自動生成する。英語タイトルや雑な要約を避ける。`site/` や `docs/` のみの変更は `docs:` で書く（`feat:` / `fix:` だと release-please が本体のバージョンを上げる）。

# PR のマージ (**MUST**)

- draft を解除した直後にマージしない。Codex のレビュー結果（指摘、または 👍）が出るまで待つ（解除から 1〜2 分かかる）
- 指摘があれば、直すか、直さない理由を返してからマージする

# 参照ドキュメント

| ファイル | 内容 |
|---------|------|
| `README.md` | 動作要件・セットアップ・起動コマンド・認証・リポジトリ概要 |
| `docs/ARCHITECTURE.md` | モジュール一覧と設計判断の概要 |
| `docs/DECISIONS.md` | 主要な設計判断（ADR スタイル）の背景と代替案 |
| `docs/E2E_SPECS.md` | E2E スペックの一覧と対象 |
| `docs/A11Y_AUDIT.md` | アクセシビリティ監査結果と TODO |
| `docs/IPHONE_QUICKSTART.md` | iPhone からの利用手順（Tailscale 経由の接続・ホーム画面追加・プッシュ通知） |
| `site/` | 公式サイト（静的 HTML。`.github/workflows/pages.yml` が GitHub Pages へ公開） |
| `package.json` / `server/Cargo.toml` | 依存関係（ランタイム・開発） |
| `.github/workflows/ci.yml` | CI（codecov 連携。`docs/**`・`site/**`・`*.md` のみの変更は、PR でも `main` への push でもテストをスキップ） |

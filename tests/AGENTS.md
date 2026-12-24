# tests/AGENTS.md

テスト（`tests/ui`・`tests/e2e`・`tests/ios`・`tests/stress`）の規約。ルートの `AGENTS.md` を前提とし、ここにはテスト固有のルールだけを書く。
Rust のテストは `server/` 内（`#[cfg(test)] mod tests` と `server/tests/test_*.rs`）に置く。

## コマンド

```bash
npm test               # フロントエンド（Vitest）
npm run test:coverage  # フロントエンド + coverage（CI はこちら）
npm run test:e2e       # E2E 全スペック
npm run test:e2e:smoke # E2E スモークサブセット
npm run test:ios       # iOS シミュレータの Safari で表示を確認（macOS のみ）
npm run test:stress    # ローカル専用ストレステスト（CI では実行しない）
```

## フロントエンドテスト（`tests/ui`）

- UI のロジック（`ui/utils/*.ts` / `ui/composables/*.ts`）は `tests/ui/test_*.js` にテストを書く
- テスト対象の純粋関数は `ui/utils/` に切り出し、テストは実ファイルを `import` して検証する（**MUST NOT** インラインコピー — 実コードと乖離するため）。既存のインラインコピーは機会があれば `import` 方式へ移行する
- コンポーネント単体テストは最小限にする（書く場合は `tests/ui/components/test_<Component>.js`）。挙動は原則として統合テストで担保する
  - DOM 操作を含む統合テストは `tests/ui/integration/test_<対象>.js`（コンポーネント・機能ごとに 1 ファイル）に置く
  - ファイル先頭に `// @vitest-environment happy-dom` を記載する
  - 環境: Vitest + happy-dom + @vue/test-utils
- アクセシビリティは axe-core で自動検査する（`tests/ui/components/test_a11y.js` + `axe-helper.js`）。新規・変更コンポーネントは `expectNoA11yViolations()` で担保する。色コントラストは対象外（`docs/A11Y_AUDIT.md` 参照）

## E2E（`tests/e2e`、Playwright）

スペックの一覧と各スペックの対象は `docs/E2E_SPECS.md`。共通ヘルパー（ログイン・セッション後始末・設定モーダル操作・Bearer ヘッダ）は `helpers.js`。

### CI とスモーク

- CI は PR・main への push・workflow_dispatch で**全スペック**を実行する（`npm run test:e2e`）。`docs/**`・`site/**`・`*.md` のみの変更は `paths-ignore` でスキップされる。詳細は `.github/workflows/ci.yml` 冒頭コメント
- スモークサブセット（`smoke` / `terminal` / `mobile` / `api-contract`）はローカルでの素早い確認用。認証・ターミナル・モバイル主要フロー・API ワイヤ契約という、壊れたら即死する経路を含む
- スモークに spec を足す・外す時は `package.json` の `test:e2e:smoke` を更新する。パターンは `e2e/<name>.spec.js` 形式で書く（部分一致のため `terminal` だけだと `mobile-terminal` にも一致する）
- `api-contract.spec.js` は UI を介さず request / WS で API ワイヤ契約（`detail` エラー形式・セキュリティヘッダ・静的配信キャッシュ規則・/auth/check /pair 応答形・WS 認証拒否・ログアウト）を検証する。実装を差し替える変更では、必ずこのスペックを差し替え前後の両方に通す

### サーバと実行

- **既定は使い捨てサーバモード**: `ANY_CONSOLE_URL` 未指定なら `playwright.config.js` の `webServer` が `ANY_CONSOLE_DATA_DIR` で隔離したサーバをランごとの空きポートで自動起動する。実運用の `data/`・`config.json` には触れない（詳細は `playwright.config.js` 冒頭コメント）。前提は ビルド済み Rust バイナリ（`cargo build --release`）と tmux。CI も同じ仕組みで動く
- 起動済みの外部サーバに対して実行する場合のみ `ANY_CONSOLE_URL` を指定する。このときは対象サーバをレート制限を引き上げて起動しておく（既定 1000req/60s のままだと連続実行で 429 になる）
- `docker.spec.js` / `github.spec.js` は `tests/e2e/fakebin/` の代役（docker / gh）を使うため、使い捨てサーバモードでのみ実行する
- 実行前に `npm run build` で `dist/` を最新化する（サーバは `dist/` を配信する。古いままだと E2E が現行フロントを検証できない。CI は毎回ビルドする）

```bash
npm install
npx playwright install chromium
(cd server && cargo build --release)   # 使い捨てサーバモードの前提（初回セットアップ）

npm run test:e2e                                         # 使い捨てサーバで実行（推奨）
ANY_CONSOLE_URL=http://localhost:8888 npm run test:e2e   # 起動済みサーバに対して実行
```

### サーバ状態を汚さない (**MUST**)

- セッション等を作るテストは、自分が作った分だけを必ず後始末する（`helpers.js` の `cleanupNewSessions` を使う。既存セッションには触れない）
- 使い捨てサーバモードでは tmux セッション名もランごとのユニークプレフィックス（`ANY_CONSOLE_TMUX_PREFIX`）で分離され、中断時の残りは global-teardown が自ラン分のみ一掃する。ただしこれは保険であり、各テストの後始末は省略しない
- 永続ファイルのパスは `server/src/paths.rs` 経由に限る（`server/AGENTS.md`）。直接組み立てると隔離が効かなくなる

## iOS シミュレータ（`tests/ios`）

`tests/ios/run.mjs` は、使い捨てサーバを起動し、iOS シミュレータの Mobile Safari を `safaridriver` で操作する。Playwright（Chromium）では分からない、本物の iOS Safari での表示崩れを見るためのもので、機能の挙動は E2E で担保する。

- 前提: macOS と Xcode、tmux、`npm run build`、`cargo build --release`、`sudo safaridriver --enable`
- スクリーンショットとサーバログは `ios-results/` に出る
- CI は `.github/workflows/ios-simulator.yml` で、`ui/` か `tests/ios/` を変えた main への push と workflow_dispatch のときだけ実行する（マージは止めない）

## ストレステスト（ローカル専用）

`tests/stress/concurrent-agents.mjs` は claude / codex の実 CLI を複数セッション同時起動し、セッション間の状態混線が無いこと（hook 用環境変数の隔離 — `server/src/tmux.rs` の regression チェック）・サーバの安定性・UI 表示を検証する。実 CLI を叩くため API コスト・実行時間がかかり、CI には含めない。E2E と同じ使い捨てサーバモードで動く（前提・詳細はスクリプト冒頭コメント）。

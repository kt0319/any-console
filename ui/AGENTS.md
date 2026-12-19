# ui/AGENTS.md

フロントエンド（Vue 3 + Pinia、TypeScript）の規約。ルートの `AGENTS.md` を前提とし、ここには `ui/` 固有のルールだけを書く。
検証コマンドはルートの「変更範囲に応じた必須検証」、テストの書き方は `tests/AGENTS.md` を参照。

## 注意ポイント (**MUST**)

- `app-bridge.ts` の `BUS_EVENTS` は ABC ソート順を維持する。新規イベントは辞書順で挿入する（`tests/ui/test_app_bridge.js` がソートを検証している）
- 新規 BUS_EVENT を足したら、`emit` と `on` の両方で使われているか確認する
- `utils/constants.ts` の値を変更したら frontend test を必ず実行する（タイミング系の数値はテストが前提にしている）

## 設計ルール

- **API endpoint** (**MUST**): `utils/endpoints.ts` を使う。URL のハードコード禁止
- **定数** (**MUST**): `setTimeout` / `setInterval` 等の時間値、ブレークポイント等の数値は `utils/constants.ts` に定義する。直書き禁止
- **Event bus 購読** (**SHOULD**): コンポーネント・composable から `app-bridge` を購読する時は `composables/useBusListener.ts` を使う（scope 破棄時に自動解除される）。`on` を直接呼ぶのはアプリ全体で生きるシングルトン購読のみ。API 呼び出しの結果を待ちたいミューテーション（checkout / stash 等）はバスで飛ばさず composable を直接 `await` する
- **API error** (**PREFER**): `apiGet(..., { errorMessage: "..." })` を優先する。`emit("toast:show")` の直接呼び出しは状況により可
- **Component size** (**SHOULD**): 300 行超のコンポーネントは責務分離を検討する（composables 抽出を優先）。単純な template 増加や、まとまった責務による増加は許容
- **リストの並べ替え** (**SHOULD**): 並べ替え可能な縦リストを新設する時は `composables/useListDragSort.ts` と `styles/drag-utils.css` の共通クラス（`.drag-handle` / `.drag-source` / `.drag-over-above` / `.drag-over-below`）を使い、独自のドラッグ実装を作らない。既存例は workspace Groups（`WorkspaceEditList.vue` / `useWorkspaceOrdering.ts`）。Tabs はネイティブ HTML5 DnD の別実装

## 入力デバイスと画面設計

- モバイルを主軸とし、PC はそれをサポートする形で提供する
  - Mobile: tap / swipe が基本
  - PC: モバイル UI を踏襲しつつ、補助的に keyboard shortcut / hover を使う
- 広い画面では情報密度を上げ、無意味な余白を増やさない
- タップターゲット: 推奨 44x44 px、最低 24x24 px。24px を使う場合は 10px 以上の余白を確保する
- iPhone 固有の手順・制約は `docs/IPHONE_QUICKSTART.md`、モバイルファーストの背景は DECISIONS.md ADR 5

## 多言語 (**MUST**)

背景は DECISIONS.md ADR 38。

- 画面に出す文言は `utils/i18n.ts` の `t(key, params)` を通す。新規・変更する文言は直書きしない。移行前の既存の直書きは、領域ごとに置き換える（まとめて直さない）
- キーは `ui/locales/en.ts`（基準）に足してから、`ja.ts` に同じキーを足す。キーは `area.name` の形。`tests/ui/test_locales.js` が欠落と `{param}` の不一致を検出する
- 文は、断片を連結せず、`{name}` つきの全文で持つ（言語で語順が変わる）
- サーバのエラーは、`code` があれば `error.<code>`、無ければ `detail`。表示は `utils/api-error.ts` の `extractApiError` を通す（`.detail` を直接出さない）。サーバに `code` を足すときは `ApiError::with_code`、`detail`（英語）は変えない
- 翻訳しない: ターミナル・git・エージェントの出力、ログ、利用者のデータ。Git の用語（pull / push / commit / branch など）は、どの言語の文でも英語のまま使う

## Confirm Rules (**MUST**)

破壊的操作は必ず確認ダイアログを挟む。対象: file delete / branch delete / commit 破棄・reset --hard / stash drop / force push / terminal session close / 設定リセット / token revoke。

- `useConfirm()` を使う。`window.confirm()` は使わない（**MUST NOT** — フォーカストラップ等を持つ独自実装に統一するため）
- メッセージは、何が起きるかを明示する（例: `Delete file "foo.txt"? This cannot be undone.`）。文言は `t()` を通す（上の「多言語」）。英語が基準
- 影響が特に大きい操作（force push、全消去など）は、対象名の入力など追加の確認ステップを検討する

## Dialog Rules (**MUST**)

`BaseDialog` を使うモーダルは次の形式に統一する。

- 右上に `DialogCloseButton` を置き、タイトルには `dialog-title-closable` を付けて×と重ならないようにする。タイトルが無い場合は本文側に付ける
- 閉じる操作は×・Esc・外側タップの 3 つ。**Cancel ボタンは置かない**（フッターは決定系のボタンのみ）
- 処理中に閉じさせたくない場合は `DialogCloseButton` の `disabled` を使う
- 新設したダイアログは a11y 検査（`expectNoA11yViolations()`）を通す（`tests/AGENTS.md`）

## CSS ルール

- **hover** は PC のみ。`@media (hover: hover) and (pointer: fine)` で guard する
- クリック可能要素は background / border などで視覚的に区別する。下線リンク風は使わない
- 状態変化は JS の class 切替（`.active` / `.selected` 等）で表現する
- `backdrop-filter` は使わない（**SHOULD NOT** — Safari 等で挙動が壊れるため。検証済みかつ代替手段がない場合のみ例外）

## アクセシビリティ

詳細・TODO は `docs/A11Y_AUDIT.md`、採用の背景は DECISIONS.md ADR 13。

- すべての操作にキーボードで到達可能であること (**MUST**)
- モーダルはフォーカストラップを実装し、Esc で閉じられること (**MUST**)
- アイコンのみのボタンには `aria-label` を付ける (**SHOULD**)。あわせて同じ文言の `data-tooltip` 属性を付ける (**SHOULD**) — ネイティブ `title` は表示が小さく遅いため、`utils/tooltip.ts` が body 直下に描画する共通ツールチップを使う
- 色のみで状態を示さない。アイコン・テキストを併用する (**SHOULD**)
- WCAG AA 相当のコントラストを目安にする (**PREFER**)

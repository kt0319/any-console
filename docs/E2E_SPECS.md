# E2E スペック一覧

`tests/e2e/*.spec.js` の対象一覧。実行方法・スモークの扱い・後始末などの規約は `tests/AGENTS.md`。

| スペック | 対象 |
|---|---|
| `smoke.spec.js` | 認証フロー（ログイン画面・不正トークン・メイン画面遷移・認証維持） |
| `api-contract.spec.js` | API ワイヤ契約（`detail` エラー形式・セキュリティヘッダ・静的配信キャッシュ規則・/auth/check /pair 応答形・WS 認証拒否・ログアウト）。UI を介さず request/WS で検証する |
| `settings.spec.js` | 設定モーダルの開閉（Esc / Close）とビュー遷移 |
| `settings-views.spec.js` | 設定モーダルの全ビュー遷移・Auth / Config File / System Info の表示 |
| `auth-devices.spec.js` | Auth ビューでのデバイス Revoke、Tokens ビューでの API トークンの作成 / 失効（確認ダイアログ経由。テスト作成分のみ操作し API で後始末） |
| `setup-link.spec.js` | CLI が発行する1回限りのサインイン用リンク（トークンなしのサインインと、2回目の拒否。使い捨てサーバモードのみ） |
| `setup-wizard.spec.js` | サインイン用リンクから初回設定の5画面を進め、登録・フック・Tailscale での公開（代役）がサーバに反映されること。すべて飛ばした場合と、スタート画面の一覧から1画面だけ開く場合（HOME ごと隔離したサーバを別に起動する。使い捨てサーバモードのみ） |
| `terminal.spec.js` | ターミナル起動・コマンド実行・タブ切替時の出力保持・タブクローズ確認ダイアログ・タブバー端のスクロールフェード |
| `session-menu.spec.js` | タブバーの +（Open Session）/ 歯車（Settings）オーバーレイの開閉・排他・設定ビューの掘り下げと復帰 |
| `detached-sessions.spec.js` | Detached sessions（タブの閉じるダイアログから Detach したセッション）の Detach → Open タブでの一覧表示 → 再アタッチ |
| `shortcuts.spec.js` | グローバルショートカット（⌘⇧N / ⌘⇧W） |
| `snippets.spec.js` | スニペットの追加・削除（モバイルの KeyboardBar Snippet タブ経由。テストで作った分を API で後始末） |
| `keyboard-history.spec.js` | Send History（モバイルの KeyboardBar History タブ）— 入力バーからの送信 → 履歴への記録 → 挿入 → 削除（履歴は localStorage のみのためサーバ側の後始末は不要） |
| `workspace.spec.js` | ワークスペース登録・重複 / 不正パスエラー・ジョブ選択ダイアログの開閉・Add Workspace 画面と Settings の Edit Workspaces からの Add group・削除（確認ダイアログ） |
| `workspace-panes.spec.js` | ワークスペース詳細（Files（ファイルのリネーム・削除含む） / Changes+Commit+Stash / History+Branches）・Edit Jobs でのジョブ追加とワークスペース一覧のジョブ選択ダイアログからの実行・ディープリンク（Commit / Stash は Changes 上部バーのボタンから開くダイアログ、保存済み Stash 一覧は Changes ペイン内の折りたたみ、Branches は History ペイン内） |
| `branch-remote.spec.js` | History ペイン内 Branches からの Push / Pull と、開いたままの History ペインへの他者コミットの反映 |
| `branch-empty-repo.spec.js` | コミット0（unborn branch）のリポジトリでも Branches に現在ブランチが表示される |
| `worktree.spec.js` | Branches タブの Remove worktree で、その worktree を開いていたセッションのタブが確認の上で閉じること |
| `dispatch.spec.js` | Dispatch（POST /dispatch でキューに投入した項目）のワークスペース詳細 Dispatch タブでの一覧表示・Run・Discard（一時 git リポジトリをワークスペース登録し、afterAll で後始末） |
| `job-auto-detect.spec.js` | 素のターミナルで前面実行したコマンドがジョブ定義と一致した際の自動タグ付け（ピークピルへのジョブ名表示・タブアイコンの即時切替え） |
| `split.spec.js` | タブドラッグによるターミナル分割（SplitModeSelector での軸切替えは `tests/ui/components/test_SplitModeSelector.js` で担保） |
| `modal-focus.spec.js` | ワークスペース詳細を閉じたあと、フォーカスが xterm に戻ること |
| `preview.spec.js` | Dev Server の検出（Server ピル）、自動の対象のプロセスだけ proxy が立つこと、確認ダイアログの Open で proxy を立ててアクセスできること |
| `git-actions.spec.js` | History の Reset / Revert / Cherry-pick / Merge / Rebase、Changes の Discard、Branches の Delete branch を画面から実行し、実リポジトリの結果で確認する |
| `session-list.spec.js` | セッション一覧の行でのタブ切替・クローズと、開いていない worktree の展開・起動 |
| `terminal-links.spec.js` | ターミナルの URL・パスをタップした時の、画面内の候補の切り替え（`< n/m >`） |
| `file-drop.spec.js` | ターミナルへのファイルドロップ（保存とパス入力。画像はサーバのクリップボードを書き換えるため対象外） |
| `docker.spec.js` | ワークスペース詳細の Docker タブ（`tests/e2e/fakebin/docker` の代役を使うため使い捨てサーバモードのみ） |
| `github.spec.js` | Issues / PRs / Actions タブ（`tests/e2e/fakebin/gh` の代役を使うため使い捨てサーバモードのみ） |
| `mobile.spec.js` | モバイルビューポート（375px）での主要フロー |
| `mobile-terminal.spec.js` | モバイルでのターミナル + KeyboardBar 表示 |

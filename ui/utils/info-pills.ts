import { t } from "./i18n.ts";

// Info Pills の種別定義テーブル。設定ストア・設定画面・ピル・peek アイコンはここから導出する。
// 追加時は server/src/settings.rs の INFO_PILL_FIELDS にも同じキーを足す（settings.rs のテストが整合を検証）。
// 並び順はデフォルト表示順。

export const INFO_PILLS = [
  {
    key: "files",
    get label() { return t("pill.workspace"); },
    get note() { return t("pill.workspaceNote"); },
    peekIcon: "mdi-folder-outline",
  },
  {
    key: "changes",
    get label() { return t("pill.changes"); },
    get note() { return t("pill.changesNote"); },
    peekIcon: "mdi-file-document-edit-outline",
  },
  {
    key: "branch",
    get label() { return t("pill.branches"); },
    get note() { return t("pill.branchesNote"); },
    peekIcon: "mdi-source-branch",
  },
  {
    key: "prs",
    get label() { return t("pill.githubPRs"); },
    get note() { return t("pill.githubPRsNote"); },
    peekIcon: "mdi-source-pull",
  },
  {
    key: "actions",
    get label() { return t("pill.githubActions"); },
    get note() { return t("pill.githubActionsNote"); },
    peekIcon: "mdi-cog-play-outline",
  },
  {
    key: "devserver",
    get label() { return t("pill.devServer"); },
    get note() { return t("pill.devServerNote"); },
    peekIcon: "mdi-server",
  },
  {
    key: "docker",
    get label() { return t("pill.docker"); },
    get note() { return t("pill.dockerNote"); },
    peekIcon: "mdi-docker",
  },
  {
    key: "issues",
    get label() { return t("pill.githubIssues"); },
    get note() { return t("pill.githubIssuesNote"); },
    peekIcon: "mdi-ticket-confirmation-outline",
  },
  {
    key: "add",
    get label() { return t("pill.addOpen"); },
    get note() { return t("pill.addOpenNote"); },
    peekIcon: "mdi-folder-plus-outline",
  },
  {
    key: "dispatch",
    get label() { return t("pill.dispatch"); },
    get note() { return t("pill.dispatchNote"); },
    peekIcon: "mdi-inbox-arrow-down-outline",
  },
];

export const INFO_PILL_FIELDS = INFO_PILLS.map((p) => p.key);

// ピル一覧に無いpeek専用キー（「検出されなくなった」通知・ジョブ自動検知で対応するピルが無い）。
const PEEK_ONLY_ICONS: Record<string, string> = { "devserver-stop": "mdi-server-off", job: "mdi-play-circle-outline", worktree: "mdi-source-branch" };

/** ピル本体・peek のアイコンクラス。対応ピルが無いキーは空文字（テンプレートが直接描画）。 */
export function peekIconForKey(key: string | null | undefined): string {
  if (key && key in PEEK_ONLY_ICONS) return PEEK_ONLY_ICONS[key];
  return INFO_PILLS.find((p) => p.key === key)?.peekIcon || "";
}

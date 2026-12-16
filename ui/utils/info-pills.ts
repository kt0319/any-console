// Info Pills の種別定義テーブル。設定ストア・設定画面・ピル・peek アイコンはここから導出する。
// 追加時は server/src/settings.rs の INFO_PILL_FIELDS にも同じキーを足す（settings.rs のテストが整合を検証）。
// 並び順はデフォルト表示順。

export const INFO_PILLS = [
  {
    key: "files",
    label: "Workspace",
    note: "Opens the files browser. Shown for any terminal with an active session, Git or not.",
    peekIcon: "mdi-folder-outline",
  },
  {
    key: "changes",
    label: "Changes",
    note: "Uncommitted file/insertion/deletion counts. Only shown while the workspace has uncommitted changes.",
    peekIcon: "mdi-file-document-edit-outline",
  },
  {
    key: "branch",
    label: "Branches",
    note: "Current branch name, with push/pull counts badged on top when the branch has commits to push or pull. Also opens commit history for the workspace.",
    peekIcon: "mdi-source-branch",
  },
  {
    key: "prs",
    label: "GitHub PRs",
    note: "Only shown when the current branch has an open GitHub pull request.",
    peekIcon: "mdi-source-pull",
  },
  {
    key: "actions",
    label: "GitHub Actions",
    note: "Only shown while the current branch's latest GitHub Actions run is running or failed (successful/other completed runs stay hidden).",
    peekIcon: "mdi-cog-play-outline",
  },
  {
    key: "devserver",
    label: "Dev Server",
    note: "Only shown when a dev server is auto-detected listening in this workspace's directory.",
    peekIcon: "mdi-server",
  },
  {
    key: "docker",
    label: "Docker",
    note: "Only shown while a Docker Compose container from this workspace's directory is running.",
    peekIcon: "mdi-docker",
  },
  {
    key: "issues",
    label: "GitHub Issues",
    note: "Only shown while the workspace has open GitHub issues.",
    peekIcon: "mdi-ticket-confirmation-outline",
  },
  {
    key: "add",
    label: "Add / Open",
    note: "Register or open the current directory as a workspace. Only shown for terminals not yet tied to a Git workspace.",
    peekIcon: "mdi-folder-plus-outline",
  },
  {
    key: "dispatch",
    label: "Dispatch",
    note: "Only shown when a /dispatch API request is waiting for approval against this workspace. Tapping it opens the request directly if there's just one, or the full queue if there are several.",
    peekIcon: "mdi-inbox-arrow-down-outline",
  },
];

export const INFO_PILL_FIELDS = INFO_PILLS.map((p) => p.key);

// ピル一覧に無いpeek専用キー（「検出されなくなった」通知・ジョブ自動検知で対応するピルが無い）。
const PEEK_ONLY_ICONS: Record<string, string> = { "devserver-stop": "mdi-server-off", job: "mdi-play-circle-outline" };

/** ピル本体・peek のアイコンクラス。対応ピルが無いキーは空文字（テンプレートが直接描画）。 */
export function peekIconForKey(key: string | null | undefined): string {
  if (key && key in PEEK_ONLY_ICONS) return PEEK_ONLY_ICONS[key];
  return INFO_PILLS.find((p) => p.key === key)?.peekIcon || "";
}

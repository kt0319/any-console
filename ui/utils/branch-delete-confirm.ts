import { t } from "./i18n.ts";

/**
 * ローカルブランチ一覧行の削除確認ダイアログを表示する。
 *
 * @param opts.worktreeDesc 指定時のみ「Remove worktree」選択肢を出す（このブランチに
 *   worktreeが紐づく場合のみ呼び出し側が渡す）。
 * @returns true: ローカルのみ削除 / "remote": ローカル+リモート削除 /
 *          "worktree": worktree削除 / false: キャンセル
 */
export function confirmDeleteBranch(
  confirm: (msg: string, opts?: object) => Promise<boolean | string>,
  branch: { name: string },
  opts: { worktreeDesc?: string } = {},
): Promise<boolean | string> {
  return confirm(t("branchDelete.confirm", { name: branch.name }), {
    extra: {
      label: t("branchDelete.localPlusRemote"),
      value: "remote",
      icon: "mdi-delete-sweep",
      desc: t("branchDelete.remoteDescription"),
    },
    ...(opts.worktreeDesc
      ? {
          extra2: {
            label: t("workspaceRow.removeWorktree"),
            value: "worktree",
            icon: "mdi-file-tree",
            desc: opts.worktreeDesc,
          },
        }
      : {}),
    ok: { label: t("branchDelete.localOnly"), icon: "mdi-delete", danger: true },
  });
}

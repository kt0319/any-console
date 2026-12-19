import { t } from "./i18n.ts";

/**
 * @param confirm `useConfirm()` から取得した confirm 関数。
 * @param canRemoveWorktree true のとき、worktree ごと削除する選択肢を足す（worktree のタブ用）。
 * @returns true: 閉じる確定 / "detach": デタッチを選択 / "worktree": worktree ごと削除を選択 / false: キャンセル
 */
export function confirmCloseTab(
  confirm: (msg: string, opts?: object) => Promise<boolean | string>,
  tab: { workspace?: string | null; label?: string },
  canRemoveWorktree = false,
): Promise<boolean | string> {
  const label = tab?.workspace || tab?.label || "terminal";
  return confirm(t("tabClose.confirm", { label }), {
    extra: {
      label: t("tabClose.detach"),
      value: "detach",
      icon: "mdi-minus-circle-outline",
      desc: t("tabClose.detachDescription"),
    },
    ...(canRemoveWorktree && {
      extra2: {
        label: t("workspaceRow.removeWorktree"),
        value: "worktree",
        icon: "mdi-file-tree",
        desc: t("tabClose.removeWorktreeDescription"),
      },
    }),
    ok: { label: t("tabClose.close"), icon: "mdi-close", danger: true },
  });
}

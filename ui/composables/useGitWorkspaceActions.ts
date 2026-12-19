import { t } from "../utils/i18n.ts";
import { emit } from "../app-bridge.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { invalidateStashCache } from "./useStashCache.ts";
import { useApi } from "./useApi.ts";
import { buildActionResult } from "../utils/git-remote.ts";

export function useGitWorkspaceActions() {
  const { apiCommand, wsEndpoint } = useApi();
  const workspaceStore = useWorkspaceStore();

  async function checkoutBranch(workspace: string, branch: string, remote?: boolean): Promise<boolean> {
    const { ok } = await apiCommand(wsEndpoint(workspace, "checkout"), { branch, remote }, { errorMessage: t("git.checkoutFailed") });
    if (!ok) return false;
    workspaceStore.fetchStatuses();
    return true;
  }

  async function stashSave(workspace: string): Promise<boolean> {
    const { ok, data } = await apiCommand(wsEndpoint(workspace, "stash"), { include_untracked: true }, { errorMessage: t("git.stashSaveFailed") });
    if (!ok) return false;
    invalidateStashCache(workspace);
    emit("git:actionResult", { wsName: workspace, result: buildActionResult(t("git.stashSaved"), data?.stdout?.trim() || "") });
    emit("git:historyInvalidated");
    return true;
  }

  // コンフリクト解消の中止（merge / rebase / cherry-pick / revert のうち進行中のもの）
  async function abortOperation(workspace: string, operation: string): Promise<boolean> {
    const { ok } = await apiCommand(wsEndpoint(workspace, "abort-operation"), {}, { errorMessage: t("git.abortFailed", { operation }) });
    if (!ok) return false;
    workspaceStore.fetchStatuses();
    emit("git:actionResult", { wsName: workspace, result: buildActionResult(t("git.aborted", { operation }), "") });
    emit("git:historyInvalidated");
    return true;
  }

  async function markResolved(workspace: string, path: string): Promise<boolean> {
    const { ok } = await apiCommand(wsEndpoint(workspace, "mark-resolved"), { path }, { errorMessage: t("git.markResolvedFailed") });
    if (!ok) return false;
    workspaceStore.fetchStatuses();
    emit("git:actionResult", { wsName: workspace, result: buildActionResult(t("git.markedResolved"), path) });
    emit("git:historyInvalidated");
    return true;
  }

  return { checkoutBranch, stashSave, abortOperation, markResolved };
}

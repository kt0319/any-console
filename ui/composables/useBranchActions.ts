import { ref } from "vue";
import { useApi } from "./useApi.ts";
import { useWorkspace } from "./useWorkspace.ts";
import { useConfirm } from "./useConfirm.ts";
import { confirmIrreversible } from "../utils/confirm-irreversible.ts";
import { confirmDeleteBranch } from "../utils/branch-delete-confirm.ts";
import { t } from "../utils/i18n.ts";
import { useToast } from "./useToast.ts";
import { useGitRemoteAction } from "./useGitRemoteAction.ts";
import { useWorktreeRemove } from "./useWorktreeRemove.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useWorktreeCleanup } from "./useWorktreeCleanup.ts";
import { useWorkspaceBranchCreate } from "./useWorkspaceBranchCreate.ts";
import { worktreeResidueNote, worktreeWorkspaceName } from "../utils/worktree.ts";
import { emit } from "../app-bridge.ts";
import { buildActionResult } from "../utils/git-remote.ts";
import type { useBranchList } from "./useBranchList.ts";

type BranchEntry = { name: string, current?: boolean, remote?: boolean };
type WorktreeEntry = { worktree_branch?: string, branch?: string, name?: string, path?: string, workspace?: string };

export function useBranchActions(branchList: ReturnType<typeof useBranchList>) {
  const { apiCommand, wsEndpoint } = useApi();
  const { removeWorktreeRequest } = useWorktreeRemove();
  const { withWorkspace } = useWorkspace();
  const { confirm } = useConfirm();
  const toast = useToast();
  const { gitAction, isRunning } = useGitRemoteAction();
  const workspaceStore = useWorkspaceStore();
  const { findResidue, cleanupResidue } = useWorktreeCleanup();
  const { createBranchIn, createWorktreeIn } = useWorkspaceBranchCreate();

  const { loadBranchList, loadWorktrees, loadRemoteBranches, remoteLoaded, invalidateRemoteCache, linkedWorktree } = branchList;

  const isFetchingRemote = ref(false);

  async function createBranch(name: string) {
    await withWorkspace(async (workspace) => {
      if (!await createBranchIn(workspace, name)) return;
      await loadBranchList();
    });
  }

  async function createWorktree(branchName: string) {
    await withWorkspace(async (workspace) => {
      if (!await createWorktreeIn(workspace, branchName)) return;
      await loadBranchList();
    });
  }

  type Residue = { openTabs: any[], detachedSessions: any[], devServers: any[] };

  async function removeWorktreeNow(workspace: string, wt: WorktreeEntry, residue: Residue) {
    if (!await removeWorktreeRequest(workspace, wt)) return;
    await cleanupResidue(residue);
    await workspaceStore.fetchWorkspaces();
    await loadWorktrees();
  }

  async function pushBranch(branch: BranchEntry) {
    await withWorkspace(async (workspace) => {
      await gitAction(workspace, "push-branch", { branch: branch.name });
      await loadBranchList();
      emit("git:historyInvalidated");
    });
  }

  function isPushing(branch: BranchEntry) {
    return isRunning(workspaceStore.selectedWorkspace, "push-branch", branch.name);
  }

  async function pullBranch(branch: BranchEntry) {
    if (!branch.current) {
      toast.info(t("branch.switchToPull", { name: branch.name }));
      return;
    }
    await withWorkspace(async (workspace) => {
      await gitAction(workspace, "pull");
      await loadBranchList();
      emit("git:historyInvalidated");
    });
  }

  async function performDeleteBranch(workspace: string, branch: BranchEntry, remote: boolean): Promise<boolean> {
    const { ok } = await apiCommand(wsEndpoint(workspace, "delete-branch"), { branch: branch.name, remote }, {
      errorMessage: remote ? t("branch.deleteRemoteFailed") : t("branch.deleteFailed"),
    });
    if (ok && remote) invalidateRemoteCache(workspace);
    return ok;
  }

  async function deleteBranch(branch: BranchEntry) {
    await withWorkspace(async (workspace) => {
      const prompt = t(branch.remote ? "branch.deleteConfirmRemote" : "branch.deleteConfirmLocal", { name: branch.name });
      if (!await confirmIrreversible(confirm, prompt)) return;
      if (!await performDeleteBranch(workspace, branch, !!branch.remote)) return;
      await loadBranchList();
      emit("git:historyInvalidated");
      await fetchRemote();
    });
  }

  async function deleteLocalBranch(branch: BranchEntry) {
    // linkedWorktree は index signature 由来で unknown のため WorktreeEntry として扱う（他箇所と同じ）
    const wt = linkedWorktree(branch) as WorktreeEntry | null;
    await withWorkspace(async (workspace) => {
      let residue: Residue | null = null;
      let worktreeDesc: string | undefined;
      if (wt) {
        const wsName = wt.workspace || wt.name || worktreeWorkspaceName(workspace, wt.branch);
        residue = await findResidue(wt, wsName);
        const note = worktreeResidueNote({
          openTabs: residue.openTabs.length,
          detachedSessions: residue.detachedSessions.length,
          devServers: residue.devServers.length,
        });
        worktreeDesc = note
          ? t("branch.worktreeDirectoryDeletedWithNote", { note })
          : t("branch.worktreeDirectoryDeleted");
      }
      const choice = await confirmDeleteBranch(confirm, branch, { worktreeDesc });
      if (choice === false) return;
      if (choice === "worktree") {
        if (!wt || !residue) return;
        await removeWorktreeNow(workspace, wt, residue);
        return;
      }
      if (!await performDeleteBranch(workspace, branch, false)) return;
      if (choice === "remote") {
        await performDeleteBranch(workspace, branch, true);
      }
      await loadBranchList();
      emit("git:historyInvalidated");
      await fetchRemote();
    });
  }

  async function backgroundFetch() {
    await withWorkspace(async (workspace) => {
      try {
        await apiCommand(wsEndpoint(workspace, "fetch"));
      } catch (e) {
        console.error("background fetch failed:", e);
      }
    });
  }

  async function fetchRemote() {
    if (isFetchingRemote.value) return;
    isFetchingRemote.value = true;
    try {
      await withWorkspace(async (workspace) => {
        const { ok } = await apiCommand(wsEndpoint(workspace, "fetch"), {}, {
          errorMessage: t("branch.fetchFailed"),
        });
        if (!ok) return;
        remoteLoaded.value = false;
        await loadBranchList();
        await loadRemoteBranches();
        emit("git:actionResult", { wsName: workspace, result: buildActionResult(t("branch.fetched")) });
      });
    } finally {
      isFetchingRemote.value = false;
    }
  }

  return {
    isFetchingRemote,
    isRunning,
    isPushing,
    createBranch,
    createWorktree,
    pushBranch,
    pullBranch,
    deleteBranch,
    deleteLocalBranch,
    backgroundFetch,
    fetchRemote,
  };
}

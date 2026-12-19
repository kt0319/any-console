import { t } from "../utils/i18n.ts";
import { useApi } from "./useApi.ts";
import { useWorkspace } from "./useWorkspace.ts";
import { useConfirm } from "./useConfirm.ts";
import { usePrompt } from "./usePrompt.ts";

type CommitEntry = { hash: string, fullHash: string };

export function useGitHistoryAction() {
  const { withWorkspace } = useWorkspace();
  const { apiWithPeek, wsEndpoint } = useApi();
  const { confirm } = useConfirm();
  const { prompt } = usePrompt();

  async function runAndPeek(
    workspace: string,
    action: string,
    body: Record<string, any>,
    { headline, detail, errorMessage }: { headline: string, detail: string, errorMessage: string },
  ) {
    await apiWithPeek(wsEndpoint(workspace, action), body, { wsName: workspace, headline, detail, errorMessage });
  }

  async function confirmAndRun(msg: string, fn: (ws: string) => Promise<void>, closeFn?: () => void) {
    await withWorkspace(async (workspace) => {
      if (!await confirm(msg)) return;
      closeFn?.();
      await fn(workspace);
    });
  }

  async function execAction(action: string, entry: CommitEntry, closeFn?: () => void) {
    const shortHash = entry.hash;
    await confirmAndRun(
      t("gitAction.executeConfirm", { action, hash: shortHash }),
      (ws) => runAndPeek(ws, action, { commit_hash: entry.fullHash }, {
        headline: t("gitAction.done", { action }),
        detail: shortHash,
        errorMessage: t("gitAction.failed", { action }),
      }),
      closeFn,
    );
  }

  // Soft/Mixed/Hardの3択を1つのダイアログで選ばせる。OK を Soft（安全側）に割り当て、Mixed/Hard は extra/extra2 ボタンを使う
  async function execReset(entry: CommitEntry, closeFn?: () => void) {
    const shortHash = entry.hash;
    const choice = await confirm(t("gitAction.resetConfirm", { hash: shortHash }), {
      ok: { label: "Soft" },
      extra: { label: "Mixed", value: "mixed" },
      extra2: {
        label: "Hard", value: "hard", icon: "mdi-alert-outline",
        desc: t("gitAction.hardWarning"),
      },
    });
    if (choice === false) return;
    const mode = choice === true ? "soft" : choice;
    await withWorkspace(async (workspace) => {
      closeFn?.();
      await runAndPeek(workspace, "reset", { commit_hash: entry.fullHash, mode }, {
        headline: t("gitAction.resetDone", { mode }),
        detail: shortHash,
        errorMessage: t("gitAction.resetFailed", { mode }),
      });
    });
  }

  async function execCreateBranch(entry: CommitEntry, closeFn?: () => void) {
    await withWorkspace(async (workspace) => {
      const branchName = await prompt({
        title: t("gitAction.createBranchTitle"),
        message: t("gitAction.createBranchMessage"),
        initialValue: "",
        placeholder: "feature/example",
      });
      if (!branchName) return;
      closeFn?.();
      await runAndPeek(workspace, "create-branch", { branch: branchName, start_point: entry.fullHash }, {
        headline: t("gitAction.branchCreated"),
        detail: branchName,
        errorMessage: t("gitAction.createBranchFailed"),
      });
    });
  }

  async function execMerge(branch: string, closeFn?: () => void) {
    await confirmAndRun(
      t("gitAction.mergeConfirm", { branch }),
      (ws) => runAndPeek(ws, "merge", { branch }, {
        headline: t("gitAction.merged"),
        detail: branch,
        errorMessage: t("gitAction.mergeFailed"),
      }),
      closeFn,
    );
  }

  async function execRebase(branch: string, closeFn?: () => void) {
    await confirmAndRun(
      t("gitAction.rebaseConfirm", { branch }),
      (ws) => runAndPeek(ws, "rebase", { branch }, {
        headline: t("gitAction.rebased"),
        detail: t("gitAction.rebasedOnto", { branch }),
        errorMessage: t("gitAction.rebaseFailed"),
      }),
      closeFn,
    );
  }

  return { execAction, execReset, execCreateBranch, execMerge, execRebase };
}

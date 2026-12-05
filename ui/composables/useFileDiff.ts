import { ref, watch } from "vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useGitStore } from "../stores/git.ts";
import { useApi } from "./useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { colorDiff, escapeDiffHtml } from "../utils/diff-color.ts";
import { workspaceDownloadPath, workspaceFileContentPath } from "../utils/endpoints.ts";
import { isNewFileDiffStatus } from "../utils/git.ts";
import { withMediaUrl } from "../utils/media-preview.ts";

export function useFileDiff({ getDiffFile, getDiffMessage, getDiffCommitHash }: {
  getDiffFile: () => string | null,
  getDiffMessage: () => string | null,
  getDiffCommitHash: () => string | null,
}) {
  const workspaceStore = useWorkspaceStore();
  const gitStore = useGitStore();
  const { apiGet } = useApi();

  const diffHtml = ref("");
  const diffNewFileContent = ref<Record<string, any> | null>(null);

  // 同じパスが別コミットにも存在すると diffFile だけでは再取得されないため、commitHash も監視する。
  watch([getDiffFile, getDiffCommitHash], async ([file]) => {
    diffNewFileContent.value = null;
    if (!file) { diffHtml.value = ""; return; }
    const chunk = gitStore.diffChunks[file];
    if (chunk) {
      diffHtml.value = `<pre>${colorDiff(chunk)}</pre>`;
      return;
    }
    const workspace = workspaceStore.selectedWorkspace;
    if (isNewFileDiffStatus(gitStore.diffFileStatuses[file] || "") && workspace) {
      try {
        const { ok, data } = await getWithRetry(apiGet, workspaceFileContentPath(workspace, file));
        if (ok && data) {
          diffNewFileContent.value = withMediaUrl(data, workspaceDownloadPath(workspace, file));
          diffHtml.value = "";
          return;
        }
      } catch {}
    }
    diffHtml.value = "";
  }, { immediate: true });

  watch(getDiffMessage, (msg) => {
    if (msg) {
      diffHtml.value = `<div class="text-muted-center">${escapeDiffHtml(msg)}</div>`;
    }
  }, { immediate: true });

  return {
    diffHtml,
    diffNewFileContent,
  };
}

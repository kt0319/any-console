<template>
  <div class="git-changes-pane-wrapper pane-fill">
    <div class="diff-top-bar">
      <div v-if="actionButtons.length" class="diff-actions">
        <button
          v-for="action in actionButtons"
          :key="action.label"
          type="button"
          :class="action.class || ''"
          :disabled="action.disabled?.()"
          :data-tooltip="action.tooltip?.()"
          @click="action.handler"
        >{{ action.label }}</button>
        <button v-if="operation" type="button" class="diff-abort-btn" @click="confirmAndAbort">{{ t("git.abortOperation", { operation }) }}</button>
      </div>
      <div v-if="files.length" class="diff-bar-right">
        <span class="diff-total-numstat">
          <template v-for="part in summaryParts" :key="part.key"><span :class="part.className">{{ part.text }}</span>{{ " " }}</template>
          <span v-html="totalNumstat"></span>
        </span>
        <button
          type="button"
          class="diff-expand-btn hover-bg"
          :class="{ active: boxList?.allExpanded }"
          @click="boxList?.toggleAll()"
        >
          <span class="mdi" :class="boxList?.allExpanded ? 'mdi-unfold-less-horizontal' : 'mdi-unfold-more-horizontal'" aria-hidden="true"></span>
          <span class="diff-expand-label">
            <span v-for="label in toggleAllLabels" :key="label" :class="{ 'diff-expand-label-hidden': label !== toggleAllCurrentLabel }">{{ label }}</span>
          </span>
        </button>
      </div>
    </div>
    <div class="diff-file-list">
      <div v-if="isLoading" class="text-muted-center loading-dots">{{ t("common.loadingDots") }}</div>
      <div v-else-if="loadError" class="text-muted-center">{{ loadError }}</div>
      <div v-else-if="files.length === 0" class="text-muted-center">{{ t("git.noChanges") }}</div>
      <DiffFileBoxList v-else ref="boxList" :key="listedWorkspace" :files="files" :diffChunks="diffChunks" :newFileContents="newFileContents" resolvable @navigate="selectFile" @resolve="confirmAndMarkResolved" />
    </div>
    <GitCommitDialog ref="commitDialog" />
  </div>
</template>

<script setup lang="ts">
import { t, tp } from "../utils/i18n.ts";
import { ref, computed } from "vue";
import DiffFileBoxList from "./DiffFileBoxList.vue";
import GitCommitDialog from "./GitCommitDialog.vue";
import { emit } from "../app-bridge.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { useToast } from "../composables/useToast.ts";
import { useGitDiff } from "../composables/useGitDiff.ts";
import { useGitWorkspaceActions } from "../composables/useGitWorkspaceActions.ts";
import { useWorkspace } from "../composables/useWorkspace.ts";
import { buildNumstatHtml, buildStatusCountItems, isUnmergedDiffStatus, summarizeDiffFiles } from "../utils/git.ts";
import { type AsyncState, asyncError, asyncLoading, asyncReady, asyncValueOr, isAsyncPending } from "../utils/async-state.ts";

const { fetchWorkingTreeDiff, fetchCommitDiff } = useGitDiff();
const { getWorkspace } = useWorkspace();
const { stashSave, abortOperation, markResolved } = useGitWorkspaceActions();
const { confirm } = useConfirm();
const toast = useToast();

interface DiffFileRow {
  path: string;
  status: string;
  numstat?: string;
  insertions?: number;
  deletions?: number;
}

interface DiffActionButton {
  label: string;
  class?: string;
  disabled?: () => boolean;
  tooltip?: () => string | undefined;
  handler: () => void;
}

const diffState = ref<AsyncState<DiffFileRow[]>>(asyncLoading());
const files = computed(() => asyncValueOr(diffState.value, [] as DiffFileRow[]));
const isLoading = computed(() => isAsyncPending(diffState.value));
const loadError = computed(() => (diffState.value.status === "error" ? diffState.value.error : ""));
const diffChunks = ref<Record<string, string>>({});
const newFileContents = ref<Record<string, Record<string, any>>>({});
const listedWorkspace = ref("");
const isWorkingTree = ref(false);
const actionButtons = ref<DiffActionButton[]>([]);
const operation = ref<string | null>(null);
const commitDialog = ref<InstanceType<typeof GitCommitDialog> | null>(null);
const boxList = ref<InstanceType<typeof DiffFileBoxList> | null>(null);

const hasNoChanges = computed(() => files.value.length === 0);
const hasUnresolvedConflicts = computed(() => files.value.some((f) => isUnmergedDiffStatus(f.status)));
const summary = computed(() => summarizeDiffFiles(files.value));
const summaryParts = computed(() => buildStatusCountItems(summary.value.statusCounts).map(({ label, count, className }) => ({
  key: label, text: `${count}${label}`, className: ["diff-status-count", className],
})));
const toggleAllLabels = computed(() => [t("git.expandAll"), t("git.collapseAll")]);
const toggleAllCurrentLabel = computed(() => (boxList.value?.allExpanded ? t("git.collapseAll") : t("git.expandAll")));
const totalNumstat = computed(() => buildNumstatHtml(summary.value.insertions, summary.value.deletions));

async function confirmAndAbort() {
  const workspace = getWorkspace();
  const current = operation.value;
  if (!workspace || !current) return;
  await confirm(t("git.abortConfirm", { operation: current }), {
    ok: { label: t("git.abortOperation", { operation: current }), danger: true },
    busyLabel: t("git.aborting"),
    run: async () => {
      if (await abortOperation(workspace, current)) await loadWorkingTreeDiff();
    },
  });
}

async function confirmAndMarkResolved(file: DiffFileRow) {
  const workspace = getWorkspace();
  if (!workspace) return;
  await confirm(t("git.markResolvedConfirm", { path: file.path }), {
    ok: { label: t("git.markResolved") },
    busyLabel: t("git.staging"),
    run: async () => {
      if (await markResolved(workspace, file.path)) await loadWorkingTreeDiff();
    },
  });
}

async function confirmAndStash() {
  const workspace = getWorkspace();
  if (!workspace) return;
  // コンフリクトが未解決だと git stash は「needs merge / could not write index」で失敗する
  const unmergedPaths = files.value.filter((f) => isUnmergedDiffStatus(f.status)).map((f) => f.path);
  if (unmergedPaths.length > 0) {
    toast.error(tp("git.stashBlocked", unmergedPaths.length, { paths: `${unmergedPaths.slice(0, 3).join(", ")}${unmergedPaths.length > 3 ? ", ..." : ""}` }));
    return;
  }
  const count = files.value.length;
  await confirm(tp("git.stashConfirm", count), {
    ok: { label: t("git.stash") },
    busyLabel: t("git.stashing"),
    run: async () => {
      if (await stashSave(workspace)) await loadWorkingTreeDiff();
    },
  });
}

function selectFile(file: DiffFileRow) {
  emit("git:selectDiffFile", { path: file.path, isWorkingTree: isWorkingTree.value });
}

async function loadWorkingTreeDiff() {
  const workspace = getWorkspace();
  if (!workspace) {
    diffState.value = asyncError(t("git.noWorkspace"));
    return;
  }
  const isRefreshingShownList = isWorkingTree.value && listedWorkspace.value === workspace && diffState.value.status === "ready";
  if (!isRefreshingShownList) diffState.value = asyncLoading();
  listedWorkspace.value = workspace;
  isWorkingTree.value = true;
  actionButtons.value = [
    {
      label: t("git.commit"),
      class: "primary",
      disabled: () => hasNoChanges.value || hasUnresolvedConflicts.value,
      tooltip: () => (hasUnresolvedConflicts.value ? t("git.commitBlockedTooltip") : undefined),
      handler: () => commitDialog.value?.open(),
    },
    { label: t("git.stash"), disabled: () => hasNoChanges.value, handler: confirmAndStash },
  ];
  try {
    const result = await fetchWorkingTreeDiff();
    if (!result) {
      diffState.value = asyncError(t("git.loadFailed"));
      return;
    }
    diffChunks.value = result.diffChunks;
    newFileContents.value = result.newFileContents;
    operation.value = result.operation;
    diffState.value = asyncReady(result.fileList);
  } catch (e) {
    diffState.value = asyncError(t("git.loadFailed"));
    console.error("diff load failed:", e);
  }
}

async function loadCommitDiff(hash: string) {
  diffState.value = asyncLoading();
  isWorkingTree.value = false;
  operation.value = null;
  try {
    const result = await fetchCommitDiff(hash);
    if (!result) {
      diffState.value = asyncError(t("git.loadCommitDiffFailed"));
      return;
    }
    diffChunks.value = result.diffChunks;
    newFileContents.value = {};
    diffState.value = asyncReady(result.fileList);
    actionButtons.value = [];
  } catch (e) {
    diffState.value = asyncError(t("git.loadCommitDiffFailed"));
    console.error("commit diff load failed:", e);
  }
}

defineExpose({ loadWorkingTreeDiff, loadCommitDiff });
</script>

<style scoped>

.diff-top-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 6px;
  padding: 4px 10px;
  flex-shrink: 0;
}

.diff-bar-right {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.diff-total-numstat {
  font-size: 11px;
  font-weight: 700;
  white-space: nowrap;
  display: inline-flex;
  gap: 4px;
}

.diff-expand-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 36px;
  min-height: 0;
  padding: 0 8px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  color: var(--text-primary);
}

.diff-expand-label {
  display: grid;
}

.diff-expand-label > span {
  grid-area: 1 / 1;
  text-align: center;
}

.diff-expand-label-hidden {
  visibility: hidden;
}

.diff-expand-btn.active {
  background: var(--accent-bg-20);
  border-color: var(--accent);
  color: var(--accent);
}

.diff-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.diff-actions .diff-abort-btn {
  color: var(--error);
  border-color: var(--error);
}

.diff-actions button {
  flex: 0 0 auto;
  width: auto;
  font-size: 13px;
  padding: 0 10px;
  height: 36px;
  min-height: 0;
}


.diff-file-list {
  display: flex;
  flex-direction: column;
  gap: 0;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
  flex: 1 1 auto;
  min-height: 0;
}


</style>

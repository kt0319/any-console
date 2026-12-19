<template>
  <div class="git-branch-pane-wrapper pane-fill">
    <BaseDialog :visible="addModalOpen" :z-index="DIALOG_Z_INDEX_RAISED" @dismiss="closeAddModal">
      <div class="branch-add-dialog dialog-box" role="dialog" aria-modal="true" :aria-label="t('branch.addDialogLabel')">
        <DialogCloseButton @close="closeAddModal" />
        <div class="dialog-title dialog-title-closable">{{ t("branch.add") }}</div>
        <div class="branch-add-radio-group">
          <label class="branch-add-radio-label">
            <input type="radio" v-model="addType" value="branch" />
            <span class="mdi mdi-source-branch"></span> {{ t("branch.typeBranch") }}
          </label>
          <p class="branch-add-dialog-desc">{{ t("branch.typeBranchDescription") }}</p>
          <label class="branch-add-radio-label">
            <input type="radio" v-model="addType" value="worktree" />
            <span class="mdi mdi-file-tree"></span> {{ t("branch.typeWorktree") }}
          </label>
          <p class="branch-add-dialog-desc">{{ t("branch.typeWorktreeDescription") }}</p>
        </div>
        <input
          v-model="addName"
          class="form-input"
          type="text"
          placeholder="feature/example"
          autocomplete="off"
          autocapitalize="off"
          autocorrect="off"
          spellcheck="false"
          @keydown.enter="(e) => runUnlessComposing(e, submitAddModal)"
          @keydown.esc="(e) => runUnlessComposing(e, closeAddModal)"
        />
        <div class="dialog-buttons">
          <button class="dialog-btn dialog-btn-ok" :disabled="!addName.trim()" @click="submitAddModal">{{ t("branch.create") }}</button>
        </div>
      </div>
    </BaseDialog>
    <div class="modal-scroll-body" ref="branchListEl" :class="{ 'is-fetching': isBusy }">
        <div
          v-for="branch in localBranches"
          :key="'local-' + branch.name"
          v-show="branch.current || expanded"
          :class="['branch-item', { current: branch.current, merged: branch.merged, 'branch-item-no-border': branch.current && !expanded }]"
          :aria-expanded="branch.current ? expanded : undefined"
          @click="onRowClick(branch)"
        >
          <div class="branch-item-name text-ellipsis-flex">
            <span
              v-if="linkedWorktree(branch)"
              class="mdi mdi-file-tree branch-worktree-icon"
              :aria-label="t('branch.hasWorktree')"
              :data-tooltip="t('branch.hasWorktree')"
            ></span>
            <span :class="{ 'branch-name-merged': branch.merged }">{{ branch.name }}</span>
            <span v-if="branch.merged" class="branch-merged-badge" :data-tooltip="t('branch.mergedTooltip')">{{ t("branch.merged") }}</span>
            <span v-if="branch.isDefault" class="branch-default-badge" :data-tooltip="t('branch.defaultTooltip')">{{ t("branch.default") }}</span>
            <span v-if="branch.current"> ✓</span>
          </div>
          <div class="branch-item-actions" @click.stop>
            <GitActionBtn
              v-if="canPull(branch)"
              icon="pull"
              :title="branch.current ? t('git.pull') : t('branch.pullElsewhereTooltip')"
              :count="branch.behind || undefined"
              :disabled="!branch.current"
              :running="isRunning(workspaceStore.selectedWorkspace, 'pull')"
              btn-class="pull-btn has-count"
              @action="pullBranch(branch)"
            />
            <GitActionBtn
              v-if="canPush(branch)"
              icon="push"
              :title="t('git.push')"
              :count="branch.ahead || undefined"
              :running="isPushing(branch)"
              btn-class="push-btn has-count"
              @action="pushBranch(branch)"
            />
            <button
              v-if="!branch.current"
              type="button"
              class="commit-action-item commit-action-danger branch-delete-btn"
              :aria-label="t('branch.delete')"
              :data-tooltip="t('branch.delete')"
              @click="deleteLocalBranch(branch)"
            ><span class="mdi mdi-trash-can-outline"></span></button>
          </div>
          <span
            v-if="branch.current"
            class="mdi branch-summary-caret"
            :class="expanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"
            aria-hidden="true"
          ></span>
        </div>
        <div v-if="remoteLoaded" v-show="expanded">
          <div
            v-for="branch in remoteBranches"
            :key="'remote-' + branch.name"
            class="branch-item remote-only"
            @click="selectBranch(branch)"
          >
            <div class="branch-item-name text-ellipsis-flex">{{ branch.name }}</div>
            <div class="branch-item-actions" @click.stop>
              <button
                type="button"
                class="commit-action-item commit-action-danger branch-delete-btn"
                :aria-label="t('branch.delete')"
                :data-tooltip="t('branch.delete')"
                @click="deleteBranch(branch)"
              ><span class="mdi mdi-trash-can-outline"></span></button>
            </div>
          </div>
          <div v-if="remoteBranches.length === 0" class="branch-item-empty">{{ t("branch.noRemote") }}</div>
        </div>
        <div v-show="expanded" class="branch-summary-toolbar">
          <button
            type="button"
            class="branch-summary-add-btn hover-bg-text"
            :aria-label="t('branch.addBranchOrWorktree')"
            :data-tooltip="t('branch.addBranchOrWorktree')"
            @click="openAddModal"
          ><span class="mdi mdi-plus"></span> {{ t("branch.add") }}</button>
          <button
            type="button"
            class="branch-summary-fetch-btn hover-bg-text"
            :aria-label="t('branch.fetch')"
            :data-tooltip="t('branch.fetchTooltip')"
            @click="fetchRemote"
          ><span class="mdi mdi-refresh"></span> {{ t("branch.fetch") }}</button>
        </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { DIALOG_Z_INDEX_RAISED } from "../utils/constants.ts";
import { ref, computed, inject, watch } from "vue";
import { useBranchList } from "../composables/useBranchList.ts";
import { useBranchActions } from "../composables/useBranchActions.ts";
import { useBranchAddDialog } from "../composables/useBranchAddDialog.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { useGitWorkspaceActions } from "../composables/useGitWorkspaceActions.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import BaseDialog from "./BaseDialog.vue";
import DialogCloseButton from "./DialogCloseButton.vue";
import GitActionBtn from "./GitActionBtn.vue";
import { canPull, canPush, type LocalBranch, type RemoteBranch } from "../utils/git-branch.ts";
import { worktreeWorkspaceName } from "../utils/worktree.ts";
import { emit } from "../app-bridge.ts";
import { runUnlessComposing } from "../utils/keyboard-event.ts";

defineProps({
  expanded: { type: Boolean, default: false },
});
const branchEmit = defineEmits(["count", "toggle"]);

const workspaceStore = useWorkspaceStore();
const { confirm } = useConfirm();
const { checkoutBranch } = useGitWorkspaceActions();
const closeWorkspaceDetail = inject<((tabId?: number | null) => void) | undefined>("closeWorkspaceDetail", undefined);

const branchList = useBranchList();
const {
  localBranches,
  remoteBranches,
  remoteLoaded,
  isSwitchingBranch,
  branches,
  linkedWorktree,
  loadBranchList,
} = branchList;

const {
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
} = useBranchActions(branchList);

const isBusy = computed(() => isFetchingRemote.value || isSwitchingBranch.value);
const branchListEl = ref<HTMLElement | null>(null);

const {
  addModalOpen,
  addType,
  addName,
  openAddModal,
  closeAddModal,
  submitAddModal,
} = useBranchAddDialog({ createBranch, createWorktree });

// 現在ブランチの行はセレクトボックスの先頭項目 兼 開閉トグル（元々no-opだった現在ブランチのクリックを転用）。
function onRowClick(branch: LocalBranch | RemoteBranch) {
  if (branch.current) {
    branchEmit("toggle");
    return;
  }
  selectBranch(branch);
}

async function selectBranch(branch: LocalBranch | RemoteBranch) {
  if (branch.current) return;
  const wt = linkedWorktree(branch);
  if (wt) {
    if (!await confirm(t("branch.openWorktreeConfirm", { name: branch.name }))) return;
    openWorktree(wt);
    return;
  }
  const workspace = workspaceStore.selectedWorkspace;
  if (!workspace) return;
  isSwitchingBranch.value = true;
  let switched = false;
  try {
    switched = await checkoutBranch(workspace, branch.name, branch.remote);
  } finally {
    isSwitchingBranch.value = false;
  }
  if (switched) closeWorkspaceDetail?.();
}

function switchToWorkspace(name: string) {
  const ws = workspaceStore.allWorkspaces.find((w) => w.name === name);
  emit("modal:close");
  emit("terminal:launch", { workspace: name, icon: ws?.icon, iconColor: ws?.icon_color });
}

function openWorktree(wt: Record<string, unknown>) {
  // /worktrees API由来のwtは明示登録されたworktreeでしかworkspaceが埋まらない（useBranchActions.tsのremoveWorktreeと同じ）。
  // 未登録でも base+branch から動的worktreeワークスペース名を組み立てて開く。
  const wsName = (wt.workspace as string) || worktreeWorkspaceName(workspaceStore.selectedWorkspace, wt.branch as string);
  if (wsName) switchToWorkspace(wsName);
}

watch(branches, (list) => {
  branchEmit("count", list.filter((b) => !b.remote).length);
});

defineExpose({ load: loadBranchList, backgroundFetch, openAddModal, fetchRemote });
</script>

<style scoped>

.branch-add-dialog-desc {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  margin: 2px 0 0 24px;
}

.branch-add-radio-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.branch-add-radio-label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: var(--text-primary);
  cursor: pointer;
}

.branch-add-radio-label input[type="radio"] {
  accent-color: var(--accent);
}

.branch-item {
  box-sizing: border-box;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
  font-size: 13px;
  color: var(--text-primary);
  transition: background 0.15s;
  height: 44px;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.branch-item:last-child {
  border-bottom: none;
}

/* 折りたたみ時はv-showの非表示行がDOMに残り:last-childが効かないため、表示される現在ブランチ行のborder-bottomを明示的に消す。 */
.branch-item.branch-item-no-border {
  border-bottom: none;
}


.branch-item-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.branch-name-merged {
  text-decoration: line-through;
  color: var(--text-muted);
}


.branch-item.current {
  color: var(--accent);
  cursor: pointer;
}

.branch-item.remote-only {
  color: var(--text-muted);
}

@media (hover: hover) and (pointer: fine) {
  .branch-item:hover {
    background: var(--accent-bg-12);
    color: var(--accent);
  }
}

.branch-summary-caret {
  margin-left: 8px;
  color: var(--text-muted);
  font-size: 16px;
  flex-shrink: 0;
}

.branch-summary-toolbar {
  display: flex;
  gap: 8px;
  padding: 8px 12px;
  flex-shrink: 0;
  border-top: 1px solid var(--border);
}

.branch-summary-add-btn,
.branch-summary-fetch-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  flex: 1;
  min-height: 32px;
  padding: 4px 10px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
}


.modal-scroll-body.is-fetching {
  pointer-events: none;
  opacity: 0.6;
}

.branch-delete-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  padding: 0;
  font-size: 15px;
}

.branch-worktree-icon {
  font-size: 13px;
  margin-right: 4px;
  color: var(--accent);
}


.branch-item-empty {
  padding: 12px;
  text-align: center;
  color: var(--text-muted);
  font-style: italic;
  font-size: 13px;
}

</style>

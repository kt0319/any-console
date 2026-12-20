<template>
  <div class="ws-list-item" :class="{ 'ws-list-item-inset': inset }">
    <div class="ws-list-row ws-list-row-top hover-bg">
      <button type="button" class="ws-list-header-label" @click="$emit('tap', ws)">
        <span v-html="renderIconStr(ws.icon || 'mdi-console', ws.icon_color, 18)"></span>
        <span class="ws-list-header-text">
          <span class="ws-list-name">
            <span v-if="ws.worktree" class="mdi mdi-file-tree ws-list-wt-icon" :aria-label="t('workspaceRow.worktree')" :data-tooltip="t('workspaceRow.worktree')"></span>
            {{ ws.worktree ? workspaceDisplayName(ws) : ws.name }}
            <WorkspaceManagerBadge :token-name="ws.manager_token_name" />
          </span>
          <span class="ws-list-branch">{{ ws.branch || '-' }}</span>
        </span>
      </button>
      <div class="ws-list-top-meta" @click.stop>
        <button v-if="ws.is_git_repo && ws.clean === false" type="button" class="git-badge dirty" :aria-label="t('workspaceRow.openChanges')" :data-tooltip="t('workspaceRow.openChanges')" v-html="dirtyBadgeHtml(ws)" @click.stop="$emit('openChanges', ws)"></button>
        <template v-if="ws.is_git_repo">
          <GitActionBtn v-if="ws.behind > 0" icon="pull" :title="t('git.pull')" :count="ws.behind" :running="isRunning(ws.name, 'pull')" btn-class="ws-list-mini-btn pull-btn has-count" @action="$emit('gitAction', ws, 'pull')" />
          <GitActionBtn v-if="ws.ahead > 0" icon="push" :title="t('git.push')" :count="ws.ahead" :running="isRunning(ws.name, pushActionFor(ws))" btn-class="ws-list-mini-btn push-btn has-count" @action="$emit('gitAction', ws, pushActionFor(ws))" />
        </template>
        <button type="button" class="ws-list-job-btn hover-bg-text" :aria-label="t('workspaceRow.selectJob')" :data-tooltip="t('workspaceRow.selectJob')" @click.stop="$emit('selectJob', ws)">
          <span class="mdi mdi-play-circle-outline" aria-hidden="true"></span>
        </button>
      </div>
    </div>
    <div v-if="worktrees.length" class="ws-list-worktrees">
      <template v-for="wt in worktrees" :key="wt.name">
        <div class="ws-list-worktree-item">
          <button type="button" class="ws-list-worktree-open hover-bg" @click="$emit('tap', wt)">
            <span class="ws-list-wt-icon-wrap">
              <span class="mdi mdi-file-tree ws-list-wt-child-icon"></span>
              <span v-if="wt.clean === false" class="dirty-badge ws-list-wt-dirty" :aria-label="t('workspaceRow.uncommittedChanges')"></span>
            </span>
            <span class="ws-list-worktree-branch">{{ worktreeBranchLabel(wt.worktree_branch || wt.branch) }}</span>
          </button>
          <button type="button" class="ws-list-worktree-del" :aria-label="t('workspaceRow.removeWorktree')" :data-tooltip="t('workspaceRow.removeWorktree')" @click.stop="$emit('removeWorktree', ws, wt)">
            <span class="mdi mdi-delete-outline"></span>
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import WorkspaceManagerBadge from "./WorkspaceManagerBadge.vue";
import { t } from "../utils/i18n.ts";
import { type PropType } from "vue";
import GitActionBtn from "./GitActionBtn.vue";
import { renderIconStr } from "../utils/render-icon.ts";
import { dirtyBadgeHtml } from "../utils/git.ts";
import { worktreeBranchLabel, workspaceDisplayName } from "../utils/worktree.ts";

// 操作はすべて emit で親へ委譲する（API 呼び出しは親側の責務）。
const props = defineProps({
  ws: { type: Object as PropType<Record<string, any>>, required: true },
  inset: { type: Boolean, default: false },
  worktrees: { type: Array as PropType<Record<string, any>[]>, default: () => [] },
  isRunning: { type: Function as PropType<(name: string, action: string) => boolean>, required: true },
});

defineEmits(["tap", "selectJob", "openChanges", "gitAction", "removeWorktree"]);

function pushActionFor(ws: Record<string, any>) {
  return ws.has_upstream === false ? "push-upstream" : "push";
}
</script>

<style scoped>
.ws-list-item {
  overflow: hidden;
  border-bottom: 1px solid var(--border);
  position: relative;
}

.ws-list-item-inset {
  border-bottom: none;
}

.ws-list-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  user-select: none;
  -webkit-user-select: none;
}

.ws-list-row-top {
  min-height: 44px;
  padding-bottom: 4px;
  box-sizing: border-box;
}

.ws-list-header-label {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  background: none;
  border: none;
  padding: 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: normal;
}

.ws-list-header-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  flex: 1;
}

.ws-list-name {
  min-width: 0;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}

.ws-list-wt-icon {
  font-size: 13px;
  color: var(--accent);
  margin-right: 2px;
}

.ws-list-worktrees {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0 12px 8px 28px;
}

.ws-list-job-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  margin-left: 4px;
  padding: 0;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--accent);
  font-size: 14px;
  cursor: pointer;
}

.ws-list-worktree-item {
  display: flex;
  align-items: center;
  border-left: 2px solid var(--border);
}

.ws-list-worktree-open {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  background: transparent;
  border: none;
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
  text-align: left;
}

.ws-list-worktree-del {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  min-width: 34px;
  flex-shrink: 0;
  padding: 0;
  background: transparent;
  border: none;
  color: var(--error);
  font-size: 16px;
  cursor: pointer;
}

.ws-list-wt-child-icon {
  font-size: 13px;
  color: var(--accent);
}

.ws-list-worktree-branch {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ws-list-wt-icon-wrap {
  position: relative;
  display: inline-flex;
  flex-shrink: 0;
}

/* 13px のアイコンが隠れないよう、共通の .dirty-badge より小さくする。 */
.ws-list-wt-dirty.dirty-badge {
  width: 6px;
  height: 6px;
}

@media (hover: hover) and (pointer: fine) {
  .ws-list-worktree-del:hover {
    background: var(--error-bg-20, color-mix(in srgb, var(--error) 15%, transparent));
  }
}

.ws-list-branch {
  max-width: 100%;
  color: var(--text-muted);
  font-size: 10px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.ws-list-top-meta {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-wrap: nowrap;
  flex-shrink: 0;
}

.ws-list-top-meta :deep(.git-badge),
.ws-list-top-meta :deep(.ws-list-mini-btn),
.ws-list-top-meta :deep(.git-action-btn) {
  height: 26px;
  min-height: 26px;
  max-height: 26px;
  min-width: 26px;
  padding: 0 6px;
  font-size: 11px;
  line-height: 1;
}

/* 件数のバッジはインフォピル（.pill-chip）と同じ見た目にする。 */
.ws-list-top-meta :deep(button.git-badge.dirty),
.ws-list-top-meta :deep(button.git-action-btn.has-count:not(.running)) {
  border: 1px solid var(--border);
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-tertiary) 70%, transparent);
  padding: 0 10px;
}

@media (hover: hover) and (pointer: fine) {
  .ws-list-top-meta :deep(button.git-badge.dirty:hover),
  .ws-list-top-meta :deep(button.git-action-btn.has-count:not(.running):hover) {
    border-color: var(--accent);
  }
}

.ws-list-mini-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  color: var(--text-muted);
  cursor: pointer;
}

.git-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 36px;
  height: 36px;
  padding: 0 10px;
  border: none;
  border-radius: var(--radius);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}

button.git-badge:disabled {
  opacity: 0.5;
  cursor: default;
}

.git-badge.dirty {
  color: var(--warning);
  gap: 4px;
  font-size: 12px;
}
</style>

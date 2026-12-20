<template>
  <span class="session-sidebar-meta">
    <span v-if="item.branch || item.isWorktree" class="session-sidebar-branch-name">
      <span
        class="mdi"
        :class="item.isWorktree ? 'mdi-file-tree' : 'mdi-source-branch'"
        :aria-label="item.isWorktree ? t('workspaceRow.worktree') : undefined"
        :aria-hidden="item.isWorktree ? undefined : 'true'"
      ></span>{{ item.branch }}
    </span>
    <span v-if="compact && item.phraseNotify" class="mdi mdi-bell-ring-outline session-sidebar-meta-notify" :aria-label="t('sessionRow.phraseDetected')"></span>
  </span>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
// 行2（ブランチ名）。エージェントの状態ではアイコンを変えない（状態は行のバーで示す）。行1と分離して両方同時に表示できるようにする。

const props = defineProps({
  item: { type: Object, required: true },
  // 名前の行（行1）を省いた1行表示。行1が持つフレーズ通知をここで出す。
  compact: { type: Boolean, default: false },
});
</script>

<style scoped>
.session-sidebar-meta {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.session-sidebar-meta-notify {
  color: var(--warning);
  font-size: 14px;
  flex-shrink: 0;
}

.session-sidebar-branch-name {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--text-muted);
}

.session-sidebar-branch-name .mdi {
  font-size: 18px;
}

</style>

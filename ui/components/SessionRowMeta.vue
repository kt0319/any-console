<template>
  <span class="session-sidebar-meta">
    <span v-if="item.branch || item.isWorktree || isPending" class="session-sidebar-branch-name">
      <span
        v-if="isPending"
        class="mdi session-sidebar-agent"
        :class="[item.agent.icon, item.agent.className]"
        role="img"
        :aria-label="item.agent.label"
        :data-tooltip="item.agent.label"
      ></span>
      <span
        v-else
        class="mdi"
        :class="item.isWorktree ? 'mdi-file-tree' : 'mdi-source-branch'"
        :aria-label="item.isWorktree ? t('workspaceRow.worktree') : undefined"
        :aria-hidden="item.isWorktree ? undefined : 'true'"
      ></span>{{ item.branch }}
    </span>
    <span v-if="item.dirty" class="session-sidebar-numstat" :aria-label="t('sessionRow.numstat', { added: item.insertions ?? 0, deleted: item.deletions ?? 0 })">
      <span class="numstat-added">+{{ item.insertions ?? 0 }}</span>
      <span class="numstat-deleted">-{{ item.deletions ?? 0 }}</span>
    </span>
    <span v-if="compact && item.phraseNotify" class="mdi mdi-bell-ring-outline session-sidebar-meta-notify" :aria-label="t('sessionRow.phraseDetected')"></span>
  </span>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
// 行2（ブランチ名）。承認待ち dispatch（Pending）の時だけブランチアイコンがその状態のアイコンに置き換わる。
// エージェントの状態では変えない（状態は行のバーで示す）。行1と分離して両方同時に表示できるようにする。

import { computed } from "vue";

const props = defineProps({
  item: { type: Object, required: true },
  // 名前の行（行1）を省いた1行表示。行1が持つフレーズ通知をここで出す。
  compact: { type: Boolean, default: false },
});

const isPending = computed(() => props.item.agent?.className === "agent-state-dispatch-pending");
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

.session-sidebar-numstat {
  display: inline-flex;
  gap: 4px;
  flex-shrink: 0;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

/* タブがまだ無いワークスペースの承認待ちdispatch行専用（SessionListView.vue、
   実際のエージェント状態ではないが同じバッジ見た目を流用する）。 */
.session-sidebar-agent.agent-state-dispatch-pending {
  color: var(--pink);
}
</style>

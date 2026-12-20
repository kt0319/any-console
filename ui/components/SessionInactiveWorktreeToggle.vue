<template>
  <button
    type="button"
    class="session-inactive-wt-toggle"
    :aria-expanded="expanded"
    :aria-label="expanded ? t('sessionRow.hideInactive') : t('sessionRow.showInactive')"
    :data-tooltip="expanded ? t('sessionRow.hideInactive') : t('sessionRow.showInactive')"
    @click.stop="emit('toggle')"
  >
    <span>{{ count }}</span>
    <span class="mdi mdi-file-tree" aria-hidden="true"></span>
    <span class="mdi" :class="expanded ? 'mdi-chevron-up' : 'mdi-chevron-down'" aria-hidden="true"></span>
  </button>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";

// 開いていない worktree の件数と、その開閉を切り替えるボタン（開いた行 SessionSidebarRow.vue と、タブの無い行 SessionTablessRow.vue で共用）。
defineProps({
  count: { type: Number, required: true },
  expanded: { type: Boolean, default: false },
});

const emit = defineEmits<{ toggle: [] }>();
</script>

<style scoped>
/* ピル（丸）ではなく角の丸い四角のボタン。背景は行のまま変えず、文字色はブランチ名（SessionRowMeta.vue）に揃える。 */
.session-inactive-wt-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  cursor: pointer;
}

@media (hover: hover) and (pointer: fine) {
  .session-inactive-wt-toggle:hover {
    border-color: var(--accent);
  }
}
</style>

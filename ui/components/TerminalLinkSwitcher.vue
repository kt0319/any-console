<template>
  <div v-if="count > 1 && currentValue === value" class="link-switcher">
    <button type="button" class="icon-btn-square" :aria-label="t('link.previous')" :data-tooltip="t('link.previous')" @click="go(-1)">
      <span class="mdi mdi-chevron-left" aria-hidden="true"></span>
    </button>
    <span class="link-switcher-position" role="status">{{ position }}/{{ count }}</span>
    <button type="button" class="icon-btn-square" :aria-label="t('link.next')" :data-tooltip="t('link.next')" @click="go(1)">
      <span class="mdi mdi-chevron-right" aria-hidden="true"></span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { useTerminalLinkNav } from "../composables/useTerminalLinkNav.ts";

defineProps({
  // このダイアログを開いた URL・パス。一覧の現在位置と一致する時だけ出す。
  value: { type: String, default: "" },
});

const { position, count, currentValue, go } = useTerminalLinkNav();
</script>

<style scoped>
.link-switcher {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  margin: 0 auto;
}

.link-switcher-position {
  min-width: 36px;
  text-align: center;
  font-size: 13px;
  color: var(--text-secondary);
}
</style>

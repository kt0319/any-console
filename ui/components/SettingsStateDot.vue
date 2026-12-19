<template>
  <span
    class="settings-state-dot"
    :class="{ 'settings-state-dot-on': on }"
    role="img"
    :aria-label="label"
    :data-tooltip="label"
  ></span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { t } from "../utils/i18n.ts";

const props = defineProps<{ on: boolean }>();
const label = computed(() => (props.on ? t("settings.on") : t("settings.off")));
</script>

<style scoped>
.settings-state-dot {
  margin-left: auto;
  flex-shrink: 0;
  width: 10px;
  height: 10px;
  box-sizing: border-box;
  border-radius: 50%;
  border: 1.5px solid var(--text-muted);
  background: transparent;
}

.settings-state-dot-on {
  border-color: var(--accent);
  background: var(--accent);
}
</style>

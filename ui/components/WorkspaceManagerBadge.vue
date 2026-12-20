<template>
  <span
    v-if="tokenName"
    class="workspace-manager-badge"
    :aria-label="label"
    :data-tooltip="label"
  >{{ t("workspaceRow.manager") }}</span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { t } from "../utils/i18n.ts";

const props = defineProps<{ tokenName?: string | null }>();

const label = computed(() => t("workspaceRow.holdsToken", { token: props.tokenName ?? "" }));
</script>

<style scoped>
.workspace-manager-badge {
  flex-shrink: 0;
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 999px;
  border: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 9px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.02em;
  opacity: 0.75;
  vertical-align: middle;
}
</style>

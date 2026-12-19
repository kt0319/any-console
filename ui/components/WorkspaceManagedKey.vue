<template>
  <span
    v-if="tokenNames.length"
    class="mdi mdi-key-variant workspace-managed-key"
    role="img"
    :aria-label="label"
    :data-tooltip="label"
  ></span>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { t } from "../utils/i18n.ts";
import { useOrchestratorWorkspaces } from "../composables/useOrchestratorWorkspaces.ts";

const props = defineProps<{ workspace: string }>();

const { tokenNamesByWorkspace } = useOrchestratorWorkspaces();
const tokenNames = computed(() => tokenNamesByWorkspace.value[props.workspace] ?? []);
const label = computed(() => t("workspaceRow.managedBy", { tokens: tokenNames.value.join(", ") }));
</script>

<style scoped>
.workspace-managed-key {
  flex-shrink: 0;
  font-size: 13px;
  color: var(--accent);
}
</style>

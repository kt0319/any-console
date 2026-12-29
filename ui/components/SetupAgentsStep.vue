<template>
  <div class="setup-step">
    <p v-if="!detected.length" class="setup-desc">{{ t("setupWizard.agents.empty") }}</p>
    <template v-else>
      <p class="setup-desc">{{ t("setupWizard.agents.description") }}</p>
      <div class="setup-options" role="radiogroup" :aria-label="t('setupWizard.agents.defaultLabel')">
        <label v-for="agent in detected" :key="agent.command" class="setup-option">
          <input v-model="defaultCommand" type="radio" name="setup-default-agent" :value="agent.command" />
          <span class="setup-option-copy">
            <span class="setup-option-name">{{ agent.label }}</span>
            <span class="setup-option-sub">{{ agent.command }}</span>
          </span>
          <span v-if="agent.registered" class="setup-option-sub">{{ t("workspaceAdd.registered") }}</span>
        </label>
        <label v-if="!currentDefault" class="setup-option">
          <input v-model="defaultCommand" type="radio" name="setup-default-agent" value="" />
          <span class="setup-option-copy">
            <span class="setup-option-name">{{ t("setupWizard.agents.noDefault") }}</span>
          </span>
        </label>
      </div>
    </template>
    <div v-if="saveError" class="form-message error">{{ saveError }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { t } from "../utils/i18n.ts";
import { emit } from "../app-bridge.ts";
import { useApi } from "../composables/useApi.ts";
import { extractApiError } from "../utils/api-error.ts";
import { EP_SETUP_AGENTS } from "../utils/endpoints.ts";
import type { SetupStatus } from "../utils/setup-steps.ts";

const props = defineProps<{ status: SetupStatus }>();
const { apiPost } = useApi();

const detected = computed(() => props.status.agents.filter((agent) => agent.detected));
const currentDefault = computed(() => detected.value.find((agent) => agent.default)?.command ?? "");
const defaultCommand = ref(currentDefault.value);
const saveError = ref("");

const hasChanges = computed(() =>
  detected.value.some((agent) => !agent.registered) || defaultCommand.value !== currentDefault.value);

async function save() {
  saveError.value = "";
  const { ok, data } = await apiPost(EP_SETUP_AGENTS, {
    commands: detected.value.map((agent) => agent.command),
    default: defaultCommand.value || null,
  });
  if (!ok) {
    saveError.value = extractApiError(data, t("common.saveFailed"));
    return false;
  }
  emit("jobs:refresh");
  return true;
}

defineExpose({ hasChanges, save });
</script>

<template>
  <div class="setup-step">
    <p class="setup-desc">{{ t("setupWizard.claudeHooks.description") }}</p>
    <div v-if="status.claude_hooks.installed" class="setup-note setup-note-ok">
      <span class="mdi mdi-check-circle"></span>
      <span>{{ t("setupWizard.claudeHooks.installed") }}</span>
    </div>
    <div v-else-if="!claudeDetected" class="setup-note">
      <span class="mdi mdi-information-outline"></span>
      <span>{{ t("setupWizard.claudeHooks.notDetected") }}</span>
    </div>
    <template v-else>
      <div class="setup-options">
        <label class="setup-option">
          <input v-model="enabled" type="checkbox" />
          <span class="setup-option-copy">
            <span class="setup-option-name">{{ t("setupWizard.claudeHooks.enable") }}</span>
          </span>
        </label>
      </div>
      <div>
        <div class="settings-note">{{ t("setupWizard.claudeHooks.file") }}</div>
        <code class="setup-code">{{ settingsPath }}</code>
      </div>
      <div>
        <div class="settings-note">{{ t("setupWizard.claudeHooks.backup") }}</div>
        <code class="setup-code">{{ settingsPath }}.bak</code>
      </div>
    </template>
    <div v-if="saveError" class="form-message error">{{ saveError }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { t } from "../utils/i18n.ts";
import { useApi } from "../composables/useApi.ts";
import { extractApiError } from "../utils/api-error.ts";
import { EP_SETUP_CLAUDE_HOOKS } from "../utils/endpoints.ts";
import { isClaudeDetected, type SetupStatus } from "../utils/setup-steps.ts";

const props = defineProps<{ status: SetupStatus }>();
const { apiPost } = useApi();

const enabled = ref(true);
const saveError = ref("");
const claudeDetected = computed(() => isClaudeDetected(props.status));
const settingsPath = computed(() => props.status.claude_hooks.settings_path ?? "~/.claude/settings.json");

async function save() {
  saveError.value = "";
  const { ok, data } = await apiPost(EP_SETUP_CLAUDE_HOOKS);
  if (!ok) saveError.value = extractApiError(data, t("common.saveFailed"));
  return ok;
}

defineExpose({
  hasChanges: computed(() => enabled.value && claudeDetected.value && !props.status.claude_hooks.installed),
  save,
});
</script>

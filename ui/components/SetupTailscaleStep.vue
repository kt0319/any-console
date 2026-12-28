<template>
  <div class="setup-step">
    <p class="setup-desc">{{ t("setupWizard.tailscale.description") }}</p>
    <template v-if="tailscale.serve_url">
      <div class="setup-note setup-note-ok">
        <span class="mdi mdi-check-circle"></span>
        <span>{{ t("setupWizard.tailscale.published") }}</span>
      </div>
      <code class="setup-code">{{ tailscale.serve_url }}</code>
    </template>
    <template v-else-if="blockedReason">
      <div class="setup-note setup-note-warn">
        <span class="mdi mdi-alert"></span>
        <span>{{ blockedReason }}</span>
      </div>
      <div class="setup-actions">
        <button type="button" class="setup-action" :disabled="busy" @click="recheck">
          <span class="mdi mdi-refresh"></span>
          {{ t("setupWizard.tailscale.recheck") }}
        </button>
      </div>
    </template>
    <template v-else>
      <div v-if="httpsPort !== DEFAULT_HTTPS_PORT" class="setup-note setup-note-warn">
        <span class="mdi mdi-alert"></span>
        <span>{{ t("setupWizard.tailscale.portInUse", { port: httpsPort! }) }}</span>
      </div>
      <div>
        <div class="settings-note">{{ t("setupWizard.tailscale.publishAt") }}</div>
        <code class="setup-code">{{ publishUrl }}</code>
      </div>
      <div v-if="consentUrl" class="setup-note setup-note-warn">
        <span class="mdi mdi-alert"></span>
        <span>{{ t("setupWizard.tailscale.consentRequired") }}</span>
      </div>
      <div class="setup-actions">
        <a v-if="consentUrl" class="setup-action setup-link-btn" :href="consentUrl" target="_blank" rel="noopener noreferrer">
          <span class="mdi mdi-open-in-new"></span>
          {{ t("setupWizard.tailscale.openConsent") }}
        </a>
        <button type="button" class="setup-action setup-publish" :disabled="busy" @click="publish">
          <span class="mdi mdi-web"></span>
          {{ busy ? t("setupWizard.tailscale.publishing") : t("setupWizard.tailscale.publish") }}
        </button>
      </div>
    </template>
    <div v-if="error" class="form-message error" role="alert">{{ error }}</div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { t } from "../utils/i18n.ts";
import { useApi } from "../composables/useApi.ts";
import { extractApiError } from "../utils/api-error.ts";
import { EP_SETUP_TAILSCALE_SERVE } from "../utils/endpoints.ts";
import type { SetupStatus } from "../utils/setup-steps.ts";

const DEFAULT_HTTPS_PORT = 443;

const props = defineProps<{ status: SetupStatus }>();
const emit = defineEmits<{ reload: [] }>();
const { apiPost } = useApi();

const busy = ref(false);
const error = ref("");
const consentUrl = ref("");

const tailscale = computed(() => props.status.tailscale);
const httpsPort = computed(() => tailscale.value.suggested_https_port);
const publishUrl = computed(() => {
  const host = `https://${tailscale.value.hostname}`;
  return httpsPort.value === DEFAULT_HTTPS_PORT ? host : `${host}:${httpsPort.value}`;
});
const blockedReason = computed(() => {
  if (!tailscale.value.installed) return t("setupWizard.tailscale.notInstalled");
  if (!tailscale.value.hostname) return t("setupWizard.tailscale.notRunning");
  if (!httpsPort.value) return t("setupWizard.tailscale.noFreePort");
  return "";
});

function recheck() {
  error.value = "";
  emit("reload");
}

async function publish() {
  busy.value = true;
  error.value = "";
  consentUrl.value = "";
  const { ok, data } = await apiPost(EP_SETUP_TAILSCALE_SERVE, { https_port: httpsPort.value });
  busy.value = false;
  if (!ok) {
    error.value = extractApiError(data, t("setupWizard.tailscale.publishFailed"));
    // 確認後に別のアプリが同じ入口を使い始めた場合は、空いている入口を選び直す。
    if (data?.code === "setup.servePortInUse") emit("reload");
    return;
  }
  if (data.status === "consent_required") {
    consentUrl.value = data.consent_url;
    return;
  }
  emit("reload");
}

defineExpose({ hasChanges: false, save: async () => true });
</script>

<style scoped>
.setup-publish {
  border-color: var(--accent);
  color: var(--accent);
  font-weight: 600;
}

.setup-link-btn {
  padding: 7px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-tertiary);
  color: var(--text-primary);
  font-size: 13px;
  text-decoration: none;
}
</style>

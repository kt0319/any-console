<template>
  <div class="modal-scroll-body">
    <label class="settings-item settings-toggle" :class="{ 'preview-disabled': !loaded }">
      <input
        type="checkbox"
        :checked="enabled"
        :disabled="!loaded"
        @change="onToggleEnabled"
      />
      <div class="settings-toggle-copy">
        <span class="settings-item-label">{{ t("preview.enable") }}</span>
        <span class="settings-note">
          {{ t("preview.enableNote") }}
        </span>
      </div>
    </label>
    <div class="settings-item" :class="{ 'preview-disabled': !loaded || !enabled }">
      <span class="settings-item-label">{{ t("preview.protocol") }}</span>
      <div class="display-settings-radio-row" role="radiogroup" :aria-label="t('preview.protocolLabel')" :key="resyncKey">
        <label class="form-check-label">
          <input type="radio" name="preview-protocol" value="http" :checked="protocol === 'http'" :disabled="!loaded || !enabled" @change="onSelect(false)" /> HTTP
        </label>
        <label class="form-check-label">
          <input type="radio" name="preview-protocol" value="https" :checked="protocol === 'https'" :disabled="!loaded || !enabled || !hasCertificate" @change="onSelect(true)" /> HTTPS
        </label>
      </div>
      <span class="settings-note">
        {{ t("preview.appliesToNew") }}
      </span>
      <span v-if="loaded && certificate" class="settings-note preview-cert">
        {{ t("preview.certificate", { hostname: certificate.hostname, expiry: certificateExpiry }) }}
      </span>
      <span v-if="loaded && certificate?.restart_required" class="settings-note preview-cert-restart">
        {{ t("preview.certNeedsRestart") }}
      </span>
      <span v-if="loaded && !hasCertificate" class="settings-note">
        {{ t("preview.httpsNeedsCertificate") }}
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, computed, onMounted } from "vue";
import { useApi } from "../composables/useApi.ts";
import { useModalView } from "../composables/useModalView.ts";
import { EP_SETTINGS_PREVIEW, EP_SYSTEM_INFO } from "../utils/endpoints.ts";

const { modalTitle } = useModalView();
modalTitle!.value = t("settings.previewServer");

const { apiGet, apiPut } = useApi();

const enabled = ref(true);
const httpsEnabled = ref(true);
const hasCertificate = ref(false);
const certificate = ref<{ hostname: string, expires_at: number, restart_required: boolean } | null>(null);
const loaded = ref(false);
// 保存に失敗した時、ユーザー操作で変わったラジオの DOM 状態を state に戻すため再描画する。
const resyncKey = ref(0);
// 証明書が無いとサーバは HTTPS 設定でも HTTP で配信するため、画面もそれに合わせる。
const protocol = computed(() => (httpsEnabled.value && hasCertificate.value ? "https" : "http"));

onMounted(async () => {
  const [settings, info] = await Promise.all([apiGet(EP_SETTINGS_PREVIEW), apiGet(EP_SYSTEM_INFO)]);
  if (settings.ok && typeof settings.data?.enabled === "boolean") enabled.value = settings.data.enabled;
  if (settings.ok && typeof settings.data?.https === "boolean") httpsEnabled.value = settings.data.https;
  if (info.ok) {
    hasCertificate.value = info.data?.preview_https === true;
    certificate.value = info.data?.preview_cert ?? null;
  }
  loaded.value = true;
});

const certificateExpiry = computed(() => {
  if (!certificate.value) return "";
  const expiresAt = new Date(certificate.value.expires_at * 1000);
  const date = `${expiresAt.getFullYear()}-${String(expiresAt.getMonth() + 1).padStart(2, "0")}-${String(expiresAt.getDate()).padStart(2, "0")}`;
  return expiresAt.getTime() < Date.now() ? t("preview.certExpired", { date }) : t("preview.certExpires", { date });
});

async function onToggleEnabled(event: Event) {
  const next = (event.target as HTMLInputElement).checked;
  const { ok } = await apiPut(EP_SETTINGS_PREVIEW, { enabled: next }, { errorMessage: t("preview.saveFailed") });
  if (ok) enabled.value = next;
  else (event.target as HTMLInputElement).checked = enabled.value;
}

async function onSelect(next: boolean) {
  if (next === httpsEnabled.value) return;
  const { ok } = await apiPut(EP_SETTINGS_PREVIEW, { https: next }, { errorMessage: t("preview.saveFailed") });
  if (ok) httpsEnabled.value = next;
  else resyncKey.value++;
}
</script>

<style scoped>
.preview-disabled {
  opacity: 0.5;
}
</style>

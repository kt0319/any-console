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
    <div class="settings-item" :class="{ 'preview-disabled': !loaded || !enabled }">
      <span class="settings-item-label">{{ t("preview.autoProcesses") }}</span>
      <span class="settings-note">{{ t("preview.autoProcessesNote") }}</span>
      <ul class="preview-auto-list">
        <li v-for="row in autoRows" :key="row.name" class="preview-auto-item" :class="{ 'preview-auto-unlisted': !row.listed }">
          <span class="preview-auto-name">{{ row.name }}</span>
          <span v-if="row.detected" class="preview-auto-detected">{{ t("preview.autoProcessDetected") }}</span>
          <button
            v-if="row.listed"
            type="button"
            class="row-danger-btn"
            :disabled="!loaded || !enabled"
            :aria-label="t('preview.autoProcessRemove', { name: row.name })"
            :data-tooltip="t('preview.autoProcessRemove', { name: row.name })"
            @click="removeAutoProcess(row.name)"
          ><span class="mdi mdi-delete-outline" aria-hidden="true"></span></button>
          <button
            v-else
            type="button"
            class="icon-btn-square"
            :disabled="!loaded || !enabled"
            :aria-label="t('preview.autoProcessAddNamed', { name: row.name })"
            :data-tooltip="t('preview.autoProcessAddNamed', { name: row.name })"
            @click="addAutoProcess(row.name)"
          ><span class="mdi mdi-plus" aria-hidden="true"></span></button>
        </li>
        <li v-if="loaded && autoRows.length === 0" class="settings-note">{{ t("preview.autoProcessNone") }}</li>
      </ul>
      <form class="preview-auto-form" @submit.prevent="addAutoProcess(newAutoProcess)">
        <input
          v-model="newAutoProcess"
          type="text"
          class="form-input"
          maxlength="80"
          :disabled="!loaded || !enabled"
          :placeholder="t('preview.autoProcessPlaceholder')"
          :aria-label="t('preview.autoProcessPlaceholder')"
          @keydown.enter="(e) => runUnlessComposing(e, () => addAutoProcess(newAutoProcess))"
        />
        <button type="submit" class="dialog-btn" :disabled="!loaded || !enabled || !newAutoProcess.trim()">{{ t("preview.autoProcessAdd") }}</button>
      </form>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import { useApi } from "../composables/useApi.ts";
import { useModalView } from "../composables/useModalView.ts";
import { usePreviewPorts } from "../composables/usePreviewPorts.ts";
import { runUnlessComposing } from "../utils/keyboard-event.ts";
import { processNameKey } from "../utils/process-name.ts";
import { EP_SETTINGS_PREVIEW, EP_SYSTEM_INFO } from "../utils/endpoints.ts";

const { modalTitle } = useModalView();
modalTitle!.value = t("settings.previewServer");

const { apiGet, apiPut } = useApi();

const enabled = ref(true);
const httpsEnabled = ref(true);
const hasCertificate = ref(false);
const certificate = ref<{ hostname: string, expires_at: number, restart_required: boolean } | null>(null);
const loaded = ref(false);
const autoProcesses = ref<string[]>([]);
const newAutoProcess = ref("");
const { ports, start: startPolling, stop: stopPolling } = usePreviewPorts();
// 対象のプロセスと、検出中でまだ対象に入れていないプロセスを、1つの一覧にする。比べ方はサーバと同じ（processNameKey）。
const autoRows = computed(() => {
  const detectedKeys = new Set(
    ports.value.filter((p) => !p.is_self && p.process).map((p) => processNameKey(String(p.process))).filter(Boolean),
  );
  const listedKeys = new Set(autoProcesses.value.map(processNameKey));
  const listed = autoProcesses.value.map((name) => ({ name, listed: true, detected: detectedKeys.has(processNameKey(name)) }));
  const candidates = [...detectedKeys].filter((key) => !listedKeys.has(key)).map((name) => ({ name, listed: false, detected: true }));
  return [...listed, ...candidates];
});
// 保存に失敗した時、ユーザー操作で変わったラジオの DOM 状態を state に戻すため再描画する。
const resyncKey = ref(0);
// 証明書が無いとサーバは HTTPS 設定でも HTTP で配信するため、画面もそれに合わせる。
const protocol = computed(() => (httpsEnabled.value && hasCertificate.value ? "https" : "http"));

onMounted(async () => {
  const [settings, info] = await Promise.all([apiGet(EP_SETTINGS_PREVIEW), apiGet(EP_SYSTEM_INFO)]);
  if (settings.ok && typeof settings.data?.enabled === "boolean") enabled.value = settings.data.enabled;
  if (settings.ok && typeof settings.data?.https === "boolean") httpsEnabled.value = settings.data.https;
  if (settings.ok && Array.isArray(settings.data?.auto_processes)) autoProcesses.value = settings.data.auto_processes;
  startPolling();
  if (info.ok) {
    hasCertificate.value = info.data?.preview_https === true;
    certificate.value = info.data?.preview_cert ?? null;
  }
  loaded.value = true;
});

onBeforeUnmount(() => stopPolling());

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

async function saveAutoProcesses(next: string[]) {
  const { ok, data } = await apiPut(EP_SETTINGS_PREVIEW, { auto_processes: next }, { errorMessage: t("preview.saveFailed") });
  if (ok && Array.isArray(data?.auto_processes)) autoProcesses.value = data.auto_processes;
  return ok;
}

async function addAutoProcess(raw: string) {
  const name = raw.trim().toLowerCase();
  if (!name || autoProcesses.value.includes(name)) {
    newAutoProcess.value = "";
    return;
  }
  if (await saveAutoProcesses([...autoProcesses.value, name])) newAutoProcess.value = "";
}

function removeAutoProcess(name: string) {
  return saveAutoProcesses(autoProcesses.value.filter((n) => n !== name));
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

.preview-auto-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.preview-auto-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.preview-auto-name {
  font-family: monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-auto-detected {
  margin-left: auto;
  font-size: 11px;
  color: var(--accent);
  white-space: nowrap;
}

.preview-auto-unlisted .preview-auto-name {
  color: var(--text-muted);
}

.preview-auto-form {
  display: flex;
  gap: 8px;
}

.preview-auto-form .form-input {
  flex: 1;
  min-width: 0;
}
</style>

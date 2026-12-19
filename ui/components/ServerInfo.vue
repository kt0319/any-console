<template>
  <div class="modal-scroll-body si-body">
    <div v-if="isLoading" class="text-muted-center loading-dots">{{ t("common.loadingDots") }}</div>
    <div v-else v-for="section in sections" :key="section.label" class="si-card">
      <div class="settings-card-head">
        <span class="settings-card-title">{{ section.label }}</span>
      </div>
      <div v-if="section.error" class="status-message error">{{ section.error }}</div>
      <div v-else>
        <div v-for="(row, i) in section.rows" :key="i" class="si-row">
          <span class="si-label"><span v-if="row.warn" class="mdi mdi-alert si-warn" :aria-label="t('sysinfo.certNeedsAttention')" :data-tooltip="t('sysinfo.certNeedsAttention')"></span>{{ row.label }}</span>
          <span class="si-vals">
            <template v-for="v in row.values" :key="String(v)">
              <StateCheckbox v-if="typeof v === 'boolean'" :on="v" :label="v ? t('sysinfo.yes') : t('sysinfo.no')" />
              <span v-else>{{ v }}</span>
            </template>
          </span>
        </div>
      </div>
    </div>

    <div v-if="!isLoading && serverInfo?.updatable" class="si-card">
      <div class="settings-card-head">
        <span class="settings-card-title">{{ t("sysinfo.update") }}</span>
        <button type="button" class="settings-card-refresh" :disabled="upd.checking || upd.applying" :aria-label="t('sysinfo.checkForUpdates')" :data-tooltip="t('sysinfo.checkForUpdates')" @click="updCheck">
          <span class="mdi mdi-refresh" :class="{ spinning: upd.checking }"></span>
        </button>
      </div>
      <div v-if="upd.checking" class="si-row"><span class="si-label" style="color:var(--text-muted)">{{ t("sysinfo.checking") }}</span></div>
      <template v-else-if="upd.checked">
        <div v-if="!upd.status.fetch_ok" class="status-message error" style="margin:8px 12px">
          {{ t("sysinfo.reachFailed") }}
        </div>
        <template v-else>
          <div v-if="upd.status.update_available" class="si-row">
            <span class="si-label">{{ t("sysinfo.latestRelease") }}</span>
            <span class="si-vals" style="color:var(--accent)"><span>{{ upd.status.latest_release }}</span></span>
          </div>
          <div v-if="upd.status.update_available && upd.status.behind" class="si-row">
            <span class="si-label">{{ t("sysinfo.behind") }}</span>
            <span class="si-vals"><span>{{ tp("sysinfo.behindCommits", upd.status.behind) }}</span></span>
          </div>
          <div v-if="!upd.status.update_available" class="si-row">
            <span class="si-label" style="color:var(--accent)"><span class="mdi mdi-check-circle-outline"></span> {{ t("sysinfo.upToDate") }}</span>
          </div>
        </template>
      </template>
      <div v-if="upd.applied" class="status-message success" style="margin:8px 12px" v-html="tHtml('sysinfo.checkedOut', { version: upd.status.checked_out })"></div>
      <div v-if="upd.applyError" class="status-message error" style="margin:8px 12px">{{ upd.applyError }}</div>
      <div v-if="upd.checked && upd.status.update_available && upd.status.fetch_ok && !upd.applied" class="si-update-actions">
        <button type="button" class="primary" :disabled="upd.applying" @click="updApply">
          {{ upd.applying ? t("sysinfo.updating") : t("sysinfo.updateTo", { version: upd.status.latest_release }) }}
        </button>
      </div>
    </div>

    <div v-if="!isLoading" class="si-card">
      <div class="settings-card-head">
        <span class="settings-card-title">{{ t("sysinfo.backupTitle") }}</span>
      </div>
      <p class="si-backup-desc">{{ t("sysinfo.backupDescription") }}</p>
      <div class="si-backup-toolbar">
        <button type="button" class="si-backup-btn" @click="downloadConfig">
          <span class="mdi mdi-download"></span> {{ t("sysinfo.download") }}
        </button>
        <button type="button" class="si-backup-btn" @click="triggerConfigUpload">
          <span class="mdi mdi-upload"></span> {{ t("sysinfo.upload") }}
        </button>
        <input ref="configFileInput" type="file" accept=".json" style="display:none" @change="uploadConfig" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t, tp, tHtml } from "../utils/i18n.ts";
import StateCheckbox from "./StateCheckbox.vue";
import { ref, reactive, onMounted } from "vue";
import { useApi } from "../composables/useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { certExpiryStatus } from "../utils/cert-expiry.ts";
import { previewServerStatus } from "../utils/preview-status.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { EP_AUTH_CHECK, EP_SYSTEM_INFO, EP_SYSTEM_UPDATE_CHECK, EP_SYSTEM_UPDATE_APPLY, EP_SETTINGS_EXPORT, EP_SETTINGS_IMPORT } from "../utils/endpoints.ts";
import { useModalView } from "../composables/useModalView.ts";
import { useToast } from "../composables/useToast.ts";
import { triggerBlobDownload } from "../utils/download.ts";
import { readSafeAreaInsets, formatSafeAreaInsets } from "../utils/safe-area.ts";
import { readViewportUnitHeights } from "../utils/viewport-units.ts";

const { modalTitle } = useModalView();
modalTitle!.value = t("settings.systemInfo");

const { apiGet, apiPost } = useApi();
const { confirm } = useConfirm();
const layoutStore = useLayoutStore();
const toast = useToast();
const configFileInput = ref<HTMLInputElement | null>(null);

const upd = reactive({
  checking: false,
  checked: false,
  applying: false,
  applied: false,
  applyError: "",
  status: {
    version: "", current_release: "", latest_release: "", checked_out: "",
    behind: 0, update_available: false, fetch_ok: true,
  },
});

async function updCheck() {
  upd.checking = true;
  upd.applied = false;
  upd.applyError = "";
  const { ok, data } = await apiGet(EP_SYSTEM_UPDATE_CHECK, { errorMessage: t("sysinfo.checkFailed") });
  if (ok && data) Object.assign(upd.status, data);
  upd.checked = ok;
  upd.checking = false;
}

async function updApply() {
  if (!await confirm(t("sysinfo.updateConfirm", { version: upd.status.latest_release }))) return;
  upd.applying = true;
  upd.applyError = "";
  const { ok, data } = await apiPost(EP_SYSTEM_UPDATE_APPLY, {});
  if (ok && data?.ok) {
    if (data.version) upd.status.version = data.version;
    upd.status.checked_out = data.checked_out || upd.status.latest_release;
    upd.status.update_available = false;
    upd.applied = true;
  } else {
    upd.applyError = data?.detail || t("sysinfo.updateFailed");
  }
  upd.applying = false;
}
type SiRow = { label: string, values: (string | number | boolean)[], warn?: boolean };
type SiSection = {
  label: string,
  rows: SiRow[],
  error?: string | null,
};

const isLoading = ref(true);
const sections = ref<SiSection[]>([]);
// updatable フラグをテンプレートの Update カード表示条件に使うため保持する。
const serverInfo = ref<Record<string, any> | null>(null);

function parseBrowser(ua: string) {
  for (const [re, name] of [
    [/Edg(?:e|A|iOS)?\/(\S+)/, "Edge"],
    [/OPR\/(\S+)|Opera\/(\S+)/, "Opera"],
    [/Chrome\/(\S+)/, "Chrome"],
    [/Version\/(\S+).*Safari/, "Safari"],
    [/Firefox\/(\S+)/, "Firefox"],
  ]) {
    const m = ua.match(re);
    if (m) return `${name} ${(m[1] || m[2]).split(".").slice(0, 2).join(".")}`;
  }
  return ua.slice(0, 50);
}

const row = (label: string, value: string | number | boolean | undefined | null): SiRow => ({ label, values: [value ?? ""] });

function formatAuth(auth: Record<string, any> | null) {
  if (!auth) return "-";
  if (auth.auth_method === "device") return t("sysinfo.authDevice", { name: auth.device?.name || t("sysinfo.unknownDevice") });
  if (auth.auth_method === "token") return t("sysinfo.authToken");
  if (auth.auth_method === "disabled") return t("sysinfo.authDisabled");
  return auth.auth_method || "-";
}

function tailscaleRows(ts: Record<string, any> | null | undefined) {
  if (!ts) return [];
  const cert = ts.https_cert ? certExpiryStatus(ts.https_cert.expires_at) : null;
  return [
    row(t("sysinfo.version"), ts.version),
    row(t("sysinfo.serve"), ts.serve_running === null ? t("sysinfo.unknown") : (ts.serve_running ? t("sysinfo.running") : t("sysinfo.notRunning"))),
    ...(cert ? [{ ...row(t("sysinfo.httpsCertificate"), cert.summary), warn: cert.warn }] : []),
  ];
}

async function load() {
  isLoading.value = true;
  const get = (ep: string) => getWithRetry(apiGet, ep).then((r) => r.ok ? r.data : null).catch(() => null);
  const [srv, auth] = await Promise.all([
    get(EP_SYSTEM_INFO), get(EP_AUTH_CHECK),
  ]);
  serverInfo.value = srv;

  sections.value = [
    {
      label: t("sysinfo.anyConsole"),
      error: srv ? null : t("sysinfo.loadFailed"),
      rows: srv ? [
        row(t("sysinfo.version"), srv.version),
        row(t("sysinfo.url"), location.origin),
        row(t("sysinfo.auth"), formatAuth(auth)),
        row(t("sysinfo.installDir"), srv.install_dir),
        row(t("sysinfo.user"), srv.user),
        row(t("sysinfo.previewServer"), previewServerStatus(srv)),
        row(t("sysinfo.githubCli"), srv.gh_authenticated ? t("sysinfo.loggedIn", { user: srv.gh_user }) : t("sysinfo.notLoggedIn")),
      ].filter((r) => r.values[0]) : [],
    },
    {
      label: t("sysinfo.host"),
      error: srv ? null : t("sysinfo.loadFailed"),
      rows: srv ? [
        row(t("sysinfo.hostname"), srv.hostname), row(t("sysinfo.os"), srv.os), row(t("sysinfo.ip"), srv.ip),
        row(t("sysinfo.uptime"), srv.uptime), row(t("sysinfo.memory"), srv.memory),
        row(t("sysinfo.cpuTemp"), srv.cpu_temp), row(t("sysinfo.disk"), srv.disk),
      ].filter((r) => r.values[0]) : [],
    },
    ...(srv?.tailscale ? [{
      label: t("sysinfo.tailscale"),
      rows: tailscaleRows(srv.tailscale),
    }] : []),
    {
      label: t("sysinfo.client"),
      rows: [
        row(t("sysinfo.browser"), parseBrowser(navigator.userAgent)),
        // userAgentData は lib.dom 未定義（Chromium系のみの実験的API）のため型だけ補う。
        row(t("sysinfo.platform"), (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || "-"),
        row(t("sysinfo.screen"), `${screen.width} x ${screen.height}`),
        row(t("sysinfo.viewport"), `${window.innerWidth} x ${window.innerHeight}`),
        row(t("sysinfo.visualViewport"), window.visualViewport ? `${Math.round(window.visualViewport.width)} x ${Math.round(window.visualViewport.height)}` : "-"),
        row(t("sysinfo.safeArea"), formatSafeAreaInsets(readSafeAreaInsets())),
        row(t("sysinfo.windowHeight"), t("sysinfo.windowHeightValue", { inner: Math.round(window.innerHeight), outer: Math.round(window.outerHeight) })),
        row(t("sysinfo.heightUnits"), readViewportUnitHeights()),
        row(t("sysinfo.bodyHeight"), `${Math.round(document.body.getBoundingClientRect().height)}`),
        row(t("sysinfo.touch"), layoutStore.isTouchDevice),
        row(t("sysinfo.pwa"), layoutStore.isPwa),
        row(t("sysinfo.online"), navigator.onLine),
        row(t("sysinfo.language"), navigator.language),
      ],
    },
  ];
  isLoading.value = false;
}

async function downloadConfig() {
  const { ok, data } = await getWithRetry(apiGet, EP_SETTINGS_EXPORT, { errorMessage: t("sysinfo.loadConfigFailed") });
  if (!ok) return;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  triggerBlobDownload(blob, "any-console-config.json");
  toast.success(t("sysinfo.configDownloaded"));
}

function triggerConfigUpload() {
  if (configFileInput.value) {
    configFileInput.value.value = "";
    configFileInput.value.click();
  }
}

async function uploadConfig() {
  const file = configFileInput.value?.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const { ok } = await apiPost(EP_SETTINGS_IMPORT, data, { errorMessage: t("sysinfo.importFailed") });
    if (!ok) return;
    toast.success(t("sysinfo.configImported"));
  } catch (e) {
    toast.error(e.message);
  }
}

onMounted(() => { load(); updCheck(); });
defineExpose({ load });
</script>

<style scoped>
.si-body { display: flex; flex-direction: column; }
.si-card { flex-shrink: 0; }
.si-card + .si-card { margin-top: 16px; }
.si-row { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border-bottom: 1px solid var(--border); font-size: 13px; }
.si-row:last-child { border-bottom: none; }
.si-label { flex: 1; color: var(--text-secondary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.si-warn { color: var(--warning, #ffaa00); margin-right: 6px; }
.si-vals { display: flex; gap: 16px; color: var(--text-primary); font-variant-numeric: tabular-nums; flex-shrink: 0; }
.si-update-actions { padding: 10px 12px; }
.si-update-actions .primary { width: 100%; }
.si-backup-desc { margin: 0; padding: 10px 12px 0; font-size: 13px; color: var(--text-secondary); }
.si-backup-toolbar { display: flex; gap: 8px; padding: 10px 12px; }
.si-backup-btn {
  padding: 8px 16px;
  font-size: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-primary);
  flex: 1;
}
</style>

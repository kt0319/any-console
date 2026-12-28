<template>
  <div class="screen-empty-container">
    <div class="screen-empty-content">
      <div class="screen-empty-column screen-empty-column-left">
        <div v-if="setupItems.length > 0" class="screen-empty-section">
          <button
            type="button"
            class="screen-empty-section-label screen-empty-section-toggle"
            :aria-expanded="setupExpanded"
            @click="setupExpanded = !setupExpanded"
          >
            <span class="screen-empty-section-title">
              {{ t("screenEmpty.setup") }}
              <span v-if="setupChecked && !allSetupDone" class="mdi mdi-alert screen-empty-section-warn" :aria-label="t('screenEmpty.setupIncomplete')" :data-tooltip="t('screenEmpty.setupIncomplete')"></span>
            </span>
            <span class="mdi" :class="setupExpanded ? 'mdi-chevron-up' : 'mdi-chevron-down'"></span>
          </button>
          <template v-if="setupExpanded">
            <button
              v-for="item in setupItems"
              :key="item.label"
              type="button"
              class="screen-empty-menu-item hover-bg"
              :class="{ 'screen-empty-menu-item-done': item.done }"
              @click="item.onClick"
            >
              <span :class="`mdi ${item.icon} screen-empty-menu-icon`"></span>
              <span class="screen-empty-menu-label">{{ item.label }}</span>
              <StateCheckbox v-if="item.done" class="screen-empty-menu-check" on :label="t('screenEmpty.setupDone')" />
            </button>
          </template>
        </div>

        <div class="screen-empty-section">
          <div class="screen-empty-section-label">{{ t("screenEmpty.getStarted") }}</div>
          <button type="button" class="screen-empty-menu-item hover-bg" @click="openTerminal">
            <span class="mdi mdi-console screen-empty-menu-icon"></span>
            <span class="screen-empty-menu-label">{{ t("screenEmpty.newTerminal") }}</span>
            <span class="screen-empty-menu-shortcut">{{ globalShortcutLabel("T") }}</span>
          </button>
          <button type="button" class="screen-empty-menu-item hover-bg" @click="$emit('openWorkspace')">
            <span class="mdi mdi-plus screen-empty-menu-icon"></span>
            <span class="screen-empty-menu-label">{{ t("screenEmpty.openSession") }}</span>
            <span class="screen-empty-menu-shortcut">{{ globalShortcutLabel("N") }}</span>
          </button>
          <button type="button" class="screen-empty-menu-item hover-bg" @click="openCommandPalette">
            <span class="mdi mdi-magnify screen-empty-menu-icon"></span>
            <span class="screen-empty-menu-label">{{ t("screenEmpty.commandPalette") }}</span>
            <span class="screen-empty-menu-shortcut">{{ globalShortcutLabel("P") }}</span>
          </button>
          <button type="button" class="screen-empty-menu-item hover-bg" @click="openSettings">
            <span class="mdi mdi-cog screen-empty-menu-icon"></span>
            <span class="screen-empty-menu-label">{{ t("settings.title") }}</span>
            <span class="screen-empty-menu-shortcut">{{ globalShortcutLabel(".") }}</span>
          </button>
        </div>
      </div>

      <div v-if="pinnedJobs.length" class="screen-empty-column screen-empty-column-right">
        <div class="screen-empty-section">
          <div class="screen-empty-section-label">{{ t("screenEmpty.pinnedJobs") }}</div>
          <RecentJobsList variant="pinned" :show-pin-toggle="false" :max="SCREEN_EMPTY_PINNED_JOBS_MAX" />
        </div>
      </div>

      <div v-if="serverInfo" class="screen-empty-server-info">
        <span class="mdi mdi-server-outline"></span>
        <span>{{ serverInfo.hostname }}</span>
        <span v-if="serverInfo.version" class="screen-empty-server-info-sep">·</span>
        <span v-if="serverInfo.version">{{ serverInfo.version }}</span>
      </div>

    </div>
    <StatusOverlay :visible="booting" :label="bootLabel" variant="info" />
  </div>
</template>

<script setup lang="ts">
import StateCheckbox from "./StateCheckbox.vue";
import { t } from "../utils/i18n.ts";
import { computed, onMounted, ref, watch } from "vue";
import { useRecentJobs } from "../composables/useRecentJobs.ts";
import { emit } from "../app-bridge.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { useApi } from "../composables/useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { certExpiryStatus } from "../utils/cert-expiry.ts";
import { globalShortcutLabel as formatGlobalShortcutLabel, isMobileUserAgent } from "../utils/device.ts";
import { EP_SYSTEM_INFO, EP_SETTINGS_AUTH, EP_DEVICES, EP_SETUP_STATUS } from "../utils/endpoints.ts";
import { isSetupDone, type SetupStatus } from "../utils/setup-steps.ts";
import { useSettingsNav } from "../composables/useSettingsNav.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { usePwaInstall } from "../composables/usePwaInstall.ts";
import { SCREEN_EMPTY_PINNED_JOBS_MAX } from "../utils/constants.ts";
import StatusOverlay from "./StatusOverlay.vue";
import RecentJobsList from "./RecentJobsList.vue";

const props = defineProps({
  booting: { type: Boolean, default: false },
  bootMessage: { type: String, default: () => t("common.loading") },
});
defineEmits(["openWorkspace"]);

const bootLabel = computed(() => (props.bootMessage || t("common.loading")).replace(/\.+$/, ""));

const { recentJobs, loadRecentJobs } = useRecentJobs();
const pinnedJobs = computed(() => recentJobs.value.filter((j) => j.pinned));
const { apiGet } = useApi();
const { confirm } = useConfirm();
const layoutStore = useLayoutStore();
const serverInfo = ref<{ hostname?: string, version?: string, gh_authenticated?: boolean, tailscale?: { https_cert?: { expires_at: number } }, full_disk_access?: boolean, server_binary?: string } | null>(null);

const setupStatus = ref<SetupStatus | null>(null);
const eligibleFirstSetup = computed(() => setupStatus.value !== null);
const doneFirstSetup = computed(() => !!setupStatus.value && isSetupDone(setupStatus.value));

// Setup 項目は完了後も消さず、チェックマークで完了を示す（設定済みの内容を見返せるように）。
const authRequired = ref(false);
const hasMobileDevice = ref(false);
const eligiblePhonePairing = computed(() => authRequired.value);
const donePhonePairing = computed(() => hasMobileDevice.value);

// ローカル開発ではHTTPS化不要。PWAインストールはHTTPSが前提のため、HTTPS化後に導線が現れる。
const isLocalDev = ["localhost", "127.0.0.1"].includes(location.hostname);
const eligibleHttpsSetup = computed(() => !isLocalDev);
const doneHttpsSetup = computed(() => location.protocol === "https:");
const eligiblePwaInstall = computed(() => !isLocalDev && location.protocol === "https:");
const donePwaInstall = computed(() => layoutStore.isPwa);

const { promptInstall } = usePwaInstall();

const eligibleGhAuth = computed(() => true);
const doneGhAuth = computed(() => serverInfo.value?.gh_authenticated === true);

// 期限が取れない環境（serve未使用など）では出さない
const certStatus = computed(() => {
  const cert = serverInfo.value?.tailscale?.https_cert;
  return cert ? certExpiryStatus(cert.expires_at) : null;
});
const eligibleCertExpiry = computed(() => certStatus.value !== null);
const doneCertExpiry = computed(() => certStatus.value?.warn === false);

// macOS サーバのみ値が来る。未付与でも動くが、保護フォルダごとの許可ダイアログを避けるために促す。
const eligibleFullDiskAccess = computed(() => serverInfo.value?.full_disk_access !== undefined);
const doneFullDiskAccess = computed(() => serverInfo.value?.full_disk_access === true);

// テンプレート表示・全完了判定・セクション表示可否の3箇所で共有する一覧
const setupItems = computed(() => [
  { eligible: eligibleFirstSetup.value, done: doneFirstSetup.value, icon: "mdi-rocket-launch-outline", label: t("setupWizard.title"), onClick: openFirstSetup },
  { eligible: eligibleHttpsSetup.value, done: doneHttpsSetup.value, icon: "mdi-lock-outline", label: t("screenEmpty.setupHttps"), onClick: showHttpsInstructions },
  { eligible: eligibleCertExpiry.value, done: doneCertExpiry.value, icon: "mdi-certificate-outline", label: t("screenEmpty.httpsCertificate"), onClick: showCertExpiry },
  { eligible: eligiblePwaInstall.value, done: donePwaInstall.value, icon: "mdi-cellphone-arrow-down", label: t("screenEmpty.installApp"), onClick: installPwa },
  { eligible: eligiblePhonePairing.value, done: donePhonePairing.value, icon: "mdi-cellphone", label: t("screenEmpty.openOnPhone"), onClick: openPhonePairing },
  { eligible: eligibleFullDiskAccess.value, done: doneFullDiskAccess.value, icon: "mdi-folder-key-outline", label: t("screenEmpty.fullDiskAccess"), onClick: showFullDiskAccessInstructions },
  { eligible: eligibleGhAuth.value, done: doneGhAuth.value, icon: "mdi-github", label: t("screenEmpty.ghLogin"), onClick: showGhAuthInstructions },
].filter((item) => item.eligible));

const allSetupDone = computed(
  () => setupItems.value.length > 0 && setupItems.value.every((item) => item.done),
);
// 開閉はユーザー操作を尊重し、allSetupDone が変わった時（データ読込完了時）だけ自動追従する
const setupExpanded = ref(false);
const setupChecked = ref(false);
watch(allSetupDone, (done) => { setupExpanded.value = !done; });

onMounted(async () => {
  loadRecentJobs();
  await Promise.all([loadServerInfo(), loadPhonePairingEligibility(), loadSetupStatus()]);
  setupExpanded.value = !allSetupDone.value;
  setupChecked.value = true;
});

async function loadServerInfo() {
  const { ok, data } = await getWithRetry(apiGet, EP_SYSTEM_INFO);
  if (ok && data) serverInfo.value = data;
}

async function loadSetupStatus() {
  const { ok, data } = await apiGet(EP_SETUP_STATUS);
  if (ok && data) setupStatus.value = data;
}

// 設定の画面はこの画面に重ねて開くため、閉じても作り直されない。
const { isOpen: isSettingsOpen } = useSettingsNav();
watch(isSettingsOpen, (open) => { if (!open) loadSetupStatus(); });

async function loadPhonePairingEligibility() {
  const authRes = await getWithRetry(apiGet, EP_SETTINGS_AUTH);
  authRequired.value = !!authRes.data?.auth_required;
  if (!authRequired.value) return;
  const devicesRes = await getWithRetry(apiGet, EP_DEVICES);
  const devices = devicesRes.ok && Array.isArray(devicesRes.data) ? devicesRes.data : [];
  hasMobileDevice.value = devices.some((d) => isMobileUserAgent(d.user_agent));
}

function openCommandPalette() {
  emit("command-palette:open");
}

function openSettings() {
  emit("settings:open");
}

function openFirstSetup() {
  emit("settings:open", { view: "SetupWizard" });
}

function openPhonePairing() {
  emit("settings:open", { view: "PairDeviceConfig" });
}

async function showHttpsInstructions() {
  await confirm(t("screenEmpty.httpsInstructions"), { ok: { label: t("common.gotIt") } });
}

async function showCertExpiry() {
  if (!certStatus.value) return;
  const { warn, expired, summary } = certStatus.value;
  const advice = warn
    ? t(expired ? "screenEmpty.certAdviceExpired" : "screenEmpty.certAdviceSoon")
    : t("screenEmpty.certAdviceOk");
  await confirm(t("screenEmpty.certMessage", { summary, advice }), { ok: { label: t("common.gotIt") } });
}

async function showGhAuthInstructions() {
  await confirm(t("screenEmpty.ghAuthInstructions"), { ok: { label: t("common.gotIt") } });
}

async function showFullDiskAccessInstructions() {
  const binary = serverInfo.value?.server_binary ?? t("screenEmpty.fullDiskAccessBinaryFallback");
  const granted = serverInfo.value?.full_disk_access === true;
  await confirm(
    granted ? t("screenEmpty.fullDiskAccessGranted") : t("screenEmpty.fullDiskAccessInstructions", { binary }),
    { ok: { label: t("common.gotIt") } },
  );
}

function globalShortcutLabel(key: string) {
  return formatGlobalShortcutLabel(key, navigator.userAgent);
}

async function installPwa() {
  if (await promptInstall()) return;
  const instructions = isMobileUserAgent(navigator.userAgent)
    ? t("screenEmpty.installMobileInstructions")
    : t("screenEmpty.installDesktopInstructions");
  await confirm(instructions, { ok: { label: t("common.gotIt") } });
}

function openTerminal() {
  emit("terminal:launch", {});
}
</script>

<style scoped>
.screen-empty-container {
  display: flex;
  flex: 1;
  width: 100%;
  height: 100%;
  padding: 24px 16px;
  position: relative;
  overflow-y: auto;
}

.screen-empty-content {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 360px;
  margin: auto;
}

@media (min-width: 769px) {
  .screen-empty-content {
    display: grid;
    grid-template-columns: 1fr 1fr;
    align-items: start;
    max-width: 640px;
  }

  .screen-empty-column-left {
    grid-column: 1;
  }

  .screen-empty-column-right {
    grid-column: 2;
  }

  .screen-empty-server-info {
    position: absolute;
    right: 16px;
    bottom: 16px;
  }
}

.screen-empty-column {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.screen-empty-section {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.screen-empty-section-label {
  font-size: 10px;
  font-weight: 600;
  color: var(--text-muted);
  letter-spacing: 0.06em;
  padding: 0 8px;
  margin-bottom: 4px;
}

.screen-empty-section-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  width: 100%;
  background: transparent;
  border: none;
  cursor: pointer;
  font-family: inherit;
}

.screen-empty-section-toggle .mdi {
  font-size: 14px;
}

.screen-empty-section-title {
  display: flex;
  align-items: center;
  gap: 4px;
}

.screen-empty-section-warn {
  color: var(--warning, #ffaa00);
}

.screen-empty-menu-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  background: transparent;
  border: none;
  border-radius: var(--radius);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  min-height: 0;
}

.screen-empty-menu-icon {
  font-size: 16px;
  flex-shrink: 0;
  width: 20px;
  text-align: center;
  color: var(--text-muted);
}

.screen-empty-menu-item-done {
  opacity: 0.6;
}

.screen-empty-menu-check {
  margin-left: auto;
}

.screen-empty-menu-label {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.screen-empty-menu-shortcut {
  flex-shrink: 0;
  font-size: 11px;
  color: var(--text-muted);
  margin-left: auto;
  font-family: -apple-system, "Segoe UI", Roboto, sans-serif;
}

.screen-empty-server-info {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 0 8px;
  font-size: 11px;
  color: var(--text-muted);
}

.screen-empty-server-info-sep {
  opacity: 0.6;
}

</style>

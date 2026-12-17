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
              Setup
              <span v-if="setupChecked && !allSetupDone" class="mdi mdi-alert screen-empty-section-warn" aria-label="Incomplete setup items" data-tooltip="Incomplete setup items"></span>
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
              <span v-if="item.done" class="mdi mdi-check-circle screen-empty-menu-check" aria-label="Done" data-tooltip="Done"></span>
            </button>
          </template>
        </div>

        <div class="screen-empty-section">
          <div class="screen-empty-section-label">Get Started</div>
          <button type="button" class="screen-empty-menu-item hover-bg" @click="openTerminal">
            <span class="mdi mdi-console screen-empty-menu-icon"></span>
            <span class="screen-empty-menu-label">New Terminal</span>
            <span class="screen-empty-menu-shortcut">{{ globalShortcutLabel("T") }}</span>
          </button>
          <button type="button" class="screen-empty-menu-item hover-bg" @click="$emit('openWorkspace')">
            <span class="mdi mdi-plus screen-empty-menu-icon"></span>
            <span class="screen-empty-menu-label">Open Session</span>
            <span class="screen-empty-menu-shortcut">{{ globalShortcutLabel("N") }}</span>
          </button>
          <button type="button" class="screen-empty-menu-item hover-bg" @click="openCommandPalette">
            <span class="mdi mdi-magnify screen-empty-menu-icon"></span>
            <span class="screen-empty-menu-label">Command Palette</span>
            <span class="screen-empty-menu-shortcut">{{ globalShortcutLabel("P") }}</span>
          </button>
          <button type="button" class="screen-empty-menu-item hover-bg" @click="openSettings">
            <span class="mdi mdi-cog screen-empty-menu-icon"></span>
            <span class="screen-empty-menu-label">Settings</span>
            <span class="screen-empty-menu-shortcut">{{ globalShortcutLabel(".") }}</span>
          </button>
        </div>
      </div>

      <div v-if="pinnedJobs.length" class="screen-empty-column screen-empty-column-right">
        <div class="screen-empty-section">
          <div class="screen-empty-section-label">Pinned Jobs</div>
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
import { computed, onMounted, ref, watch } from "vue";
import { useRecentJobs } from "../composables/useRecentJobs.ts";
import { emit } from "../app-bridge.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { useApi } from "../composables/useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { certExpiryStatus } from "../utils/cert-expiry.ts";
import { globalShortcutLabel as formatGlobalShortcutLabel, isMobileUserAgent } from "../utils/device.ts";
import { EP_SYSTEM_INFO, EP_SETTINGS_AUTH, EP_DEVICES } from "../utils/endpoints.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { usePushNotification } from "../composables/usePushNotification.ts";
import { usePwaInstall } from "../composables/usePwaInstall.ts";
import { useToast } from "../composables/useToast.ts";
import { SCREEN_EMPTY_PINNED_JOBS_MAX } from "../utils/constants.ts";
import StatusOverlay from "./StatusOverlay.vue";
import RecentJobsList from "./RecentJobsList.vue";

const props = defineProps({
  booting: { type: Boolean, default: false },
  bootMessage: { type: String, default: "Loading..." },
});
defineEmits(["openWorkspace"]);

const bootLabel = computed(() => (props.bootMessage || "Loading").replace(/\.+$/, ""));

const { recentJobs, loadRecentJobs } = useRecentJobs();
const pinnedJobs = computed(() => recentJobs.value.filter((j) => j.pinned));
const { apiGet } = useApi();
const { confirm } = useConfirm();
const layoutStore = useLayoutStore();
const serverInfo = ref<{ hostname?: string, version?: string, gh_authenticated?: boolean, tailscale?: { https_cert?: { expires_at: number } }, full_disk_access?: boolean, server_binary?: string, preview_https?: boolean, preview_enabled?: boolean, preview_https_enabled?: boolean } | null>(null);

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

// PWA未インストールの間はブラウザ通知の信頼性が低いため、インストール後に出す。
const push = usePushNotification();
const toast = useToast();
const eligibleEnableNotifications = computed(() =>
  layoutStore.isPwa && push.isSupported && push.permission.value !== "denied"
);
const doneEnableNotifications = computed(() => push.isSubscribed.value);

const eligibleGhAuth = computed(() => true);
const doneGhAuth = computed(() => serverInfo.value?.gh_authenticated === true);

// 期限が取れない環境（serve未使用など）では出さない
const certStatus = computed(() => {
  const cert = serverInfo.value?.tailscale?.https_cert;
  return cert ? certExpiryStatus(cert.expires_at) : null;
});
const eligibleCertExpiry = computed(() => certStatus.value !== null);
const doneCertExpiry = computed(() => certStatus.value?.warn === false);

// メインがHTTPSでproxyだけHTTPだとPWAのプレビューが mixed content でブロックされるため、HTTPS環境でのみ促す（意図的な無効化時は除く）
const eligiblePreviewHttps = computed(() =>
  !isLocalDev && location.protocol === "https:" && serverInfo.value?.preview_enabled !== false && serverInfo.value?.preview_https_enabled !== false,
);
const donePreviewHttps = computed(() => serverInfo.value?.preview_https === true);

// macOS サーバのみ値が来る。未付与でも動くが、保護フォルダごとの許可ダイアログを避けるために促す。
const eligibleFullDiskAccess = computed(() => serverInfo.value?.full_disk_access !== undefined);
const doneFullDiskAccess = computed(() => serverInfo.value?.full_disk_access === true);

// テンプレート表示・全完了判定・セクション表示可否の3箇所で共有する一覧
const setupItems = computed(() => [
  { eligible: eligibleHttpsSetup.value, done: doneHttpsSetup.value, icon: "mdi-lock-outline", label: "Set up HTTPS", onClick: showHttpsInstructions },
  { eligible: eligibleCertExpiry.value, done: doneCertExpiry.value, icon: "mdi-certificate-outline", label: "HTTPS certificate", onClick: showCertExpiry },
  { eligible: eligiblePreviewHttps.value, done: donePreviewHttps.value, icon: "mdi-server", label: "Preview Server HTTPS", onClick: showPreviewHttpsInstructions },
  { eligible: eligiblePwaInstall.value, done: donePwaInstall.value, icon: "mdi-cellphone-arrow-down", label: "Install as app", onClick: installPwa },
  { eligible: eligiblePhonePairing.value, done: donePhonePairing.value, icon: "mdi-cellphone", label: "Open on your phone", onClick: openPhonePairing },
  { eligible: eligibleEnableNotifications.value, done: doneEnableNotifications.value, icon: "mdi-bell-outline", label: "Enable notifications", onClick: enableNotifications },
  { eligible: eligibleFullDiskAccess.value, done: doneFullDiskAccess.value, icon: "mdi-folder-key-outline", label: "Full Disk Access", onClick: showFullDiskAccessInstructions },
  { eligible: eligibleGhAuth.value, done: doneGhAuth.value, icon: "mdi-github", label: "Log in to GitHub CLI", onClick: showGhAuthInstructions },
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
  await Promise.all([push.init(), loadServerInfo(), loadPhonePairingEligibility()]);
  setupExpanded.value = !allSetupDone.value;
  setupChecked.value = true;
});

async function loadServerInfo() {
  const { ok, data } = await getWithRetry(apiGet, EP_SYSTEM_INFO);
  if (ok && data) serverInfo.value = data;
}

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

function openPhonePairing() {
  emit("settings:open", { view: "PairDeviceConfig" });
}

async function showHttpsInstructions() {
  await confirm(
    "Run \"tailscale serve --bg http://127.0.0.1:8888\" on the server to expose any-console over HTTPS. "
    + "Use your configured port if you changed it. HTTPS is required for installing this as an app and for push notifications.",
    { ok: { label: "Got it" } },
  );
}

async function showCertExpiry() {
  if (!certStatus.value) return;
  const { warn, expired, summary } = certStatus.value;
  const advice = warn
    ? (expired ? "The certificate has expired. " : "The certificate expires soon. ")
      + "Tailscale normally renews it automatically; if it does not, run \"tailscale cert\" on the server for this host."
    : "Tailscale renews it automatically before it expires.";
  await confirm(`HTTPS certificate: ${summary}. ${advice}`, { ok: { label: "Got it" } });
}

async function showPreviewHttpsInstructions() {
  await confirm(
    "Run \"./any-console https-setup\" on the server to issue a certificate for dev server previews, then restart any-console. "
    + "Without it, previews are served over HTTP and may be blocked when this app is opened over HTTPS.",
    { ok: { label: "Got it" } },
  );
}

async function showGhAuthInstructions() {
  await confirm(
    "Run \"gh auth login\" on the server (via SSH) so GitHub PR/Actions info can be fetched for your workspaces.",
    { ok: { label: "Got it" } },
  );
}

async function showFullDiskAccessInstructions() {
  const binary = serverInfo.value?.server_binary ?? "the any-console-server binary";
  const granted = serverInfo.value?.full_disk_access === true;
  await confirm(
    granted
      ? "Full Disk Access is granted to the server, so macOS will not ask per-folder permission for Desktop, Documents, Downloads or iCloud Drive."
      : "On the server Mac, open System Settings > Privacy & Security > Full Disk Access and add \"" + binary + "\", then restart any-console. "
        + "This stops macOS from asking permission once per protected folder (Desktop, Documents, Downloads, iCloud Drive). It is optional.",
    { ok: { label: "Got it" } },
  );
}

function globalShortcutLabel(key: string) {
  return formatGlobalShortcutLabel(key, navigator.userAgent);
}

async function installPwa() {
  if (await promptInstall()) return;
  const instructions = isMobileUserAgent(navigator.userAgent)
    ? "Tap the Share icon, then \"Add to Home Screen\"."
    : "Open your browser's menu and choose \"Install\" (or \"Add to Home Screen\").";
  await confirm(instructions, { ok: { label: "Got it" } });
}

async function enableNotifications() {
  const result = await push.subscribe();
  if (!result.ok) toast.error(result.message);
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
  font-size: 16px;
  color: var(--success);
  flex-shrink: 0;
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

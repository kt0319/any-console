<template>
  <div class="modal-scroll-body">
    <div class="settings-menu">
      <div class="settings-category-head">
        <span class="settings-category-title">Manage</span>
      </div>
      <div class="settings-menu-group">
        <button type="button" class="settings-menu-item" @click="pushView('WorkspaceEditList')">
          <span class="mdi mdi-folder-edit-outline"></span> Edit Workspaces
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('JobEditList')">
          <span class="mdi mdi-playlist-edit"></span> Edit Jobs
        </button>
      </div>

      <div class="settings-category-head">
        <span class="settings-category-title">Customize</span>
      </div>
      <div class="settings-menu-group">
        <button type="button" class="settings-menu-item" @click="pushView('TerminalConfig')">
          <span class="mdi mdi-format-font-size-increase"></span> Terminal
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('EditorConfig')">
          <span class="mdi mdi-application-edit-outline"></span> Editor
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('DisplayConfig')">
          <span class="mdi mdi-monitor-eye"></span> Display
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('CircleKeypadConfig')">
          <span class="mdi mdi-gesture-tap"></span> Circle Keypad
          <span class="settings-menu-version" :class="{ 'settings-menu-version-on': circleKeypad.enabled }">{{ circleKeypad.enabled ? "On" : "Off" }}</span>
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('PreviewConfig')">
          <span class="mdi mdi-server"></span> Preview Server
          <span class="settings-menu-version" :class="{ 'settings-menu-version-on': previewEnabled }">{{ previewEnabled ? "On" : "Off" }}</span>
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('NotificationConfig')">
          <span class="mdi mdi-bell-outline"></span> Notifications
          <span class="settings-menu-version" :class="{ 'settings-menu-version-on': isPushSubscribed }">{{ isPushSubscribed ? "On" : "Off" }}</span>
        </button>
      </div>

      <div class="settings-category-head">
        <span class="settings-category-title">System</span>
      </div>
      <div class="settings-menu-group">
        <button type="button" class="settings-menu-item" @click="pushView('AuthConfig')">
          <span class="mdi mdi-shield-lock-outline"></span> Auth
          <span v-if="authWarn" class="settings-menu-warn" data-tooltip="No token configured — anyone with network access can use this console">
            <span class="mdi mdi-alert"></span>
            <span class="settings-menu-warn-text">No token</span>
          </span>
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('ApiTokensConfig')">
          <span class="mdi mdi-key-chain-variant"></span> API Tokens
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('ServerProcesses')">
          <span class="mdi mdi-server"></span> Server Processes
        </button>
        <button type="button" class="settings-menu-item" @click="pushView('ServerInfo')">
          <span class="mdi mdi-information-outline"></span> System Info
          <span v-if="appVersion" class="settings-menu-version">{{ appVersion }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from "vue";
import { useApi } from "../composables/useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { EP_SETTINGS_AUTH, EP_SETTINGS_PREVIEW, EP_SYSTEM_INFO } from "../utils/endpoints.ts";
import { usePushNotification } from "../composables/usePushNotification.ts";
import { useModalView } from "../composables/useModalView.ts";
import { useCircleKeypadConfigStore } from "../stores/circle-keypad-config.ts";

// useModalView の各値は inject（default null はテスト用）。実行時は常に
// provide されるため non-null で扱う。
const modalView = useModalView();
const modalTitle = modalView.modalTitle!;
const pushView = modalView.pushView!;
modalTitle.value = "Settings";

const { apiGet } = useApi();
const authWarn = ref(false);
const appVersion = ref("");
const previewEnabled = ref(true);
const circleKeypad = useCircleKeypadConfigStore();
const { isSubscribed: isPushSubscribed, init: initPush } = usePushNotification();

onMounted(async () => {
  const auth = await getWithRetry(apiGet, EP_SETTINGS_AUTH);
  if (auth.ok) authWarn.value = !auth.data?.auth_required;
  const info = await getWithRetry(apiGet, EP_SYSTEM_INFO);
  if (info.ok && info.data?.version) appVersion.value = info.data.version;
  const preview = await apiGet(EP_SETTINGS_PREVIEW);
  if (preview.ok && typeof preview.data?.enabled === "boolean") previewEnabled.value = preview.data.enabled;
  // Notifications項目の右にOn/Offを出すため、subscription状態（module-level
  // ref）をここでも初期化する。NotificationConfig.vueを一度も開いていないと
  // subscription.valueが未確定のまま（常にOffに見える）ため。
  await initPush();
});
</script>

<style scoped>
.settings-menu {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.settings-category-head {
  margin-top: 8px;
}

.settings-category-head:first-child {
  margin-top: 0;
}

.settings-menu-group {
  display: flex;
  flex-direction: column;
}

/* .settings-menu-item / .settings-menu-version の見た目は
   ui/styles/settings-form.css（グローバル）で定義する。 */
.settings-menu-group .settings-menu-item:last-child {
  border-bottom: none;
}

.settings-menu-warn {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--warning) 15%, transparent);
  color: var(--warning, #ffaa00);
  font-size: 12px;
  font-weight: 500;
}

.settings-menu-warn .mdi {
  font-size: 14px;
}

.settings-menu-version-on {
  color: var(--accent);
}
</style>

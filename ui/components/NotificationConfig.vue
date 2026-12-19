<template>
  <div class="modal-scroll-body">
    <label class="settings-item settings-toggle" :class="{ 'notif-disabled': !isSupported || permission === 'denied' || loading }">
      <input
        type="checkbox"
        :checked="isSubscribed"
        :disabled="!isSupported || permission === 'denied' || loading"
        @change="onToggle"
      />
      <div class="settings-toggle-copy">
        <span class="settings-item-label">{{ t("notifications.push") }}</span>
        <span class="settings-note">
          <template v-if="!isSupported">{{ t("notifications.unsupported") }}</template>
          <template v-else-if="permission === 'denied'">{{ t("notifications.blocked") }}</template>
          <template v-else>{{ t("notifications.pushNote") }}</template>
        </span>
      </div>
    </label>

    <div class="notif-section-title">{{ t("notifications.notifyOn") }}</div>
    <label class="settings-item settings-toggle" :class="{ 'notif-disabled': !isSubscribed }">
      <input type="checkbox" v-model="prefs.dispatch" :disabled="!isSubscribed" @change="savePrefs" />
      <div class="settings-toggle-copy">
        <span class="settings-item-label">{{ t("notifications.dispatch") }}</span>
        <span class="settings-note">{{ t("notifications.dispatchNote") }}</span>
      </div>
    </label>
    <label class="settings-item settings-toggle" :class="{ 'notif-disabled': !isSubscribed }">
      <input type="checkbox" v-model="prefs.phrase" :disabled="!isSubscribed" @change="savePrefs" />
      <div class="settings-toggle-copy">
        <span class="settings-item-label">{{ t("notifications.phraseDetected") }}</span>
        <span class="settings-note">{{ t("notifications.phraseDetectedNote") }}</span>
      </div>
    </label>
    <label class="settings-item" :class="{ 'notif-disabled': !isSubscribed || !prefs.phrase }">
      <span class="settings-item-label">{{ t("notifications.phraseDelay") }}</span>
      <input
        type="number"
        min="0"
        :max="PHRASE_NOTIFY_GRACE_SEC_MAX"
        class="form-input notif-grace-input"
        :disabled="!isSubscribed || !prefs.phrase"
        v-model.number="graceSec"
      />
      <span class="settings-note">
        {{ t("notifications.phraseDelayNote") }}
      </span>
    </label>
    <label class="settings-item settings-toggle" :class="{ 'notif-disabled': !isSubscribed }">
      <input type="checkbox" v-model="prefs.blocked" :disabled="!isSubscribed" @change="savePrefs" />
      <div class="settings-toggle-copy">
        <span class="settings-item-label">{{ t("notifications.agentBlocked") }}</span>
        <span class="settings-note">{{ t("notifications.agentBlockedNote") }}</span>
      </div>
    </label>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, onMounted, watch } from "vue";
import { usePushNotification } from "../composables/usePushNotification.ts";
import { useApi } from "../composables/useApi.ts";
import { useToast } from "../composables/useToast.ts";
import { EP_SETTINGS_NOTIFICATIONS } from "../utils/endpoints.ts";
import {
  LS_KEY_NOTIF_PREFS,
  NOTIFY_GRACE_DEBOUNCE_MS,
  PHRASE_NOTIFY_GRACE_SEC_DEFAULT,
  PHRASE_NOTIFY_GRACE_SEC_MAX,
} from "../utils/constants.ts";
import { safeJsonLoad, safeJsonSave } from "../utils/storage.ts";
import { useModalView } from "../composables/useModalView.ts";

const { modalTitle } = useModalView();
modalTitle!.value = t("settings.notifications");

const { isSupported, isSubscribed, permission, subscribe, unsubscribe, init } = usePushNotification();
const { apiGet, apiPut } = useApi();
const toast = useToast();
const loading = ref(false);
const graceSec = ref(PHRASE_NOTIFY_GRACE_SEC_DEFAULT);
let graceSecLoaded = false;

async function loadGraceSec() {
  const { ok, data } = await apiGet(EP_SETTINGS_NOTIFICATIONS);
  if (ok && Number.isInteger(data?.phrase_notify_grace_sec)) {
    graceSec.value = data.phrase_notify_grace_sec;
  }
  graceSecLoaded = true;
}

let graceSaveTimer: ReturnType<typeof setTimeout> | null = null;
watch(graceSec, (val) => {
  if (!graceSecLoaded) return;
  clearTimeout(graceSaveTimer ?? undefined);
  graceSaveTimer = setTimeout(async () => {
    const clamped = Math.min(PHRASE_NOTIFY_GRACE_SEC_MAX, Math.max(0, Number.isFinite(val) ? Math.trunc(val) : PHRASE_NOTIFY_GRACE_SEC_DEFAULT));
    graceSec.value = clamped;
    await apiPut(EP_SETTINGS_NOTIFICATIONS, { phrase_notify_grace_sec: clamped });
  }, NOTIFY_GRACE_DEBOUNCE_MS);
});

const DEFAULT_PREFS = { dispatch: true, phrase: true, blocked: true };

const prefs = ref({ ...DEFAULT_PREFS });

function loadPrefs() {
  const saved = safeJsonLoad<Partial<typeof DEFAULT_PREFS> | null>(LS_KEY_NOTIF_PREFS, null);
  if (saved) prefs.value = { ...DEFAULT_PREFS, ...saved };
}

async function savePrefs() {
  safeJsonSave(LS_KEY_NOTIF_PREFS, prefs.value);
  await syncPrefsToSW();
}

async function syncPrefsToSW() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    reg.active?.postMessage({ type: "sync-notif-prefs", prefs: prefs.value });
  } catch (_e) {}
}

async function onToggle() {
  loading.value = true;
  if (isSubscribed.value) {
    await unsubscribe();
  } else {
    const result = await subscribe();
    if (!result.ok) toast.error(result.message);
  }
  loading.value = false;
}

onMounted(async () => {
  loadPrefs();
  await init();
  await syncPrefsToSW();
  await loadGraceSec();
});
</script>

<style scoped>
.notif-grace-input {
  max-width: 100px;
}

.notif-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.notif-section-title {
  padding: 12px 16px 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--text-secondary);
  letter-spacing: 0.06em;
}
</style>

<template>
  <div class="modal-scroll-body">
    <div class="settings-note display-settings-device-note">
      <span class="mdi mdi-cellphone-cog" aria-hidden="true"></span>
      {{ t("display.deviceOnly") }}
    </div>
    <div class="settings-category-head">
      <span class="settings-category-title">{{ t("display.general") }}</span>
    </div>
    <div class="settings-item">
      <label class="settings-item-label" for="display-language-select">{{ t("language.title") }}</label>
      <select id="display-language-select" class="form-input" :value="localePreference" @change="setLocalePreference(($event.target as HTMLSelectElement).value as LocalePreference)">
        <option v-for="option in languageOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
      </select>
      <span class="settings-note">{{ t("language.hint") }}</span>
    </div>
    <div class="settings-item">
      <label class="settings-item-label" for="display-sidebar-active-minutes">{{ t("display.sidebarActiveMinutes") }}</label>
      <input
        id="display-sidebar-active-minutes"
        class="form-input display-settings-minutes-input"
        type="number"
        inputmode="numeric"
        :min="SIDEBAR_ACTIVE_MINUTES_MIN"
        :max="SIDEBAR_ACTIVE_MINUTES_MAX"
        :value="layoutPrefs.sidebarActiveMinutes"
        @change="onSidebarActiveMinutesChange($event.target as HTMLInputElement)"
      />
      <span class="settings-note">{{ t("display.sidebarActiveMinutesNote") }}</span>
    </div>
    <div class="settings-category-head">
      <span class="settings-category-title">{{ t("display.wideScreen") }}</span>
    </div>
    <div class="settings-item">
      <span class="settings-note">{{ t("display.wideAppliesTo", { width: MOBILE_BREAKPOINT_PX }) }}</span>
      <div class="display-settings-with-preview">
        <div class="display-settings-controls">
        <div class="display-settings-field">
          <span class="display-settings-field-label">{{ t("display.tabBar") }}</span>
          <div class="display-settings-radio-row">
            <label class="form-check-label"><input type="radio" v-model="layoutPrefs.wideTabPosition" value="top" /> {{ t("display.top") }}</label>
            <label class="form-check-label"><input type="radio" v-model="layoutPrefs.wideTabPosition" value="bottom" /> {{ t("display.bottom") }}</label>
          </div>
        </div>
        <DisplayToggleChoice v-model="layoutPrefs.wideTitleBarPosition" :label="t('display.titleBar')" :groups="TITLE_BAR_GROUPS" default-on="top" />
        <DisplayToggleChoice v-model="layoutPrefs.wideKeyboardBarMode" :label="t('display.keyboardBar')" :groups="KEYBOARD_BAR_GROUPS" default-on="sidebar" />
        <DisplayToggleChoice v-model="layoutPrefs.wideInfoPillMode" :label="t('display.infoPills')" :groups="INFO_PILL_GROUPS" default-on="float-top" />
        </div>
        <DisplayLayoutPreview :prefs="layoutPrefs" screen="wide" />
      </div>
    </div>
    <div class="settings-category-head">
      <span class="settings-category-title">{{ t("display.narrowScreen") }}</span>
    </div>
    <div class="settings-item">
      <span class="settings-note">{{ t("display.narrowAppliesTo", { width: MOBILE_BREAKPOINT_PX }) }}</span>
      <div class="display-settings-with-preview">
        <div class="display-settings-controls">
        <div class="display-settings-field">
          <span class="display-settings-field-label">{{ t("display.tabBar") }}</span>
          <div class="display-settings-radio-row">
            <label class="form-check-label"><input type="radio" v-model="layoutPrefs.narrowTabPosition" value="top" /> {{ t("display.top") }}</label>
            <label class="form-check-label"><input type="radio" v-model="layoutPrefs.narrowTabPosition" value="bottom" /> {{ t("display.bottom") }}</label>
          </div>
        </div>
        <DisplayToggleChoice v-model="layoutPrefs.narrowTitleBarPosition" :label="t('display.titleBar')" :groups="TITLE_BAR_GROUPS" default-on="bottom" />
        <div class="display-settings-field">
          <label class="form-check-label display-settings-field-label">
            <input type="checkbox" v-model="layoutPrefs.narrowKeyboardBar" />
            {{ t("display.keyboardBar") }}
          </label>
        </div>
        <DisplayToggleChoice v-model="layoutPrefs.narrowInfoPillMode" :label="t('display.infoPills')" :groups="INFO_PILL_GROUPS" default-on="float-bottom" />
        </div>
        <DisplayLayoutPreview :prefs="layoutPrefs" screen="narrow" />
      </div>
    </div>
    <div class="settings-category-head">
      <span class="settings-category-title">{{ t("display.debug") }}</span>
    </div>
    <label class="settings-item settings-toggle">
      <input type="checkbox" v-model="debugMode" />
      <div class="settings-toggle-copy">
        <span class="settings-item-label">{{ t("display.debugMode") }}</span>
        <span class="settings-note">{{ t("display.debugModeNote") }}</span>
      </div>
    </label>
    <div class="settings-item" :class="{ 'display-settings-disabled': !debugMode }">
      <span class="settings-item-label">{{ t("display.logLevels") }}</span>
      <div class="display-settings-level-list">
        <label v-for="level in DEBUG_LEVELS" :key="level" class="display-settings-level-item">
          <input type="checkbox" :checked="debugLevels.has(level)" :disabled="!debugMode" @change="toggleLevel(level)" />
          <span :class="`debug-level-label debug-level-${level}`">{{ level }}</span>
        </label>
      </div>
    </div>
    <div class="display-settings-actions">
      <button type="button" class="display-settings-reset-btn" @click="resetAll">{{ t("display.reset") }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t, useLocale, setLocalePreference, SUPPORTED_LOCALES, LOCALE_LABELS } from "../utils/i18n.ts";
import type { LocalePreference } from "../utils/i18n.ts";
import { computed, onMounted } from "vue";
import DisplayToggleChoice from "./DisplayToggleChoice.vue";
import DisplayLayoutPreview from "./DisplayLayoutPreview.vue";
import { useDebugMode, useDebugLevels } from "../composables/useDebugMode.ts";
import { useLayoutPrefs } from "../composables/useLayoutPrefs.ts";
import { DEFAULT_LAYOUT_PREFS, SIDEBAR_ACTIVE_MINUTES_MAX, SIDEBAR_ACTIVE_MINUTES_MIN, normalizeSidebarActiveMinutes } from "../utils/layout-prefs.ts";
import { DEBUG_LEVELS, MOBILE_BREAKPOINT_PX } from "../utils/constants.ts";
import { useModalView } from "../composables/useModalView.ts";

const POSITION_GROUP = { name: "position", options: [{ value: "top", get label() { return t("display.top"); } }, { value: "bottom", get label() { return t("display.bottom"); } }] };
const TITLE_BAR_GROUPS = [POSITION_GROUP];
const KEYBOARD_BAR_GROUPS = [{ name: "width", checkbox: { get label() { return t("display.fullWidth"); }, checked: "full", unchecked: "sidebar" } }];
const INFO_PILL_GROUPS = [{ name: "style", checkbox: { get label() { return t("display.float"); }, checked: "float", unchecked: "bar" } }, POSITION_GROUP];

const { modalTitle } = useModalView();
const debugMode = useDebugMode();
const debugLevels = useDebugLevels();
const layoutPrefs = useLayoutPrefs();
const { preference: localePreference } = useLocale();

const languageOptions = computed<{ value: LocalePreference, label: string }[]>(() => [
  { value: "auto", label: t("language.auto") },
  ...SUPPORTED_LOCALES.map((value) => ({ value, label: LOCALE_LABELS[value] })),
]);

function toggleLevel(level: string) {
  const next = new Set(debugLevels.value);
  if (next.has(level)) next.delete(level);
  else next.add(level);
  debugLevels.value = next;
}

function onSidebarActiveMinutesChange(input: HTMLInputElement) {
  const minutes = normalizeSidebarActiveMinutes(input.valueAsNumber, layoutPrefs.value.sidebarActiveMinutes);
  layoutPrefs.value.sidebarActiveMinutes = minutes;
  input.value = String(minutes);
}

function resetAll() {
  layoutPrefs.value = { ...DEFAULT_LAYOUT_PREFS };
  debugMode.value = false;
  debugLevels.value = new Set(DEBUG_LEVELS);
}

onMounted(() => { modalTitle!.value = t("settings.display"); });
</script>

<style scoped>
/* 広い幅では、左に項目、図は行の真ん中、右は余白にする。 */
.display-settings-with-preview {
  display: grid;
  grid-template-columns: minmax(max-content, 1fr) minmax(0, 420px) 1fr;
  align-items: center;
  column-gap: 12px;
}

.display-settings-controls {
  min-width: 0;
}

.display-settings-with-preview > :deep(.layout-preview) {
  grid-column: 2;
  justify-self: center;
}

/* スマホの幅では、項目の幅を決めて、残りの中央に図を置く。 */
@media (max-width: 520px) {
  .display-settings-with-preview {
    display: flex;
  }

  .display-settings-controls {
    flex: 0 1 44%;
  }

  .display-settings-with-preview > :deep(.layout-preview) {
    margin-inline: auto;
  }
}

.display-settings-minutes-input {
  width: 120px;
}

.display-settings-device-note {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 10px 4px;
  border-bottom: 1px solid var(--border);
}

.display-settings-field {
  margin-top: 8px;
}

/* チェックとラジオを押しやすくする（行の高さと、選択肢どうしの間隔を広げ、つまみも大きくする）。 */
.display-settings-field :deep(.form-check-label) {
  min-height: 36px;
  padding: 4px 0;
  white-space: normal;
  flex-shrink: 1;
}

.display-settings-field :deep(.display-settings-radio-row) {
  gap: 20px;
}

.display-settings-field :deep(input[type="checkbox"]),
.display-settings-field :deep(input[type="radio"]) {
  width: 18px;
  height: 18px;
  flex: 0 0 auto;
  accent-color: var(--accent);
}

.display-settings-field :deep(.display-settings-choices) {
  padding-left: 24px;
}

.display-settings-field-label,
.display-settings-field :deep(.display-settings-field-label) {
  display: flex;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.display-settings-level-list {
  display: flex;
  gap: 20px;
  margin-top: 4px;
}

.display-settings-level-item {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 36px;
  padding: 4px 0;
  cursor: pointer;
  font-size: 13px;
}

.display-settings-level-item input[type="checkbox"] {
  width: 18px;
  height: 18px;
  flex: 0 0 auto;
  accent-color: var(--accent);
}

.debug-level-label { font-weight: 600; }
.debug-level-warn { color: var(--warning); }
.debug-level-error { color: var(--error); }
.debug-level-info { color: var(--accent); }
.debug-level-log { color: var(--text-secondary); }

.display-settings-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}

.display-settings-reset-btn {
  min-height: 40px;
}
</style>

<template>
  <div class="modal-scroll-body icon-picker-body">
    <div v-if="mode !== 'text'" class="icon-picker-mode-row">
      <label class="icon-picker-mode-option">
        <input type="radio" name="icon-picker-mode" value="mdi" v-model="mode" @change="onModeChange" />
        {{ t("iconPicker.modeMdi") }}
      </label>
      <label class="icon-picker-mode-option">
        <input type="radio" name="icon-picker-mode" value="favicon" v-model="mode" @change="onModeChange" />
        {{ t("iconPicker.modeFavicon") }}
      </label>
      <label class="icon-picker-mode-option">
        <input type="radio" name="icon-picker-mode" value="image" v-model="mode" @change="onModeChange" />
        {{ t("iconPicker.modeImage") }}
      </label>
    </div>

    <template v-if="mode === 'mdi'">
      <div class="icon-picker-section-label">{{ t("iconPicker.sectionIcon") }}</div>
      <input
        ref="searchRef"
        v-model="searchQuery"
        type="text"
        class="form-input icon-picker-search"
        :placeholder="t('iconPicker.searchPlaceholder')"
        autocomplete="off"
      />
      <div class="icon-picker-grid">
        <button
          v-for="name in gridModel.items"
          :key="name"
          type="button"
          class="icon-picker-item"
          :class="{ selected: selectedIcon === `mdi-${name}` }"
          :aria-label="name"
          :data-tooltip="name"
          @click="selectMdiIcon(`mdi-${name}`)"
        ><span :class="`mdi mdi-${name}`"></span></button>
        <div v-if="gridModel.remaining > 0" class="icon-picker-more">{{ t("iconPicker.more", { count: gridModel.remaining }) }}</div>
        <div v-if="gridModel.items.length === 0" class="icon-picker-more">{{ t("iconPicker.noMatch") }}</div>
      </div>

    </template>

    <template v-else-if="mode === 'favicon'">
      <div class="icon-picker-section-label">{{ t("iconPicker.modeFavicon") }}</div>
      <input
        v-model="faviconUrl"
        type="text"
        class="form-input"
        placeholder="https://example.com"
        autocomplete="off"
        @input="onFaviconInput"
      />
    </template>

    <template v-else-if="mode === 'image'">
      <div class="icon-picker-section-label">{{ t("iconPicker.modeImage") }}</div>
      <button type="button" class="icon-picker-upload-btn" @click="triggerUpload">
        <span class="mdi mdi-image-plus"></span> {{ t("iconPicker.chooseImage") }}
      </button>
      <input
        ref="uploadRef"
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp,image/svg+xml"
        style="display:none"
        @change="handleUpload"
      />
    </template>

    <template v-else>
      <div class="icon-picker-section-label">{{ t("iconPicker.modeText") }}</div>
      <input
        v-model="letters"
        type="text"
        class="form-input"
        :maxlength="LETTER_ICON_MAX_CHARS"
        :placeholder="initials"
        :aria-label="t('iconPicker.modeText')"
        autocomplete="off"
        @input="updatePreview"
      />
    </template>

    <template v-if="mode === 'mdi' || mode === 'text'">
      <div class="icon-picker-section-label">{{ t("iconPicker.sectionColor") }}</div>
      <div class="color-palette">
        <button
          v-for="preset in ICON_PRESET_COLORS"
          :key="preset.label"
          type="button"
          class="color-palette-item"
          :class="{ selected: selectedColor === preset.value }"
          :data-tooltip="preset.label"
          :aria-label="preset.label"
          :style="{ background: preset.value || 'var(--text-primary)' }"
          @click="selectColor(preset.value)"
        />
      </div>
    </template>

    <div class="icon-picker-footer">
      <span class="icon-picker-footer-preview" v-html="previewHtml"></span>
      <button v-if="mode !== 'text'" type="button" class="icon-picker-clear-btn" @click="clearAndClose">{{ t("iconPicker.clear") }}</button>
      <button
        type="button"
        class="primary icon-picker-select-btn"
        :disabled="!canSubmit"
        @click="submit"
      >{{ t("iconPicker.select") }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, ref, onMounted } from "vue";
import { useModalView } from "../composables/useModalView.ts";
import { useIconUpload } from "../composables/useIconUpload.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { looksLikeUrl, extractDomain } from "../utils/icon-url.ts";
import { buildIconGridModel } from "../utils/icon-grid.ts";
import { ICON_GRID_MAX_DISPLAY } from "../utils/constants.ts";
import MDI_ICONS from "../data/mdi-icons.ts";
import { ICON_PRESET_COLORS } from "../data/icon-preset-colors.ts";
import {
  TEXT_ICON_PREFIX, LETTER_ICON_MAX_CHARS, initialsForName, sanitizeLetters,
  displayIcon,
} from "../utils/letter-icon.ts";

const { modalTitle, viewState, popView } = useModalView();
modalTitle!.value = t("iconPicker.title");

const { readIconFile } = useIconUpload();

const searchRef = ref<HTMLInputElement | null>(null);
const uploadRef = ref<HTMLInputElement | null>(null);
const mode = ref<"mdi" | "favicon" | "image" | "text">("mdi");
// 「文字」を編集するときだけ渡される。
const isJob = ref(false);
const letterName = ref<string | null>(null);
const letters = ref("");
const initials = computed(() => initialsForName(letterName.value || ""));
// 空欄は指定なし（頭文字）。記号だけの入力は、描ける文字が無いので選べない。
const chosenLetters = computed(() => (letters.value.trim() ? sanitizeLetters(letters.value) : initials.value));
const searchQuery = ref("");
const faviconUrl = ref("");
// mdi-xxx（グリッド選択）とdata:image/...（アップロード）はモードで排他なので別状態にする。
const selectedIcon = ref<string | null>(null);
const uploadedIcon = ref<string | null>(null);
const selectedColor = ref("");
const previewHtml = ref("");
const canSubmit = ref(false);

const gridModel = computed(() =>
  buildIconGridModel(MDI_ICONS, searchQuery.value.trim().toLowerCase(), ICON_GRID_MAX_DISPLAY));

function updatePreview() {
  if (mode.value === "mdi") {
    if (selectedIcon.value) {
      previewHtml.value = renderIconStr(selectedIcon.value, selectedColor.value, 24);
      canSubmit.value = true;
    } else {
      previewHtml.value = "";
      canSubmit.value = false;
    }
    return;
  }
  if (mode.value === "favicon") {
    const raw = faviconUrl.value.trim();
    if (looksLikeUrl(raw)) {
      previewHtml.value = renderIconStr(`favicon:${extractDomain(raw)}`, "", 24);
      canSubmit.value = true;
    } else {
      previewHtml.value = "";
      canSubmit.value = false;
    }
    return;
  }
  if (mode.value === "text") {
    const text = chosenLetters.value;
    previewHtml.value = text
      ? renderIconStr(displayIcon(text, letterName.value || "", isJob.value), selectedColor.value, 24) : "";
    canSubmit.value = !!text;
    return;
  }
  if (uploadedIcon.value) {
    previewHtml.value = renderIconStr(uploadedIcon.value, "", 24);
    canSubmit.value = true;
  } else {
    previewHtml.value = "";
    canSubmit.value = false;
  }
}

function selectMdiIcon(iconName: string) {
  selectedIcon.value = iconName;
  updatePreview();
}

function selectColor(color: string) {
  selectedColor.value = color;
  updatePreview();
}

function onFaviconInput() {
  updatePreview();
}

function onModeChange() {
  updatePreview();
}

function clearAndClose() {
  popView!({ icon: "", color: "" });
}

function triggerUpload() {
  if (uploadRef.value) {
    uploadRef.value.value = "";
    uploadRef.value.click();
  }
}

async function handleUpload() {
  const file = uploadRef.value?.files?.[0];
  if (!file) return;
  const dataUrl = await readIconFile(file);
  if (dataUrl) {
    uploadedIcon.value = dataUrl;
    updatePreview();
  }
  if (uploadRef.value) uploadRef.value.value = "";
}

function submit() {
  if (mode.value === "mdi") {
    if (!selectedIcon.value) return;
    popView!({ icon: selectedIcon.value, color: selectedColor.value });
    return;
  }
  if (mode.value === "favicon") {
    const raw = faviconUrl.value.trim();
    if (looksLikeUrl(raw)) popView!({ icon: `favicon:${extractDomain(raw)}`, color: "" });
    return;
  }
  if (mode.value === "text") {
    const text = chosenLetters.value;
    if (!text) return;
    // 頭文字のままなら指定なしに戻す（名前の変更に追従させる）。
    const icon = text === initials.value ? "" : `${TEXT_ICON_PREFIX}${text}`;
    popView!({ icon, color: selectedColor.value });
    return;
  }
  if (uploadedIcon.value) popView!({ icon: uploadedIcon.value, color: "" });
}

onMounted(() => {
  const currentIcon = viewState!.value?.currentIcon || null;
  const currentColor = viewState!.value?.currentColor || "";
  selectedColor.value = currentColor;
  searchQuery.value = "";
  faviconUrl.value = "";
  letterName.value = viewState!.value?.letterName ?? null;
  isJob.value = !!viewState!.value?.job;
  letters.value = "";

  if (letterName.value !== null) {
    mode.value = "text";
    if (currentIcon?.startsWith(TEXT_ICON_PREFIX)) letters.value = currentIcon.slice(TEXT_ICON_PREFIX.length);
  } else if (currentIcon && currentIcon.startsWith("favicon:")) {
    // favicon:domain から編集を再開できるようURL欄へ復元し、Favicon URLモードを選ぶ。
    mode.value = "favicon";
    faviconUrl.value = `https://${currentIcon.slice("favicon:".length)}`;
  } else if (currentIcon && currentIcon.startsWith("data:image/")) {
    mode.value = "image";
    uploadedIcon.value = currentIcon;
  } else if (currentIcon) {
    mode.value = "mdi";
    selectedIcon.value = currentIcon;
  }
  updatePreview();
});
</script>

<style scoped>
/* 先頭がラジオボタンなので、安全領域の無い端末で画面の上端に張り付かないようにする。 */
.modal-scroll-body.icon-picker-body {
  padding-top: 16px;
}

.icon-picker-item {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-primary);
  font-size: 26px;
  line-height: 1;
  cursor: pointer;
}

.icon-picker-item.selected {
  border-color: var(--accent);
  background: var(--accent-bg-12);
}

.icon-picker-more {
  width: 100%;
  text-align: center;
  font-size: 12px;
  color: var(--text-muted);
  padding: 12px 0;
}

.icon-picker-section-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  margin: 10px 0 6px;
}

.icon-picker-section-label:first-child {
  margin-top: 0;
}

.icon-picker-search {
  margin-bottom: 6px;
}

.color-palette {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.color-palette-item {
  width: 24px;
  height: 24px;
  min-width: 24px;
  min-height: 24px;
  flex-shrink: 0;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  padding: 0;
  margin: 0;
  box-sizing: border-box;
  line-height: 0;
  font-size: 0;
}

.color-palette-item.selected {
  border-color: var(--text-primary);
}

.icon-picker-mode-row {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 10px;
}

.icon-picker-mode-option {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: var(--text-secondary);
  cursor: pointer;
}

.icon-picker-mode-option input[type="radio"] {
  cursor: pointer;
}

.icon-picker-upload-btn {
  min-width: auto;
  min-height: 36px;
  padding: 0 10px;
  display: inline-flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 4px;
  white-space: nowrap;
  line-height: 1;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-muted);
  font-size: 12px;
  cursor: pointer;
  flex-shrink: 0;
}

.icon-picker-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  overflow-y: auto;
  max-height: 220px;
  padding: 4px 0;
  align-content: flex-start;
}

.icon-picker-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
}

.icon-picker-footer-preview {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 32px;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
}

.icon-picker-clear-btn {
  min-width: auto;
  min-height: 36px;
  padding: 0 10px;
  font-size: 12px;
  flex-shrink: 0;
  color: var(--text-muted);
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  cursor: pointer;
}

.icon-picker-select-btn {
  flex: 1;
  min-height: 36px;
}
</style>

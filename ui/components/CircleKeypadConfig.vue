<template>
  <div class="modal-scroll-body ckpad-cfg">
    <div v-if="!circleKeypad.loaded" class="text-muted-center loading-dots">{{ t("common.loadingDots") }}</div>
    <template v-else>
      <div class="ckpad-cfg-section">
        <label class="ckpad-cfg-enable">
          <input type="checkbox" :checked="circleKeypad.enabled" @change="setEnabled(($event.target as HTMLInputElement).checked)">
          {{ t("circleKeypad.enable") }}
        </label>
      </div>

      <div v-if="circleKeypad.enabled" class="ckpad-cfg-section">
        <div class="ckpad-cfg-section-title">{{ t("circleKeypad.preview") }}</div>
        <p class="ckpad-cfg-desc">{{ t("circleKeypad.previewNote") }}</p>
        <div class="ckpad-cfg-preview" :style="previewStyle">
          <CircleKeypad :state="previewState" :keys="keypad.keys.value" :specials="keypad.specials.value" inline @select="toggleSelected" />
        </div>
      </div>

      <div class="ckpad-cfg-section">
        <div class="ckpad-cfg-section-title">{{ t("circleKeypad.directionalKeys") }}</div>
        <p class="ckpad-cfg-desc">{{ t("circleKeypad.directionalKeysNote") }}</p>
        <div class="ckpad-cfg-layers" role="tablist">
          <button v-for="l in layers" :key="l.id" type="button" role="tab" class="ckpad-cfg-layer" :class="{ active: layer === l.id }" :aria-selected="layer === l.id" @click="setLayer(l.id)">{{ l.label }}</button>
        </div>
        <p v-if="layer === 'shift'" class="ckpad-cfg-desc">{{ t("circleKeypad.shiftLayerNote") }}</p>
        <div v-for="(k, i) in layerKeys" :id="rowId(`key:${i}`)" :key="i" class="ckpad-cfg-row" :class="{ selected: selectedId === `key:${i}` }">
          <span class="ckpad-cfg-dir">{{ directions[i] }}</span>
          <select class="form-input ckpad-cfg-select ckpad-cfg-select-modifier" :aria-label="t('circleKeypad.directionModifier', { direction: directions[i] })" :value="modifierIdOf(k)" @change="setModifier(i, ($event.target as HTMLSelectElement).value)">
            <option v-for="m in modifierOptions" :key="m.id" :value="m.id">{{ m.label }}</option>
          </select>
          <select class="form-input ckpad-cfg-select" :aria-label="t('circleKeypad.directionKey', { direction: directions[i] })" :value="baseKeyIdOf(k)" @change="setBaseKey(i, ($event.target as HTMLSelectElement).value)">
            <option value="">{{ t("circleKeypadPreset.none") }}</option>
            <option v-for="bk in baseKeys" :key="bk.id" :value="bk.id">{{ bk.label }}</option>
          </select>
          <label class="ckpad-cfg-repeat">
            <input type="checkbox" :checked="k.repeat" :aria-label="t('circleKeypad.directionRepeat', { direction: directions[i] })" @change="setRepeat(i, ($event.target as HTMLInputElement).checked)">
            {{ t("circleKeypad.repeat") }}
          </label>
        </div>
      </div>

      <div class="ckpad-cfg-section">
        <div class="ckpad-cfg-section-title">{{ t("circleKeypad.cornerActions") }}</div>
        <p class="ckpad-cfg-desc">{{ t("circleKeypad.cornerActionsNote") }}</p>
        <div v-for="(s, i) in circleKeypad.specials" :id="rowId(`special:${i}`)" :key="i" class="ckpad-cfg-row" :class="{ selected: selectedId === `special:${i}` }">
          <span class="ckpad-cfg-dir">{{ corners[i] }}</span>
          <select class="form-input ckpad-cfg-select" :aria-label="t('circleKeypad.corner', { corner: corners[i] })" :value="specialId(s)" @change="setSpecial(i, ($event.target as HTMLSelectElement).value)">
            <option v-for="p in specialPresets" :key="p.id" :value="p.id">{{ p.label }}</option>
          </select>
        </div>
      </div>

      <div class="ckpad-cfg-actions">
        <button type="button" class="ckpad-cfg-reset-btn" @click="reset">{{ t("circleKeypad.reset") }}</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, nextTick, reactive, ref } from "vue";
import { useCircleKeypadConfigStore, type CircleKeypadSpecialDef } from "../stores/circle-keypad-config.ts";
import { useModalView } from "../composables/useModalView.ts";
import { useCircleKeypad } from "../composables/useCircleKeypad.ts";
import CircleKeypad from "./CircleKeypad.vue";
import { CIRCLE_KEYPAD_PREVIEW_SIZE } from "../utils/circle-keypad-geometry.ts";
import {
  CIRCLE_KEYPAD_MODIFIER_OPTIONS,
  CIRCLE_KEYPAD_BASE_KEYS,
  CIRCLE_KEYPAD_SPECIAL_PRESETS,
  CIRCLE_KEYPAD_DIRECTION_LABELS,
  circleKeypadCornerLabels,
  findModifierOption,
  findSpecialPreset,
  modifierIdOf,
  baseKeyIdOf,
  circleKeypadKeyLabel,
} from "../utils/circle-keypad-presets.ts";

const { modalTitle } = useModalView();
// modalTitle は provide 側（モーダルシェル）が常に提供する（null は部分 provide の
// ユニットテスト向けのデフォルト）ため、non-null で扱う。
modalTitle!.value = t("settings.circleKeypad");

const circleKeypad = useCircleKeypadConfigStore();
const keypad = useCircleKeypad();
const selectedId = ref<string | null>(null);
const layer = ref<"normal" | "shift">("normal");
const layers = computed(() => [
  { id: "normal" as const, label: t("circleKeypad.layerNormal") },
  { id: "shift" as const, label: t("circleKeypad.layerShift") },
]);
const layerKeys = computed(() => (layer.value === "shift" ? circleKeypad.shiftKeys : circleKeypad.keys));
const previewState = reactive({
  visible: true,
  originX: 0,
  originY: 0,
  activeId: computed(() => selectedId.value),
  shiftLayer: computed(() => layer.value === "shift"),
});
const previewStyle = {
  width: `${CIRCLE_KEYPAD_PREVIEW_SIZE.width}px`,
  height: `${CIRCLE_KEYPAD_PREVIEW_SIZE.height}px`,
};
const modifierOptions = CIRCLE_KEYPAD_MODIFIER_OPTIONS;
const baseKeys = CIRCLE_KEYPAD_BASE_KEYS;
const specialPresets = CIRCLE_KEYPAD_SPECIAL_PRESETS;
const directions = CIRCLE_KEYPAD_DIRECTION_LABELS;
const corners = computed(() => circleKeypadCornerLabels());

if (!circleKeypad.loaded) circleKeypad.load();

function setLayer(next: "normal" | "shift") {
  layer.value = next;
  keypad.state.shiftLayer = next === "shift";
}

function rowId(id: string) {
  return `ckpad-cfg-row-${id.replace(":", "-")}`;
}

async function toggleSelected(id: string) {
  selectedId.value = selectedId.value === id ? null : id;
  if (!selectedId.value) return;
  await nextTick();
  document.getElementById(rowId(id))?.scrollIntoView?.({ block: "nearest" });
}

function specialId(s: CircleKeypadSpecialDef) {
  return CIRCLE_KEYPAD_SPECIAL_PRESETS.find((p) =>
    p.action === s.action
    && JSON.stringify(p.payload || null) === JSON.stringify(s.payload || null)
  )?.id || "";
}

function setEnabled(v: boolean) {
  circleKeypad.enabled = v;
  circleKeypad.save();
}

function setModifier(i: number, modifierId: string) {
  const mod = findModifierOption(modifierId);
  const k = layerKeys.value[i];
  const key = baseKeyIdOf(k);
  layerKeys.value[i] = { key, ctrl: mod.ctrl, shift: mod.shift, alt: mod.alt, label: circleKeypadKeyLabel(modifierId, key), repeat: !!k.repeat };
  circleKeypad.save();
}

function setBaseKey(i: number, keyId: string) {
  const k = layerKeys.value[i];
  const modifierId = modifierIdOf(k);
  layerKeys.value[i] = { key: keyId, ctrl: !!k.ctrl, shift: !!k.shift, alt: !!k.alt, label: circleKeypadKeyLabel(modifierId, keyId), repeat: !!k.repeat };
  circleKeypad.save();
}

function setRepeat(i: number, repeat: boolean) {
  layerKeys.value[i] = { ...layerKeys.value[i], repeat };
  circleKeypad.save();
}

function setSpecial(i: number, id: string) {
  const p = findSpecialPreset(id);
  if (!p) return;
  circleKeypad.specials[i] = { label: p.label, action: p.action, payload: p.payload || null };
  circleKeypad.save();
}

function reset() {
  circleKeypad.resetToDefaults();
  circleKeypad.save();
}
</script>

<style scoped>
.ckpad-cfg-section + .ckpad-cfg-section {
  margin-top: 16px;
}

.ckpad-cfg-preview {
  position: relative;
  max-width: 100%;
  margin: 4px auto;
  background: var(--bg-primary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.ckpad-cfg-section-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
  padding: 8px 4px 4px;
}

.ckpad-cfg-desc {
  font-size: 11px;
  color: var(--text-muted);
  margin: 0 4px 8px;
}

.ckpad-cfg-layers {
  display: flex;
  gap: 4px;
  margin: 0 4px 8px;
}

.ckpad-cfg-layer {
  flex: 1;
  min-height: 36px;
}

.ckpad-cfg-layer.active {
  border-color: var(--accent);
  color: var(--accent);
}

.ckpad-cfg-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 6px 4px;
}

.ckpad-cfg-row.selected {
  background: var(--bg-tertiary);
  border-radius: var(--radius);
}

.ckpad-cfg-dir {
  flex-shrink: 0;
  width: 88px;
  font-size: 13px;
  color: var(--text-secondary);
}

.ckpad-cfg-select {
  flex: 1;
  min-width: 0;
}

.ckpad-cfg-repeat {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
  user-select: none;
}

.ckpad-cfg-repeat input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent, currentColor);
}

.ckpad-cfg-select-modifier {
  flex: 0 0 40%;
}

.ckpad-cfg-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
  padding: 8px 4px 16px;
}

.ckpad-cfg-reset-btn {
  min-height: 40px;
}

.ckpad-cfg-enable {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 4px;
  font-size: 14px;
  font-weight: 700;
  color: var(--text-primary);
  cursor: pointer;
  user-select: none;
}

.ckpad-cfg-enable input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent, currentColor);
}
</style>

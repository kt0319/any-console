<template>
  <div class="split-drop-overlay">
    <div
      v-for="zone in visibleZones"
      :key="zone.dir"
      :class="`split-drop-zone drop-${zone.dir}`"
      @dragover.prevent
      @dragenter.prevent="onDragEnter"
      @dragleave="onDragLeave"
      @drop="onDrop($event, zone.dir)"
    >
      <span v-if="zone.icon === 'grid'" class="drop-zone-grid-icon" aria-hidden="true">
        <span class="cell tl"></span>
        <span class="cell tr"></span>
        <span class="cell bl"></span>
        <span class="cell br"></span>
      </span>
      <span v-else-if="zone.icon === 'rect'" :class="`drop-zone-rect-icon rect-${zone.dir}`" aria-hidden="true">
        <span class="rect r1"></span>
        <span class="rect r2"></span>
      </span>
      <template v-else>
        <span class="mdi mdi-fullscreen drop-zone-icon"></span>
        <span class="drop-zone-label">{{ t("split.exit") }}</span>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed } from "vue";
import { useLayoutStore } from "../stores/layout.ts";
import { useSplitDropZones } from "../composables/useSplitDropZones.ts";

const layoutStore = useLayoutStore();

// ゾーン一覧（角4 = grid アイコン / 辺4 = rect アイコン / 中央 = 分割解除）。
// left/right はキーボードバーが下端にあるモバイル縦持ちでは出さない。
const ZONES = [
  { dir: "top-left", icon: "grid" },
  { dir: "top-right", icon: "grid" },
  { dir: "bottom-left", icon: "grid" },
  { dir: "bottom-right", icon: "grid" },
  { dir: "left", icon: "rect", hideWhenPanelBottom: true },
  { dir: "right", icon: "rect", hideWhenPanelBottom: true },
  { dir: "top", icon: "rect" },
  { dir: "bottom", icon: "rect" },
  { dir: "center", icon: "exit", splitModeOnly: true },
] as const;

const visibleZones = computed(() => ZONES.filter((zone) => {
  if ("hideWhenPanelBottom" in zone && zone.hideWhenPanelBottom && layoutStore.isTabBarAtBottom) return false;
  if ("splitModeOnly" in zone && zone.splitModeOnly && !layoutStore.isSplitMode) return false;
  return true;
}));

const { onDragEnter, onDragLeave, onDrop } = useSplitDropZones();
</script>

<style scoped>
.split-drop-overlay {
  position: absolute;
  inset: 0;
  z-index: 50;
  pointer-events: none;
}

.split-drop-zone {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  border: 2px dashed color-mix(in srgb, var(--accent) 45%, transparent);
  transition: background 0.15s ease, border-color 0.15s ease;
}

.split-drop-zone.drop-left,
.split-drop-zone.drop-right {
  top: 0;
  bottom: 0;
  width: 25%;
}

.split-drop-zone.drop-top-left,
.split-drop-zone.drop-top-right,
.split-drop-zone.drop-bottom-left,
.split-drop-zone.drop-bottom-right {
  width: 18%;
  height: 18%;
  z-index: 1;
}

.split-drop-zone.drop-top-left { top: 0; left: 0; }
.split-drop-zone.drop-top-right { top: 0; right: 0; }
.split-drop-zone.drop-bottom-left { bottom: 0; left: 0; }
.split-drop-zone.drop-bottom-right { right: 0; bottom: 0; }

.split-drop-zone.drop-left {
  left: 0;
  border-right-style: dashed;
  border-left: none;
  border-top: none;
  border-bottom: none;
}

.split-drop-zone.drop-right {
  right: 0;
  border-left-style: dashed;
  border-right: none;
  border-top: none;
  border-bottom: none;
}

.split-drop-zone.drop-top,
.split-drop-zone.drop-bottom {
  left: 25%;
  right: 25%;
  height: 25%;
}

.split-drop-zone.drop-top {
  top: 0;
  border-bottom-style: dashed;
  border-top: none;
  border-left: none;
  border-right: none;
}

.split-drop-zone.drop-bottom {
  bottom: 0;
  border-top-style: dashed;
  border-bottom: none;
  border-left: none;
  border-right: none;
}

.split-drop-zone.drop-center {
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  width: 140px;
  height: 64px;
  right: auto;
  bottom: auto;
  flex-direction: column;
  gap: 4px;
  border-radius: 8px;
  background: color-mix(in srgb, var(--accent) 18%, transparent);
  border: 2px dashed color-mix(in srgb, var(--accent) 45%, transparent);
}

.split-drop-zone.drop-center .drop-zone-icon {
  color: color-mix(in srgb, var(--accent) 50%, transparent);
}

.split-drop-zone.drop-center .drop-zone-label {
  font-size: 11px;
  color: color-mix(in srgb, var(--accent) 70%, transparent);
  letter-spacing: 0.3px;
  text-transform: none;
  white-space: nowrap;
  transition: color 0.15s ease;
}

.split-drop-zone.drag-over.drop-center {
  background: color-mix(in srgb, var(--accent) 32%, transparent);
  border-color: var(--accent);
}

.split-drop-zone.drag-over.drop-center .drop-zone-icon,
.split-drop-zone.drag-over.drop-center .drop-zone-label {
  color: var(--accent);
}

.split-drop-zone.drag-over {
  background: color-mix(in srgb, var(--accent) 32%, transparent);
  border-color: var(--accent);
}

.split-drop-zone .drop-zone-icon {
  font-size: 24px;
  color: color-mix(in srgb, var(--accent) 40%, transparent);
  transition: color 0.15s ease;
}

.split-drop-zone.drag-over .drop-zone-icon {
  color: var(--accent);
}

.drop-zone-grid-icon {
  display: grid;
  grid-template-columns: repeat(2, 9px);
  grid-template-rows: repeat(2, 9px);
  gap: 3px;
}

.drop-zone-grid-icon .cell {
  width: 9px;
  height: 9px;
  border: 1px solid color-mix(in srgb, var(--accent) 60%, transparent);
  background: transparent;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.split-drop-zone.drop-top-left .drop-zone-grid-icon .cell.tl,
.split-drop-zone.drop-top-right .drop-zone-grid-icon .cell.tr,
.split-drop-zone.drop-bottom-left .drop-zone-grid-icon .cell.bl,
.split-drop-zone.drop-bottom-right .drop-zone-grid-icon .cell.br {
  background: color-mix(in srgb, var(--accent) 45%, transparent);
}

.split-drop-zone.drag-over .drop-zone-grid-icon .cell {
  border-color: var(--accent);
}

.split-drop-zone.drag-over.drop-top-left .drop-zone-grid-icon .cell.tl,
.split-drop-zone.drag-over.drop-top-right .drop-zone-grid-icon .cell.tr,
.split-drop-zone.drag-over.drop-bottom-left .drop-zone-grid-icon .cell.bl,
.split-drop-zone.drag-over.drop-bottom-right .drop-zone-grid-icon .cell.br {
  background: var(--accent);
}

.drop-zone-rect-icon {
  position: relative;
  display: block;
  width: 26px;
  height: 20px;
}

.drop-zone-rect-icon .rect {
  position: absolute;
  border: 1px solid color-mix(in srgb, var(--accent) 60%, transparent);
  border-radius: 2px;
  background: transparent;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.split-drop-zone.drag-over .drop-zone-rect-icon .rect {
  border-color: var(--accent);
}

.rect-left .r1,
.rect-right .r1 {
  top: 2px;
  width: 10px;
  height: 16px;
  background: color-mix(in srgb, var(--accent) 45%, transparent);
}

.rect-left .r1 { left: 2px; }
.rect-right .r1 { right: 2px; }

.rect-left .r2,
.rect-right .r2 {
  top: 2px;
  width: 10px;
  height: 16px;
}

.rect-left .r2 { right: 2px; }
.rect-right .r2 { left: 2px; }

.rect-top .r1,
.rect-bottom .r1 {
  left: 2px;
  width: 22px;
  height: 7px;
  background: color-mix(in srgb, var(--accent) 45%, transparent);
}

.rect-top .r1 { top: 2px; }
.rect-bottom .r1 { bottom: 2px; }

.rect-top .r2,
.rect-bottom .r2 {
  left: 2px;
  width: 22px;
  height: 7px;
}

.rect-top .r2 { bottom: 2px; }
.rect-bottom .r2 { top: 2px; }

.rect-center .r1 {
  left: 4px;
  top: 5px;
  width: 18px;
  height: 10px;
  background: color-mix(in srgb, var(--accent) 30%, transparent);
}

.split-drop-zone.drag-over .rect-left .r1,
.split-drop-zone.drag-over .rect-right .r1,
.split-drop-zone.drag-over .rect-top .r1,
.split-drop-zone.drag-over .rect-bottom .r1,
.split-drop-zone.drag-over .rect-center .r1 {
  background: var(--accent);
}

@media (max-width: 768px) {
  .split-drop-zone.drop-top-left,
  .split-drop-zone.drop-top-right,
  .split-drop-zone.drop-bottom-left,
  .split-drop-zone.drop-bottom-right {
    display: none;
  }

  .split-drop-zone.drop-top,
  .split-drop-zone.drop-bottom {
    left: 0;
    right: 0;
    height: 30%;
  }

  .split-drop-zone.drop-center {
    left: 50%;
    right: auto;
    top: 50%;
    bottom: auto;
    width: 140px;
    height: 64px;
    transform: translate(-50%, -50%);
  }
}
</style>

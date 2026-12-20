<template>
  <div class="layout-preview" :class="`layout-preview-${model.screen}`" :style="{ gridTemplateColumns: model.screen === 'wide' ? `${sidebarWidth} 1fr` : '1fr', gridTemplateRows: rows.map((row) => (row === 'content' ? '1fr' : 'auto')).join(' ') }" aria-hidden="true">
    <div v-if="sidebarRowCount > 0" class="layout-preview-box layout-preview-sidebar" :style="{ gridColumn: 1, gridRow: `1 / ${sidebarRowCount + 1}` }">{{ t("display.previewSidebar") }}</div>
    <template v-for="(row, index) in rows" :key="`${row}-${index}`">
      <div
        v-if="row === 'content'"
        class="layout-preview-cell layout-preview-content"
        :style="cellStyle(row, index)"
      >
        <div v-if="model.pill.kind === 'bar' && model.pill.position === 'top'" class="layout-preview-box layout-preview-pill-bar">{{ PILL_DOTS }}</div>
        <div v-if="model.pill.kind === 'float'" class="layout-preview-pill-float" :class="`layout-preview-pill-float-${model.pill.position}`">{{ PILL_DOTS }}</div>
        <div v-if="model.pill.kind === 'bar' && model.pill.position === 'bottom'" class="layout-preview-box layout-preview-pill-bar layout-preview-pill-bar-bottom">{{ PILL_DOTS }}</div>
      </div>
      <div v-else class="layout-preview-cell layout-preview-box" :class="`layout-preview-${row}`" :style="cellStyle(row, index)">{{ ROW_LABELS[row]() }}</div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { t } from "../utils/i18n.ts";
import type { LayoutPrefs } from "../utils/layout-prefs.ts";
import { layoutPreviewModel, previewRowOrder, previewSidebarRowCount, type PreviewRow, type PreviewScreen } from "../utils/layout-preview.ts";

// 設定の変更がその場で分かるよう、現在の設定から描く装飾の図（操作は設定側のフォームで行う）。
const PILL_DOTS = "●●●";
const props = defineProps<{ prefs: LayoutPrefs, screen: PreviewScreen }>();
const model = computed(() => layoutPreviewModel(props.prefs, props.screen));
const rows = computed(() => previewRowOrder(model.value));
const sidebarRowCount = computed(() => previewSidebarRowCount(model.value, rows.value));
const sidebarWidth = "var(--layout-preview-sidebar-width)";

const ROW_LABELS: Record<Exclude<PreviewRow, "content">, () => string> = {
  title: () => t("display.previewTitleBar"),
  tabs: () => t("display.previewTabs"),
  keys: () => t("display.previewKeyboardBar"),
};

// 広い画面のサイドバーは左の列。全幅のキーボードバーだけが、その下まで広がる。
function cellStyle(row: PreviewRow, index: number) {
  const spansSidebar = model.value.screen === "wide" && row === "keys" && model.value.keyboardBar === "full";
  const column = model.value.screen === "wide" ? (spansSidebar ? "1 / -1" : "2") : "1";
  return { gridColumn: column, gridRow: index + 1 };
}
</script>

<style scoped>
.layout-preview {
  --layout-preview-sidebar-width: 48px;
  display: grid;
  flex: none;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-primary);
  font-size: 13px;
  line-height: 1;
  color: var(--text-secondary);
}

/* 広い画面の図は、項目の右の余白いっぱいに広げる（縦横比は固定）。 */
.layout-preview-wide {
  flex: 1 1 0;
  width: 100%;
  min-width: 0;
  max-width: 420px;
  aspect-ratio: 320 / 196;
}

.layout-preview-narrow {
  width: 176px;
  height: 310px;
}

.layout-preview-box {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  overflow: hidden;
  white-space: nowrap;
  border-radius: 2px;
  background: var(--bg-tertiary);
}

.layout-preview-sidebar {
  height: auto;
  background: var(--bg-secondary);
}

.layout-preview-tabs {
  background: var(--accent);
  color: var(--on-accent);
}

.layout-preview-content {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 0;
  border-radius: 2px;
  background: var(--bg-secondary);
}

.layout-preview-pill-bar-bottom {
  margin-top: auto;
}

.layout-preview-pill-bar {
  justify-content: flex-end;
  padding-right: 6px;
  background: var(--amber);
  color: var(--ink);
  letter-spacing: 1px;
}

.layout-preview-pill-float {
  position: absolute;
  right: 6px;
  padding: 2px 6px;
  letter-spacing: 1px;
  border-radius: 8px;
  background: var(--amber);
  color: var(--ink);
}

.layout-preview-pill-float-top {
  top: 4px;
}

.layout-preview-pill-float-bottom {
  bottom: 4px;
}

.layout-preview-keys {
  background: var(--teal);
  color: var(--ink);
}

/* スマホの幅では、右に置く余白が小さいので、図を縮める。 */
@media (max-width: 520px) {
  .layout-preview {
    --layout-preview-sidebar-width: 30px;
    font-size: 9px;
  }

  .layout-preview-narrow {
    width: 120px;
    height: 212px;
  }

  .layout-preview-box {
    height: 15px;
  }
}
</style>

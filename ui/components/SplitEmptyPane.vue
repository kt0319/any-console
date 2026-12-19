<template>
  <div
    class="empty-pane"
    :class="{ active: isActive }"
    @click="onPaneClick"
  >
    <div class="empty-pane-inner">
      <div class="empty-pane-title-row">
        <div class="empty-pane-title">{{ t("splitPane.openTabPrompt") }}</div>
        <button type="button" class="empty-pane-close-btn" :aria-label="t('splitPane.removePane')" :data-tooltip="t('splitPane.removePane')" @click.stop="onRemovePane">
          <span class="mdi mdi-close"></span>
        </button>
      </div>
      <SplitModeSelector
        :current-mode="currentMode"
        :tab-count="tabCount"
        @select="onSelectMode"
        @click.stop
      />
      <div v-if="openTabs.length === 0" class="empty-pane-hint">{{ t("splitPane.noOpenTabs") }}</div>
      <ul v-else class="empty-pane-list">
        <li
          v-for="tab in openTabs"
          :key="tab.id"
          class="empty-pane-row"
          @click.stop="onSelectTab(tab.id)"
        >
          <span v-if="tab.wsIcon" v-html="renderIconStr(tab.wsIcon.name, tab.wsIcon.color, 14)"></span>
          <span v-if="tab.icon" v-html="renderIconStr(tab.icon.name, tab.icon.color, 14)"></span>
          <span class="empty-pane-row-name text-ellipsis-flex">{{ tab.workspace || tab.label || 'terminal' }}</span>
        </li>
      </ul>
      <div class="empty-pane-actions">
        <button type="button" class="empty-pane-action-btn" :aria-label="t('splitPane.openWorkspace')" :data-tooltip="t('splitPane.openWorkspace')" @click.stop="onOpenWorkspace">
          <span class="mdi mdi-folder-outline"></span> {{ t("splitPane.openWorkspace") }}
        </button>
        <button type="button" class="empty-pane-action-btn" :disabled="!canAddPane" :aria-label="t('splitPane.addPane')" :data-tooltip="t('splitPane.addPane')" @click.stop="onAddPane">
          <span class="mdi mdi-plus-box-outline"></span> {{ t("splitPane.addPane") }}
        </button>
      </div>
    </div>

  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed } from "vue";
import { useTerminalStore } from "../stores/terminal.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { isEmptyPaneId } from "../utils/empty-pane.ts";
import { emit } from "../app-bridge.ts";
import SplitModeSelector from "./SplitModeSelector.vue";

const props = defineProps({
  paneIndex: { type: Number, required: true },
});

const emits = defineEmits(["select-pane"]);

const terminalStore = useTerminalStore();
const layoutStore = useLayoutStore();

// tab は markRaw のため tab.workspace の変更は追跡されない。tabWorkspaceVersion を読んで依存に含める。
const openTabs = computed(() => {
  terminalStore.tabWorkspaceVersion;
  const occupied = new Set();
  const ids = layoutStore.splitPaneTabIds || [];
  ids.forEach((id, idx) => {
    if (idx === props.paneIndex) return;
    if (id == null || isEmptyPaneId(id)) return;
    occupied.add(id);
  });
  return terminalStore.openTabs.filter((t) => !occupied.has(t.id));
});
const isActive = computed(() => layoutStore.activePaneIndex === props.paneIndex);
const currentMode = computed(() => layoutStore.splitLayout || "vertical");
const tabCount = computed(() => terminalStore.openTabs.length);
// ペイン数がタブ数以上だと、これ以上増やしても埋められないペインができるだけなので押せなくする。
const canAddPane = computed(() => layoutStore.splitPaneTabIds.length < tabCount.value);

function onPaneClick() {
  if (!isActive.value) emits("select-pane", props.paneIndex);
}

function onSelectTab(tabId: number) {
  layoutStore.assignTabToPane(props.paneIndex, tabId);
  terminalStore.switchTab(tabId);
}

function onSelectMode(mode: string) {
  if (mode === "normal") {
    layoutStore.exitSplitMode();
    return;
  }
  layoutStore.splitLayout = mode;
}

function onAddPane() {
  layoutStore.addPane(props.paneIndex);
}

function onOpenWorkspace() {
  emit("workspace:openModal");
}

function onRemovePane() {
  // 復帰先タブへの切り替えは layoutStore.removeEmptyPane（exitSplitMode 経由）が行う
  layoutStore.removeEmptyPane(props.paneIndex);
}
</script>

<style scoped>
.empty-pane {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  align-items: stretch;
  justify-content: stretch;
  border: 1px solid var(--border);
  background: var(--bg-secondary);
  overflow: hidden;
  position: relative;
}

.empty-pane.active {
  border-color: var(--accent);
}

.empty-pane-inner {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  overflow: auto;
  min-height: 0;
}

.empty-pane-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.empty-pane-title {
  font-size: 12px;
  color: var(--text-muted);
  letter-spacing: 0.5px;
}

.empty-pane-close-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  padding: 0;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  color: var(--text-muted);
  font-size: 14px;
  cursor: pointer;
}

.empty-pane-close-btn:active {
  transform: scale(0.95);
}

.empty-pane-hint {
  color: var(--text-muted);
  font-size: 13px;
  padding: 8px 0;
}

.empty-pane-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.empty-pane-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  background: var(--bg-tertiary, color-mix(in srgb, var(--ink) 4%, transparent));
  color: var(--text-primary);
  font-size: 13px;
  cursor: pointer;
  min-width: 0;
}

.empty-pane-row:active {
  transform: scale(0.98);
}


.empty-pane-actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.empty-pane-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px 12px;
  min-height: 36px;
  border: 1px solid var(--border);
  border-radius: var(--radius, 6px);
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  flex: 1;
  min-width: 0;
}

.empty-pane-action-btn:active {
  transform: scale(0.98);
}

.empty-pane-action-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

@media (hover: hover) and (pointer: fine) {
  .empty-pane-row:hover {
    border-color: var(--accent);
  }

  .empty-pane-action-btn:hover,
  .empty-pane-close-btn:hover {
    border-color: var(--accent);
    color: var(--text-primary);
  }
}
</style>

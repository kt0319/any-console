<template>
  <div
    class="tab-bar-row"
    :class="{ 'tab-bar-row-palette': isSidebarOpen, 'tab-bar-row-sidebar-open': isSidebarOpen && !isNarrowViewport }"
  >
    <!-- 開いている間は✕になり、右に検索入力を出す。モバイルはタブ類を隠して入力だけ、PCはタブを入力の右へ続ける -->
    <button
      class="tab-menu-btn hover-bg"
      :class="{ active: isSidebarOverlayOpen, 'tab-panel-bottom': isTabBarAtBottom, 'tab-underline-active': isSidebarOverlayOpen, 'tab-underline-top': isTabBarAtBottom }"
      @click="onMenuClick"
      :aria-label="sidebarToggleLabel"
      :aria-expanded="isSidebarOpen ? 'true' : 'false'"
      :data-tooltip="sidebarToggleLabel"
    >
      <span class="tab-menu-icon-slot">
        <Transition name="tab-menu-icon-roll">
          <span
            v-if="activityIcon"
            :key="activityIcon.workspace.name"
            class="tab-menu-icon-roll-item tab-menu-icon-roll-workspace"
            aria-hidden="true"
            v-html="renderIconStr(activityIcon.workspace.icon || 'mdi-console', activityIcon.workspace.icon_color, 18)"
          ></span>
          <span v-else key="menu" :class="['mdi', 'tab-menu-icon-roll-item', isSidebarOpen ? 'mdi-close' : 'mdi-menu']"></span>
        </Transition>
      </span>
    </button>
    <CommandPaletteInput
      v-if="isSidebarOpen"
      class="tab-bar-palette"
      :class="{ 'tab-bar-palette-inline': !isNarrowViewport }"
    />
    <div
      v-show="showTabs"
      ref="tabListEl"
      class="tab-bar"
      :style="tabBarFadeStyle"
      @keydown="onTabListKeydown"
      @scroll="onTabBarScroll"
      @pointerdown="cancelScrollRestore"
      @wheel.passive="cancelScrollRestore"
    >
      <div ref="tabsEl" class="tab-bar-tabs" role="tablist" :aria-label="t('tabBar.openTerminalTabs')">
        <div
          v-for="group in tabGroups"
          :key="group.key"
          class="tab-group"
          role="presentation"
          :class="{ grouped: group.items.length > 1 }"
        >
          <TabItem
            v-for="(item, index) in group.items"
            :key="item.tab.id || item.tab.wsUrl"
            :tab="item.tab"
            :active-tab-id="activeTabId"
            :is-tab-bar-at-bottom="isTabBarAtBottom"
            :is-narrow="isNarrowViewport"
            :in-group="group.items.length > 1"
            :follows-base="index > 0"
            @select="onSelect"
          />
        </div>
      </div>
      <button
        type="button"
        class="tab-menu-btn hover-bg"
        :class="{ active: isSessionOpenOpen, 'tab-panel-bottom': isTabBarAtBottom, 'tab-underline-active': isSessionOpenOpen, 'tab-underline-top': isTabBarAtBottom }"
        @click="onOpenSessionClick"
        :aria-label="openSessionLabel"
        :aria-expanded="isSessionOpenOpen ? 'true' : 'false'"
        :data-tooltip="openSessionLabel"
      >
        <span :class="['mdi', isSessionOpenOpen ? 'mdi-close' : 'mdi-plus']"></span>
      </button>
    </div>
    <button
      v-show="showTabs"
      type="button"
      class="tab-menu-btn hover-bg"
      :class="{ active: isSettingsOpen, 'tab-panel-bottom': isTabBarAtBottom, 'tab-underline-active': isSettingsOpen, 'tab-underline-top': isTabBarAtBottom }"
      @click="onSettingsClick"
      :aria-label="settingsLabel"
      :aria-expanded="isSettingsOpen ? 'true' : 'false'"
      :data-tooltip="settingsLabel"
    >
      <span :class="['mdi', isSettingsOpen ? 'mdi-close' : 'mdi-cog']"></span>
    </button>
    </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type PropType } from "vue";
import TabItem from "./TabItem.vue";
import CommandPaletteInput from "./CommandPaletteInput.vue";
import { useTerminalStore, type TerminalTab } from "../stores/terminal.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { useSessionListOverlay } from "../composables/useSessionListOverlay.ts";
import { useSessionOpenNav } from "../composables/useSessionOpenNav.ts";
import { useSettingsNav } from "../composables/useSettingsNav.ts";
import { useDefaultJob } from "../composables/useDefaultJob.ts";
import { useSidebarActivityIcon } from "../composables/useSidebarActivityIcon.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { emit } from "../app-bridge.ts";
import { nextTabIndex } from "../utils/tab-nav.ts";
import { groupTabsByBaseWorkspace } from "../utils/worktree.ts";
import { scrollFadeMaskImage } from "../utils/scroll-fade.ts";
import { safeStringLoad, safeStringSave } from "../utils/storage.ts";
import { LS_KEY_TAB_BAR_SCROLL, TAB_BAR_FADE_WIDTH_PX } from "../utils/constants.ts";

const terminalStore = useTerminalStore();
// TabItem がジョブアイコンを省くかの判定に使う。
useDefaultJob().loadDefaultJob();
const layoutStore = useLayoutStore();

const props = defineProps({
  tabs: { type: Array as PropType<TerminalTab[]>, default: () => [] },
});

const tabListEl = ref<HTMLElement | null>(null);
const tabsEl = ref<HTMLElement | null>(null);
const activeTabId = computed(() => terminalStore.activeTabId);
const isTabBarAtBottom = computed(() => layoutStore.isTabBarAtBottom);
// サイドバーのインライン/全面オーバーレイ切替と同じ基準。TabItem.vue のラベル表示可否にも使う
const isNarrowViewport = computed(() => layoutStore.isNarrowViewport);
const isSidebarOpen = computed(() => layoutStore.isSessionSidebarOpen);
const isSidebarOverlayOpen = computed(() => isSidebarOpen.value && isNarrowViewport.value);
const showTabs = computed(() => !isSidebarOverlayOpen.value);
const { activityIcon } = useSidebarActivityIcon(isSidebarOpen);
const sidebarToggleLabel = computed(() => (isSidebarOpen.value ? t("tabBar.hideSessionList") : t("tabBar.showSessionList")));
const sortedItems = computed(() => {
  return props.tabs
    .filter((tab) => !terminalStore.tabFlags[tab.id]?.autoDiscovered)
    .map((tab, i) => ({ type: "tab", tab, index: i }));
});

const tabGroups = computed(() => groupTabsByBaseWorkspace(sortedItems.value));

function onSelect(tab: TerminalTab, { skipFocus = false } = {}) {
  emit("tab:select", { tab, skipFocus });
}

function focusTab(tab: TerminalTab) {
  nextTick(() => {
    tabListEl.value?.querySelector<HTMLElement>(`[data-tab-id="${tab.id}"]`)?.focus?.();
  });
}

// 横スクロールで隠れているタブがあることを端のフェードで示す
const canScrollLeft = ref(false);
const canScrollRight = ref(false);
const tabBarFadeStyle = computed(() => {
  const mask = scrollFadeMaskImage(canScrollLeft.value, canScrollRight.value, TAB_BAR_FADE_WIDTH_PX);
  return { maskImage: mask, webkitMaskImage: mask };
});

function updateScrollFade() {
  const el = tabListEl.value;
  if (!el) {
    canScrollLeft.value = false;
    canScrollRight.value = false;
    return;
  }
  canScrollLeft.value = el.scrollLeft > 0;
  canScrollRight.value = el.scrollLeft < el.scrollWidth - el.clientWidth - 1;
}

// iOS はアプリの切り替え時に画面幅を一時的に変えたりページを読み直したりして、位置が失われる。
let savedScrollLeft = Number(safeStringLoad(LS_KEY_TAB_BAR_SCROLL)) || 0;
let pendingScrollLeft = savedScrollLeft;
let observedSize = "";

function tabBarSize(el: HTMLElement) {
  return `${el.clientWidth}/${el.scrollWidth}`;
}

// 読み込み直後などはタブ列が伸び切っておらず途中の位置で止まるため、届くまで幅の変化のたびに繰り返す。
function restoreScrollLeft() {
  const el = tabListEl.value;
  if (!pendingScrollLeft || !el || !sortedItems.value.length) return;
  el.scrollLeft = pendingScrollLeft;
  if (Math.abs(el.scrollLeft - pendingScrollLeft) < 1) pendingScrollLeft = 0;
}

function cancelScrollRestore() {
  pendingScrollLeft = 0;
}

function onTabBarScroll() {
  updateScrollFade();
  const el = tabListEl.value;
  // 幅の変化で切り詰められた位置は、利用者の操作ではないので保存しない。
  if (!el || pendingScrollLeft || tabBarSize(el) !== observedSize) return;
  savedScrollLeft = el.scrollLeft;
  safeStringSave(LS_KEY_TAB_BAR_SCROLL, String(savedScrollLeft));
}

function onTabBarResize() {
  if (tabListEl.value) observedSize = tabBarSize(tabListEl.value);
  pendingScrollLeft = savedScrollLeft;
  restoreScrollLeft();
  updateScrollFade();
}

// 裏にいる間に幅が変わって元に戻ると ResizeObserver が呼ばれないため、復帰時にも戻す。
function onVisibilityChange() {
  if (!document.hidden) onTabBarResize();
}
onMounted(() => document.addEventListener("visibilitychange", onVisibilityChange));
onBeforeUnmount(() => document.removeEventListener("visibilitychange", onVisibilityChange));

let tabBarResizeObserver: ResizeObserver | null = null;
watch(tabListEl, (el) => {
  tabBarResizeObserver?.disconnect();
  tabBarResizeObserver = null;
  if (!el) return;
  tabBarResizeObserver = new ResizeObserver(onTabBarResize);
  tabBarResizeObserver.observe(el);
  if (tabsEl.value) tabBarResizeObserver.observe(tabsEl.value);
  onTabBarResize();
}, { immediate: true });

// コンテナ幅不変でタブ数だけ変わるケースは ResizeObserver で検知できない
watch(() => sortedItems.value.length, () => nextTick(onTabBarResize));

onBeforeUnmount(() => {
  tabBarResizeObserver?.disconnect();
  tabBarResizeObserver = null;
});

function onTabListKeydown(e: KeyboardEvent) {
  const tabs = sortedItems.value.map((item) => item.tab);
  const currentIndex = tabs.findIndex((tab) => tab.id === activeTabId.value);
  const nextIndex = nextTabIndex(e.key, currentIndex, tabs.length);
  if (nextIndex === null) return;

  e.preventDefault();
  const nextTab = tabs[nextIndex];
  onSelect(nextTab, { skipFocus: true });
  focusTab(nextTab);
}

const { isOpen: isSessionListOpen, open: openSessionList, close: closeSessionList } = useSessionListOverlay();
const { isOpen: isSessionOpenOpen, openView: openSessionOpenView, closeNav: closeSessionOpenNav } = useSessionOpenNav();
const { isOpen: isSettingsOpen, openView: openSettingsView, closeNav: closeSettingsNav } = useSettingsNav();
const openSessionLabel = computed(() => (isSessionOpenOpen.value ? t("openSession.closeLabel") : t("tabBar.openSession")));
const settingsLabel = computed(() => (isSettingsOpen.value ? t("tabBar.closeSettings") : t("settings.title")));

function onMenuClick() {
  if (isSessionListOpen.value) closeSessionList();
  else openSessionList();
}

function onOpenSessionClick() {
  if (isSessionOpenOpen.value) closeSessionOpenNav();
  else openSessionOpenView("SessionOpenHome");
}

function onSettingsClick() {
  if (isSettingsOpen.value) closeSettingsNav();
  else openSettingsView("SettingsMenu");
}
</script>

<style scoped>
.tab-bar-row {
  --tab-bar-height: 44px;
  display: flex;
  background: var(--bg-secondary);
  flex-shrink: 0;
  /* ScreenMain.vue の panel-bottom 時と同値にし、SessionListPanel.vue の .settings-panel-header と高さを揃える */
  min-height: var(--tab-bar-height);
}

/* ボタン+検索入力でサイドバー幅（--session-sidebar-width）を占める。サイドバー（absolute, z-index:15）に隠れないよう前面に出す */
.tab-bar-row-sidebar-open {
  position: relative;
  z-index: 16;
}

.tab-bar-palette {
  flex: 1;
  min-width: 0;
  align-self: center;
  margin-right: 8px;
}

/* ボタン（44px+左右margin4px）と右margin8pxを引き、行頭からちょうどサイドバー幅にする */
.tab-bar-palette-inline {
  flex: 0 0 calc(var(--session-sidebar-width) - 52px - 8px);
}

.tab-bar {
  display: flex;
  flex: 1;
  min-width: 0;
  /* .tab-bar-tabs の gap と同じ7px（「+」隣の縦線を整数pxで中央に置くため） */
  gap: 7px;
  padding: 0 8px;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  touch-action: pan-x;
}

.tab-bar::-webkit-scrollbar {
  display: none;
}

/* tablist の直接の子は role="tab" のみ許容（aria-required-children）のため、タブ本体だけをこの要素に分離する。
   flex-shrink:0 でないとラッパーが縮み、固定幅のタブがはみ出して「+」と重なる。はみ出し分は親の .tab-bar でスクロールさせる。 */
.tab-bar-tabs {
  display: flex;
  flex-shrink: 0;
  gap: 7px;
}

.tab-group {
  display: contents;
}

/* ベースとそのworktreeのタブを1つの塊として見せる */
.tab-group.grouped {
  display: flex;
  gap: 7px;
  background: var(--bg-tertiary);
}

/* 隣り合う非アクティブタブの間の縦線。gap(7px)の中央に来るよう -4px ずらす。
   タブは .tab-group ごとに親が分かれるため、グループをまたぐ隣接は別のセレクタで拾う。 */
.tab-group > :deep(.tab-btn:not(.active) + .tab-btn:not(.active))::before,
.tab-group:not(:has(> .tab-btn.active:last-child)) + .tab-group > :deep(.tab-btn:first-child:not(.active))::before {
  content: "";
  position: absolute;
  left: -4px;
  top: 10px;
  bottom: 10px;
  width: 1px;
  background: var(--border);
}

.tab-menu-btn {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  align-self: stretch;
  /* iOS の Safari は伸ばした高さから aspect-ratio で幅を出さず縦長になるため、幅を直接指定する。 */
  width: var(--tab-bar-height);
  margin: 0 4px;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 18px;
  font-weight: 500;
  cursor: pointer;
  touch-action: manipulation;
}

/* 最後のタブが非アクティブの時だけ「+」との間に縦線を出す。隙間 gap(7px)+margin-left(4px)=11px のため -(11+1)/2 = -6px で中央 */
.tab-bar-tabs:has(.tab-btn):not(:has(> .tab-group:last-child > .tab-btn.active:last-child)) + .tab-menu-btn::before {
  content: "";
  position: absolute;
  left: -6px;
  top: 10px;
  bottom: 10px;
  width: 1px;
  background: var(--border);
}

/* 先頭タブが非アクティブの時だけサイドバーボタンとの間に縦線を出す。隙間 margin-right(4px)+padding-left(8px)=12px のため -(12+1)/2 = -6px で中央 */
.tab-bar-row:has(.tab-bar-tabs .tab-btn):not(:has(.tab-bar-tabs > .tab-group:first-child > .tab-btn.active:first-child)) > .tab-menu-btn:first-child:not(.active)::after {
  content: "";
  position: absolute;
  right: -6px;
  top: 10px;
  bottom: 10px;
  width: 1px;
  background: var(--border);
}

.tab-menu-icon-slot {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  pointer-events: none;
}

.tab-menu-icon-roll-item {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.tab-menu-icon-roll-workspace {
  isolation: isolate;
}

.tab-menu-icon-roll-workspace::before {
  content: "";
  position: absolute;
  top: 50%;
  left: 50%;
  width: calc(var(--tab-bar-height) - 12px);
  height: calc(var(--tab-bar-height) - 12px);
  transform: translate(-50%, -50%);
  z-index: -1;
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--text-secondary) 35%, transparent);
  animation: tab-menu-icon-blink 1s ease-in-out infinite;
}

@keyframes tab-menu-icon-blink {
  0%, 100% { opacity: 0.25; }
  50% { opacity: 1; }
}

.tab-menu-icon-roll-enter-active,
.tab-menu-icon-roll-leave-active {
  transition: transform 0.35s ease, opacity 0.35s ease;
}

.tab-menu-icon-roll-enter-from {
  transform: translateY(100%);
  opacity: 0;
}

.tab-menu-icon-roll-leave-to {
  transform: translateY(-100%);
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .tab-menu-icon-roll-workspace::before {
    animation: none;
  }

  .tab-menu-icon-roll-enter-active,
  .tab-menu-icon-roll-leave-active {
    transition: opacity 0.35s ease;
  }

  .tab-menu-icon-roll-enter-from,
  .tab-menu-icon-roll-leave-to {
    transform: none;
  }
}

.tab-menu-btn:active {
  background: var(--bg-tertiary);
}


.tab-menu-btn.active {
  color: var(--text-primary);
  background: var(--accent-bg-12);
}

</style>

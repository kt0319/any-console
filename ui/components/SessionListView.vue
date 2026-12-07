<template>
  <div class="modal-scroll-body session-list-view">
    <div class="session-list-scroll">
      <ul v-if="items.length > 0" class="session-sidebar-list">
        <template v-for="(item, idx) in items" :key="item.id">
        <SessionSidebarRow
          draggable="true"
          :class="{ 'drag-source': dragFromIdx === idx, 'drag-over-above': dropIndicator(idx) === 'above', 'drag-over-below': dropIndicator(idx) === 'below' }"
          :item="item"
          :active="item.id === activeTabId"
          :prs-by-workspace="prsByWorkspace"
          :runs-by-workspace="runsByWorkspace"
          :inactive-count="inactiveToggleCount(idx)"
          :inactive-expanded="isInactiveExpanded(idx)"
          @toggle-inactive="toggleInactive(idx)"
          @select="onSelect(item)"
          @pill-open="onPillOpen(item, $event)"
          @close-tab="onCloseTab(item)"
          @dragstart="onRowDragStart($event, idx)"
          @dragover="onRowDragOver($event, idx)"
          @drop.prevent="onRowDrop(idx)"
          @dragend="resetRowDrag"
        />
        <SessionInactiveWorktrees
          v-if="isInactiveExpanded(idx) && inactiveWorktreesAfter(idx).length > 0"
          :worktrees="inactiveWorktreesAfter(idx)"
          @open="onOpenInactiveWorktree"
        />
        </template>
      </ul>
      <div v-else class="session-sidebar-empty">No sessions</div>

      <button type="button" class="session-sidebar-open-row" @click="openSessionView('SessionOpenHome')">
        <span class="mdi mdi-plus session-sidebar-icon" aria-hidden="true"></span>
        <span>Open session</span>
      </button>

      <!-- タブがまだ無いワークスペースの承認待ちdispatch。通常のセッション行と同じ見た目で、Pendingバッジと非アクティブ色だけで区別する。 -->
      <template v-if="pendingDispatchWorkspaces.length > 0">
        <ul class="session-sidebar-list session-sidebar-list-pending">
        <li v-for="p in pendingDispatchWorkspaces" :key="p.workspace" class="session-sidebar-li session-sidebar-li-pending">
          <span class="session-sidebar-row1" @click="onOpenPendingDispatch(p)">
            <button type="button" class="session-sidebar-item">
              <SessionRowContent :item="p" dim />
            </button>
          </span>
          <span class="session-sidebar-row2" @click="onOpenPendingDispatch(p)">
            <SessionRowMeta :item="p" />
            <span class="session-sidebar-pills-row">
              <InfoPillRow
                class="session-sidebar-pills"
                :tab="{ workspace: p.workspace, wsIcon: p.wsIcon }"
                :max-width="PILL_MAX_WIDTH_UNLIMITED_PX"
                v-bind="buildInfoPillRowProps(p, p.isWorktree)"
                @open="onPendingPillOpen(p, $event)"
              />
            </span>
          </span>
        </li>
        </ul>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, onBeforeUnmount } from "vue";
import { useTerminalStore } from "../stores/terminal.ts";
import { useAgentStateStore } from "../stores/agent-state.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { sessionSidebarItems, pendingDispatchSidebarItems, inactiveWorktreesByBase } from "../utils/session-sidebar.ts";
import { useGitHubPollingFor } from "../composables/useGitHubPolling.ts";
import { usePreviewPorts } from "../composables/usePreviewPorts.ts";
import { useDockerContainers } from "../composables/useDockerContainers.ts";
import { useDispatchQueue } from "../composables/useDispatchQueue.ts";
import { useSessionListOverlay } from "../composables/useSessionListOverlay.ts";
import { useSessionOpenNav } from "../composables/useSessionOpenNav.ts";
import { useInfoPillActions } from "../composables/useInfoPillActions.ts";
import { useTabClose } from "../composables/useTabClose.ts";
import { useSplitDropDrag } from "../composables/useSplitDropDrag.ts";
import InfoPillRow from "./InfoPillRow.vue";
import SessionRowContent from "./SessionRowContent.vue";
import SessionRowMeta from "./SessionRowMeta.vue";
import SessionSidebarRow from "./SessionSidebarRow.vue";
import SessionInactiveWorktrees from "./SessionInactiveWorktrees.vue";
import { useLaunchWorkspace } from "../composables/useLaunchWorkspace.ts";
import { baseWorkspaceName } from "../utils/worktree.ts";
import { emit } from "../app-bridge.ts";
import { PILL_MAX_WIDTH_UNLIMITED_PX } from "../utils/constants.ts";
import { buildInfoPillRowProps } from "../utils/pill-fields.ts";

type SessionItem = ReturnType<typeof sessionSidebarItems>[number];
type PendingDispatchItem = ReturnType<typeof pendingDispatchSidebarItems>[number];

// セッション一覧オーバーレイ（SessionListPanel.vue）の中身。行の組み立ては ui/utils/session-sidebar.ts。

const terminalStore = useTerminalStore();
const agentStateStore = useAgentStateStore();
const layoutStore = useLayoutStore();
const workspaceStore = useWorkspaceStore();
const { confirmAndCloseTab } = useTabClose();
const { close: closeSessionList } = useSessionListOverlay();
const { openView: openSessionView } = useSessionOpenNav();

// GitHub連携のあるワークスペースごとにPR/Actionsをポーリングする（差分開始/停止は useGitHubPollingFor に集約）。
const githubWorkspaceKeys = computed(() => {
  const keys = new Set<string>();
  for (const tab of terminalStore.openTabs) {
    if (!tab.workspace) continue;
    const ws = workspaceStore.allWorkspaces.find((w) => w.name === tab.workspace);
    if (ws?.is_git_repo && ws?.github_url) keys.add(tab.workspace);
  }
  return [...keys];
});

const { prsByWorkspace, runsByWorkspace, issuesByWorkspace } = useGitHubPollingFor(githubWorkspaceKeys);
const { ports: previewPorts, start: startPreviewPolling, stop: stopPreviewPolling } = usePreviewPorts();
const { containers: dockerContainers, start: startDockerPolling, stop: stopDockerPolling } = useDockerContainers();
const { queue: dispatchQueue, allJobs: dispatchAllJobs } = useDispatchQueue();

// 開いているタブが無いワークスペースの承認待ちdispatchを見逃さないよう別枠で出す（組み立てはsessionSidebarItemsと共有）。
const pendingDispatchWorkspaces = computed(() => {
  const openTabWorkspaces = new Set(terminalStore.openTabs.map((t) => t.workspace).filter((w): w is string => Boolean(w)));
  return pendingDispatchSidebarItems(workspaceStore.allWorkspaces, openTabWorkspaces, {
    prsByWorkspace: prsByWorkspace.value,
    runsByWorkspace: runsByWorkspace.value,
    previewPorts: previewPorts.value,
    dockerContainers: dockerContainers.value,
    issuesByWorkspace: issuesByWorkspace.value,
    dispatchQueue: dispatchQueue.value,
    dispatchAllJobs: dispatchAllJobs.value,
    hostname: location.hostname,
  });
});

function onOpenPendingDispatch(p: PendingDispatchItem) {
  workspaceStore.selectedWorkspace = p.workspace;
  // 承認待ちが1件だけなら一覧を経由せずRun Dispatchへ直接飛ぶ。
  const dispatchItemId = p.dispatchItems.length === 1 ? (p.dispatchItems[0] as unknown as { id: string }).id : undefined;
  emit("git:openFileModal", { pane: "dispatch", dispatchItemId });
}

// pending行のピルも対応ペインへ遷移できるようuseInfoPillActionsを共有する（タブが無いのでitem.tab固定、dispatchキーは1件ショートカットと同じ）。
function onPendingPillOpen(p: PendingDispatchItem, key: string) {
  if (key === "dispatch") { onOpenPendingDispatch(p); return; }
  workspaceStore.selectedWorkspace = p.workspace;
  openPaneFor({ workspace: p.workspace }, p, key);
}

function openPaneFor(
  tab: Record<string, any>,
  source: { isGitRepo: boolean; devServerEntry: Record<string, any> | null; ahead?: number; behind?: number },
  key: string,
) {
  const { openPane } = useInfoPillActions({
    tab: ref(tab),
    isGitRepo: ref(source.isGitRepo),
    devServerEntry: ref(source.devServerEntry),
    ahead: ref(source.ahead || 0),
    behind: ref(source.behind || 0),
  });
  openPane(key);
}

const activeTabId = computed(() => terminalStore.activeTabId);

const { startTrackingDrag, cancelDrag } = useSplitDropDrag();
const dragFromIdx = ref<number | null>(null);
const dragOverIdx = ref<number | null>(null);

function onRowDragStart(e: DragEvent, idx: number) {
  dragFromIdx.value = idx;
  e.dataTransfer!.setData("text/plain", String(items.value[idx].id));
  e.dataTransfer!.effectAllowed = "move";
  startTrackingDrag(items.value[idx].id);
}

function onRowDragOver(e: DragEvent, idx: number) {
  if (dragFromIdx.value === null) return;
  e.preventDefault();
  dragOverIdx.value = idx;
}

function onRowDrop(toIdx: number) {
  const fromIdx = dragFromIdx.value;
  resetRowDrag();
  if (fromIdx === null || fromIdx === toIdx) return;
  const fromTabId = items.value[fromIdx]?.id;
  const toTabId = items.value[toIdx]?.id;
  const fromIndex = terminalStore.openTabs.findIndex((t) => t.id === fromTabId);
  const toIndex = terminalStore.openTabs.findIndex((t) => t.id === toTabId);
  if (fromIndex < 0 || toIndex < 0) return;
  terminalStore.moveTab(fromIndex, toIndex);
}

function resetRowDrag() {
  dragFromIdx.value = null;
  dragOverIdx.value = null;
  cancelDrag();
}

function dropIndicator(idx: number): "above" | "below" | "" {
  if (dragFromIdx.value === null || dragOverIdx.value !== idx || dragFromIdx.value === idx) return "";
  return dragFromIdx.value > idx ? "above" : "below";
}

const items = computed(() => {
  // tab は markRaw のため tab.workspace 単体の変更は追跡されない。tabWorkspaceVersion を読んで依存に含める（TabItem と同じ）。
  terminalStore.tabWorkspaceVersion;
  return sessionSidebarItems(terminalStore.openTabs, workspaceStore.allWorkspaces, {
    tabFlags: terminalStore.tabFlags,
    agentStates: agentStateStore.agentStates,
    doneSessions: agentStateStore.doneSessions,
    phraseNotifySessions: agentStateStore.phraseNotifySessions,
    prsByWorkspace: prsByWorkspace.value,
    runsByWorkspace: runsByWorkspace.value,
    previewPorts: previewPorts.value,
    dockerContainers: dockerContainers.value,
    issuesByWorkspace: issuesByWorkspace.value,
    dispatchQueue: dispatchQueue.value,
    dispatchAllJobs: dispatchAllJobs.value,
    hostname: location.hostname,
  });
});

const inactiveByBase = computed(() => inactiveWorktreesByBase(items.value.map((i) => i.tab), workspaceStore.allWorkspaces));

// ベースごとのタブ行の末尾（並びが離れていても最後の1か所）にだけ出す。
const lastRowIdxByBase = computed(() => {
  const last: Record<string, number> = {};
  items.value.forEach((item, idx) => {
    const base = baseWorkspaceName(item.tab.workspace);
    if (base) last[base] = idx;
  });
  return last;
});

const firstRowIdxByBase = computed(() => {
  const first: Record<string, number> = {};
  items.value.forEach((item, idx) => {
    const base = baseWorkspaceName(item.tab.workspace);
    if (base && !(base in first)) first[base] = idx;
  });
  return first;
});

// 既定は畳む。タブの無い worktree は常時見せる必要が無く、開いたセッションの行を押し下げないため。
const expandedInactiveBases = reactive(new Set<string>());

function baseOfRow(idx: number): string {
  return baseWorkspaceName(items.value[idx].tab.workspace);
}

function inactiveToggleCount(idx: number): number {
  const base = baseOfRow(idx);
  return base && firstRowIdxByBase.value[base] === idx ? (inactiveByBase.value[base] || []).length : 0;
}

function isInactiveExpanded(idx: number): boolean {
  return expandedInactiveBases.has(baseOfRow(idx));
}

function toggleInactive(idx: number) {
  const base = baseOfRow(idx);
  if (!expandedInactiveBases.delete(base)) expandedInactiveBases.add(base);
}

function inactiveWorktreesAfter(idx: number): Record<string, any>[] {
  const base = baseWorkspaceName(items.value[idx].tab.workspace);
  return base && lastRowIdxByBase.value[base] === idx ? inactiveByBase.value[base] || [] : [];
}

const { launchWorkspace, loadDefaultJob } = useLaunchWorkspace();

async function onOpenInactiveWorktree(ws: Record<string, any>) {
  await launchWorkspace(ws);
  if (layoutStore.isNarrowViewport) closeSessionList();
}

function onSelect(item: SessionItem) {
  if (item.id !== terminalStore.activeTabId) {
    // モバイルはタッチ操作前提のため、ソフトキーボードの誤起動を避けて skipFocus。
    emit("tab:select", { tab: item.tab, skipFocus: layoutStore.isTabBarAtBottom });
  } else {
    // 既にアクティブなタブ（タブが1つしかない場合等）は switchTab() を経由しないため、
    // ここで明示的にバッジをクリアする。
    agentStateStore.clearSessionNotifyBadges(item.tab.sessionId);
  }
  // モバイルは一覧が全面オーバーレイで切替え先を隠すため閉じる。PCはターミナルと並べて出すので開いたまま。
  if (layoutStore.isNarrowViewport) closeSessionList();
}

function onPillOpen(item: SessionItem, key: string) {
  if (item.id !== terminalStore.activeTabId) {
    emit("tab:select", { tab: item.tab, skipFocus: layoutStore.isTabBarAtBottom });
  }
  // openPaneが積むビュー（WorkspaceDetail等）は同じ共有スタックの続きとして表示されるため、
  // ここでサイドバー自体を閉じない（閉じると開いた直後のビューごと隠れてしまう）。
  openPaneFor(item.tab, item, key);
}

async function onCloseTab(item: SessionItem) {
  await confirmAndCloseTab(item.tab);
}

// ポーリングはこのコンポーネントのマウント/アンマウントに紐付く（SessionListPanel.vue内でマウントされる）。
startPreviewPolling();
startDockerPolling();
loadDefaultJob();

onBeforeUnmount(() => {
  stopPreviewPolling();
  stopDockerPolling();
});
</script>

<style scoped>
/* modal-shell.css の .modal-scroll-body は本文全体をスクロールさせるが、このビューは下部の.session-list-menuを固定して
   .session-list-scrollだけスクロールさせたいため、詳細度に負けないよう!importantで上書きする。 */
.session-list-view {
  overflow-y: hidden !important;
  /* active背景を左右端まで敷くためこのビューだけ0にする（行内の余白は .session-sidebar-item のpadding）。 */
  padding: 0 !important;
}

.session-list-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.session-sidebar-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

/* 承認待ち行は開いているセッションより沈んだ見た目にして非アクティブと分かるようにする。 */
.session-sidebar-li-pending {
  opacity: 0.6;
}

/* 区切りは session-sidebar.css の .session-sidebar-li が最後の行にも border-bottom を出す設計に委ねる（border-topを足すと二重線になる）。 */

/* 共通見た目は、このビューのpending dispatch行とSessionSidebarRow.vueがscopedを跨いで共有するため ui/styles/session-sidebar.css に集約している。 */


/* セッション行（session-sidebar.css）と左端・高さ・区切り線を揃える。 */
.session-sidebar-open-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 0 12px 0 16px;
  border: none;
  border-bottom: 1px solid var(--border);
  border-radius: 0;
  background: transparent;
  color: var(--accent);
  font-size: 14px;
  text-align: left;
  cursor: pointer;
}

.session-sidebar-open-row:active {
  background: var(--bg-tertiary);
}

@media (hover: hover) and (pointer: fine) {
  .session-sidebar-open-row:hover {
    background: var(--accent-bg-12);
  }
}

.session-sidebar-empty {
  padding: 16px 12px;
  font-size: 13px;
  color: var(--text-muted);
}
</style>

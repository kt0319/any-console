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
        <template v-if="isInactiveExpanded(idx)">
          <SessionTablessRow
            v-for="wt in inactiveWorktreesAfter(idx)"
            :key="wt.workspace"
            :item="wt"
            compact
            removable
            @open="onOpenInactiveWorktree(wt.workspace)"
            @remove="onRemoveInactiveWorktree(wt.workspace)"
            @pill-open="onTablessPillOpen(wt, $event)"
          />
        </template>
        </template>
      </ul>
      <div v-else class="session-sidebar-empty">{{ t("sessionList.empty") }}</div>

      <!-- タブがまだ無いワークスペースの承認待ちdispatch。通常のセッション行と同じ見た目で、Pendingバッジと非アクティブ色だけで区別する。 -->
      <template v-if="pendingDispatchWorkspaces.length > 0">
        <ul class="session-sidebar-list session-sidebar-list-pending">
        <template v-for="p in pendingDispatchWorkspaces" :key="p.workspace">
          <SessionTablessRow
            :item="p"
            :inactive-count="worktreesOf(p.workspace).length"
            :inactive-expanded="expandedInactiveBases.has(p.workspace)"
            @toggle-inactive="toggleInactiveBase(p.workspace)"
            @open="onOpenPendingDispatch(p)"
            @pill-open="onTablessPillOpen(p, $event)"
          />
          <template v-if="expandedInactiveBases.has(p.workspace)">
            <SessionTablessRow
              v-for="wt in worktreeRowsOf(p.workspace)"
              :key="wt.workspace"
              :item="wt"
              compact
              removable
              @open="onOpenInactiveWorktree(wt.workspace)"
              @remove="onRemoveInactiveWorktree(wt.workspace)"
              @pill-open="onTablessPillOpen(wt, $event)"
            />
          </template>
        </template>
        </ul>
      </template>

      <!-- manager トークンの範囲内で、最近動いたセッションの無いワークスペース。承認待ち行と同じ薄い見た目で、押すと開く。 -->
      <ul v-if="managedWorkspaces.length > 0" class="session-sidebar-list session-sidebar-list-pending">
        <template v-for="o in managedWorkspaces" :key="o.workspace">
          <SessionTablessRow
            :item="o"
            :changed-at="managedWorkspaceChangedAt(o.workspace)"
            :inactive-count="worktreesOf(o.workspace).length"
            :inactive-expanded="isInactiveBaseExpanded(o.workspace)"
            @toggle-inactive="toggleInactiveBase(o.workspace)"
            @open="onOpenInactiveWorktree(o.workspace)"
            @pill-open="onTablessPillOpen(o, $event)"
          />
          <template v-if="isInactiveBaseExpanded(o.workspace)">
            <SessionTablessRow
              v-for="wt in worktreeRowsOf(o.workspace)"
              :key="wt.workspace"
              :item="wt"
              :changed-at="managedWorkspaceChangedAt(wt.workspace)"
              compact
              removable
              @open="onOpenInactiveWorktree(wt.workspace)"
              @remove="onRemoveInactiveWorktree(wt.workspace)"
              @pill-open="onTablessPillOpen(wt, $event)"
            />
          </template>
        </template>
      </ul>

      <button type="button" class="session-sidebar-open-row" @click="openSessionView('SessionOpenHome')">
        <span class="mdi mdi-plus session-sidebar-icon" aria-hidden="true"></span>
        <span>{{ t("sessionList.openSession") }}</span>
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, reactive, ref, onBeforeUnmount } from "vue";
import { useTerminalStore } from "../stores/terminal.ts";
import { useAgentStateStore } from "../stores/agent-state.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { sessionSidebarItems, pendingDispatchSidebarItems, managedWorkspaceSidebarItems, inactiveWorktreesByBase, tablessSidebarItem } from "../utils/session-sidebar.ts";
import { useGitHubPollingFor } from "../composables/useGitHubPolling.ts";
import { usePreviewPorts } from "../composables/usePreviewPorts.ts";
import { useDockerContainers } from "../composables/useDockerContainers.ts";
import { useDispatchQueue } from "../composables/useDispatchQueue.ts";
import { useManagerWorkspaces } from "../composables/useManagerWorkspaces.ts";
import { managedWorkspaceChangedAt, useRecentlyActiveManagedWorkspaces } from "../composables/useManagedWorkspaceActivity.ts";
import { useSessionListOverlay } from "../composables/useSessionListOverlay.ts";
import { useSessionOpenNav } from "../composables/useSessionOpenNav.ts";
import { useInfoPillActions } from "../composables/useInfoPillActions.ts";
import { useTabClose } from "../composables/useTabClose.ts";
import { useSplitDropDrag } from "../composables/useSplitDropDrag.ts";
import SessionTablessRow from "./SessionTablessRow.vue";
import SessionSidebarRow from "./SessionSidebarRow.vue";
import { useLaunchWorkspace } from "../composables/useLaunchWorkspace.ts";
import { useWorktreeRemoveConfirm } from "../composables/useWorktreeRemoveConfirm.ts";
import { baseWorkspaceName } from "../utils/worktree.ts";
import { emit } from "../app-bridge.ts";

type SessionItem = ReturnType<typeof sessionSidebarItems>[number];
type TablessItem = ReturnType<typeof tablessSidebarItem>;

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
  return pendingDispatchSidebarItems(workspaceStore.allWorkspaces, openTabWorkspaces, pillContext());
});

// manager トークンの範囲のうち、最近動いたワークスペースは、セッションが無くても薄い行で出す（承認待ち行と重複させない）。
const { names: managerNames, load: loadManagerTokens } = useManagerWorkspaces();
const recentlyActiveNames = useRecentlyActiveManagedWorkspaces();
const managedWorkspaces = computed(() => {
  const openTabWorkspaces = new Set(terminalStore.openTabs.map((t) => t.workspace).filter((w): w is string => Boolean(w)));
  const pending = new Set(pendingDispatchWorkspaces.value.map((p) => p.workspace));
  const activeNames = managerNames.value.filter((name) => isRecentlyActiveWithWorktrees(name));
  return managedWorkspaceSidebarItems(workspaceStore.allWorkspaces, activeNames, openTabWorkspaces, pending, pillContext());
});

function pillContext() {
  return {
    prsByWorkspace: prsByWorkspace.value,
    runsByWorkspace: runsByWorkspace.value,
    previewPorts: previewPorts.value,
    dockerContainers: dockerContainers.value,
    issuesByWorkspace: issuesByWorkspace.value,
    dispatchQueue: dispatchQueue.value,
    dispatchAllJobs: dispatchAllJobs.value,
    hostname: location.hostname,
  };
}

function onOpenPendingDispatch(p: TablessItem) {
  workspaceStore.selectedWorkspace = p.workspace;
  // 承認待ちが1件だけなら一覧を経由せずRun Dispatchへ直接飛ぶ。
  const dispatchItemId = p.dispatchItems.length === 1 ? (p.dispatchItems[0] as unknown as { id: string }).id : undefined;
  emit("git:openFileModal", { pane: "dispatch", dispatchItemId });
}

// タブの無い行のピルも対応ペインへ遷移できるようuseInfoPillActionsを共有する（タブが無いのでitem.tab固定、dispatchキーは1件ショートカットと同じ）。
function onTablessPillOpen(p: TablessItem, key: string) {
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
    phraseNotifySessions: agentStateStore.phraseNotifySessions,
    ...pillContext(),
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

// 作成元か、その worktree のどれかが最近動いていれば、作成元の行を出す。
function isRecentlyActiveWithWorktrees(base: string): boolean {
  return recentlyActiveNames.value.has(base) || worktreesOf(base).some((w) => recentlyActiveNames.value.has(w.name));
}

// 手で閉じた時刻。この時刻より後に動いた worktree があるときだけ、また自動で開く。
const collapsedAtByBase = reactive(new Map<string, number>());

// 手で開いたものに加え、手で閉じた後に動いた worktree がある間は自動で開く（動いた worktree の行を見せるため）。
function isInactiveBaseExpanded(base: string): boolean {
  if (expandedInactiveBases.has(base)) return true;
  const collapsedAt = collapsedAtByBase.get(base) ?? 0;
  return worktreesOf(base).some((w) => {
    const changedAt = managedWorkspaceChangedAt(w.name);
    return recentlyActiveNames.value.has(w.name) && changedAt !== undefined && changedAt > collapsedAt;
  });
}

// タブの無い行（承認待ち・管理）には、そのワークスペースの worktree が全部「開いていない」ので、そのまま並べる。
function worktreesOf(base: string) {
  return workspaceStore.allWorkspaces.filter((w) => w.worktree && w.worktree_base === base);
}

function worktreeRowsOf(base: string): TablessItem[] {
  return worktreesOf(base).map((ws) => tablessSidebarItem(ws.name, workspaceStore.allWorkspaces, pillContext()));
}

function toggleInactiveBase(base: string) {
  if (isInactiveBaseExpanded(base)) {
    expandedInactiveBases.delete(base);
    collapsedAtByBase.set(base, Date.now());
  } else {
    expandedInactiveBases.add(base);
  }
}

function inactiveWorktreesAfter(idx: number): TablessItem[] {
  const base = baseWorkspaceName(items.value[idx].tab.workspace);
  if (!base || lastRowIdxByBase.value[base] !== idx) return [];
  return (inactiveByBase.value[base] || []).map((ws) => tablessSidebarItem(ws.name, workspaceStore.allWorkspaces, pillContext()));
}

const { launchWorkspace, loadDefaultJob } = useLaunchWorkspace();

const { confirmAndRemoveWorktree } = useWorktreeRemoveConfirm();

function onRemoveInactiveWorktree(workspace: string) {
  const ws = workspaceStore.allWorkspaces.find((w) => w.name === workspace);
  if (!ws?.worktree_base) return;
  return confirmAndRemoveWorktree(ws.worktree_base, ws);
}

async function onOpenInactiveWorktree(workspace: string) {
  const ws = workspaceStore.allWorkspaces.find((w) => w.name === workspace);
  if (!ws) return;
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
loadManagerTokens();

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
  border-bottom: 1px solid var(--session-sidebar-divider);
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

<template>
  <button
    ref="pillEl"
    class="tab-btn hover-bg"
    :class="{ active: isActive, 'tab-activity': tab._activity, 'tab-working': agentState === 'working', 'tab-blocked': agentState === 'blocked', 'tab-phrase-notify': hasPhraseNotify, dragging: isDragging, 'long-pressing': isLongPressing, 'drag-over-left': effectiveDropSide === 'left', 'drag-over-right': effectiveDropSide === 'right', 'tab-narrow': isNarrow, 'tab-underline-active': isActive, 'tab-underline-top': isTabBarAtBottom }"
    :draggable="canDrag"
    :data-tab-id="tab.id"
    :style="{ '--tab-long-press-ms': `${TAB_LONG_PRESS_CLOSE_MS}ms` }"
    :aria-label="tabAriaLabel"
    :aria-selected="isActive ? 'true' : 'false'"
    :data-tooltip="tabTooltip"
    role="tab"
    :tabindex="isActive ? 0 : -1"
    @click="onClick"
    @dragstart="onDragStart"
    @dragend="onDragEnd"
    @dragover="onDragOverTab"
    @dragleave="onDragLeaveTab"
    @drop="onDropOnTab"
    @touchstart.passive="onTouchStart"
  >
    <template v-if="isWorktree">
      <span class="mdi mdi-file-tree worktree-icon" :aria-label="t('workspaceRow.worktree')" :data-tooltip="t('workspaceRow.worktree')"></span>
    </template>
    <span v-if="showWsIcon" class="tab-icon-badge-wrap">
      <span v-html="wsIconHtml"></span>
      <span v-if="isDirty" class="dirty-badge" :aria-label="t('workspaceRow.uncommittedChanges')"></span>
    </span>
    <span v-if="showJobIcon" class="tab-icon-slot tab-icon-badge-wrap">
      <span v-html="iconHtml"></span>
      <span v-if="!showWsIcon && isDirty" class="dirty-badge" :aria-label="t('workspaceRow.uncommittedChanges')"></span>
    </span>
    <span class="tab-extra" @transitionend="onLabelExpanded">
      <span class="tab-extra-content">
        <span class="tab-label">{{ label }}</span>
        <span
          class="tab-close hover-bg-text"
          :aria-label="t('tab.close')"
          :data-tooltip="t('tab.close')"
          draggable="false"
          @mousedown.stop.prevent="onClosePress"
          @mouseup.stop="onCloseUp"
          @click.stop.prevent
        ><span class="mdi mdi-close"></span></span>
      </span>
    </span>
  </button>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { TAB_LONG_PRESS_CLOSE_MS } from "../utils/constants.ts";
import { findWorkspaceByName } from "../utils/worktree.ts";
import { ref, computed, type PropType } from "vue";
import { renderIconStr } from "../utils/render-icon.ts";
import { useTabClose } from "../composables/useTabClose.ts";
import { isDefaultJob } from "../composables/useDefaultJob.ts";
import { useTabDrag } from "../composables/useTabDrag.ts";
import { useAgentStateStore } from "../stores/agent-state.ts";
import { useTerminalStore, type TerminalTab } from "../stores/terminal.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";

const props = defineProps({
  tab: { type: Object as PropType<TerminalTab>, required: true },
  activeTabId: { type: Number as PropType<number | null>, default: null },
  isTabBarAtBottom: { type: Boolean, default: false },
  isNarrow: { type: Boolean, default: false },
  inGroup: { type: Boolean, default: false },
  followsBase: { type: Boolean, default: false },
});

const emits = defineEmits(["select"]);
const { confirmAndCloseTab } = useTabClose();
const terminalStore = useTerminalStore();
const agentStateStore = useAgentStateStore();
const workspaceStore = useWorkspaceStore();
const pillEl = ref<HTMLElement | null>(null);
let closePending = false;

const isActive = computed(() => props.activeTabId === props.tab.id);
const {
  canDrag,
  isDragging,
  isLongPressing,
  effectiveDropSide,
  onDragStart,
  onDragEnd,
  onDragOverTab,
  onDragLeaveTab,
  onDropOnTab,
  onTouchStart,
  consumeLastInputWasTouch,
  consumeLongPressFired,
} = useTabDrag({
  tabId: () => props.tab.id,
  pillEl,
  isClosePending: () => closePending,
  onLongPress: onClose,
});

// tab は markRaw のため tab.workspace の変更は追跡されない。tabWorkspaceVersion を読んで依存に含める。
const tabWorkspace = computed(() => {
  terminalStore.tabWorkspaceVersion;
  return findWorkspaceByName(props.tab.workspace, workspaceStore.allWorkspaces);
});

const followsBaseAsWorktree = computed(() => !!tabWorkspace.value?.worktree && props.inGroup && props.followsBase);

const label = computed(() => {
  // workspace が falsy でも必ず依存させる（読まないと依存が空になり再評価されない）
  terminalStore.tabWorkspaceVersion;
  if (props.tab.workspace) {
    const ws = tabWorkspace.value;
    // worktree アイコンで判別できるためベース名だけ。ベースの右に続く時はブランチ名
    if (ws?.worktree) {
      if (followsBaseAsWorktree.value && ws.branch) return ws.branch;
      return ws.worktree_base || props.tab.workspace;
    }
    return props.tab.workspace;
  }
  return props.tab.label || "terminal";
});

const isDirty = computed(() => tabWorkspace.value?.clean === false);

const agentState = computed(() => agentStateStore.agentStates[props.tab.sessionId] || "");
const agentStateSource = computed(() => agentStateStore.agentStateSources[props.tab.sessionId] || "");

const hasPhraseNotify = computed(() => !!agentStateStore.phraseNotifySessions[props.tab.sessionId]);

const tabAriaLabel = computed(() => (hasPhraseNotify.value ? t("tab.phraseDetectedLabel", { label: label.value }) : label.value));

// agent detection の判定元はデバッグ用なので aria-label には含めず tooltip だけに足す
const tabTooltip = computed(() => (
  agentState.value && agentStateSource.value
    ? `${tabAriaLabel.value} · ${agentState.value} (${agentStateSource.value})`
    : tabAriaLabel.value
));

const isWorktree = computed(() => !!tabWorkspace.value?.worktree);

const iconSize = 18;

// tab.wsIcon / tab.icon は markRaw 越しだと変更を検知できないため tabWorkspaceVersion に依存させる
const wsIconHtml = computed(() => {
  terminalStore.tabWorkspaceVersion;
  if (props.tab.wsIcon) return renderIconStr(props.tab.wsIcon.name, props.tab.wsIcon.color, iconSize);
  return "";
});

// グループ表示中の worktree はベースと同じアイコンを出さない
const showWsIcon = computed(() => !!wsIconHtml.value && !(isWorktree.value && props.inGroup));

const iconHtml = computed(() => {
  terminalStore.tabWorkspaceVersion;
  if (props.tab.icon) return renderIconStr(props.tab.icon.name, props.tab.icon.color, iconSize);
  return "";
});

// デフォルトジョブは見分ける情報にならないので省く。ほかにアイコンが無いタブでは空にしないため残す。
const showJobIcon = computed(() => {
  terminalStore.tabWorkspaceVersion;
  if (!iconHtml.value || followsBaseAsWorktree.value) return false;
  return !(isDefaultJob(props.tab.jobName) && (showWsIcon.value || isWorktree.value));
});


function onClick(e: MouseEvent) {
  if (isDragging.value || consumeLongPressFired()) return;
  (e.currentTarget as HTMLElement)?.blur();
  if (isActive.value) {
    // 既にアクティブだと select が発火せず switchTab() を通らないため、ここでバッジをクリアする
    agentStateStore.clearSessionNotifyBadges(props.tab.sessionId);
    return;
  }
  // タッチ選択ではソフトキーボードが誤起動するためフォーカスしない
  emits("select", props.tab, { skipFocus: consumeLastInputWasTouch() });
}

async function onClose() {
  closePending = false;
  await confirmAndCloseTab(props.tab);
}

function onCloseUp() {
  if (!closePending) return;
  onClose();
}

function onClosePress() {
  closePending = true;
}

// 名前が開くと幅が広がり、端のタブは名前が隠れるため、タブ列の中で見える位置へ寄せる。
function onLabelExpanded(e: TransitionEvent) {
  if (!props.isNarrow || !isActive.value || e.propertyName !== "grid-template-columns") return;
  const tabEl = pillEl.value;
  const bar = tabEl?.closest<HTMLElement>(".tab-bar");
  if (!tabEl || !bar) return;
  const tabRect = tabEl.getBoundingClientRect();
  const barRect = bar.getBoundingClientRect();
  const overflow = Math.min(tabRect.left - barRect.left, 0) || Math.max(tabRect.right - barRect.right, 0);
  if (overflow) bar.scrollBy({ left: overflow, behavior: "smooth" });
}

</script>

<style scoped>
.tab-btn {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 6px;
  padding: 9px 16px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 14px;
  font-weight: 500;
  font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  cursor: pointer;
  white-space: nowrap;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  touch-action: pan-x;
}

.tab-btn img,
.tab-btn :deep(.mdi) {
  pointer-events: none;
  -webkit-user-drag: none;
}

.tab-btn.active {
  color: var(--text-primary);
  background: var(--accent-bg-12);
}

/* 通常ホバーは base.css の .hover-bg。アクティブタブはホバーでも強調色を維持 */
@media (hover: hover) and (pointer: fine) {
  .tab-btn.active:hover {
    background: var(--accent-bg-12);
  }
}

.tab-btn.tab-activity {
  animation: tab-activity-glow 3s ease-in-out 1;
}

/* 長押しで閉じる合図。TAB_LONG_PRESS_CLOSE_MS かけて押し込まれ、離すと素早く戻る */
.tab-btn {
  transition: transform 0.15s ease-out;
}

.tab-btn.long-pressing {
  transform: scale(0.88);
  transition: transform var(--tab-long-press-ms) ease-in;
}

.tab-btn.dragging {
  opacity: 0.5;
  cursor: grabbing;
  touch-action: none;
}

.tab-btn.drag-over-left {
  box-shadow: inset 2px 0 0 var(--accent);
}

.tab-btn.drag-over-right {
  box-shadow: inset -2px 0 0 var(--accent);
}

/* ダーティマークはアイコンの右下にバッジとして重ねる */
.tab-icon-badge-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  line-height: 1;
}

/* 狭い時は、ワークスペース詳細のタブと同じく、アクティブなタブだけ名前を開く */
.tab-narrow {
  justify-content: center;
  min-width: 52px;
}

/* 開閉で余白が飛ばないよう、非アクティブも同じ値にする（幅は min-width で保つ） */
.tab-btn.tab-narrow {
  padding: 9px 8px;
}

.tab-icon-slot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  flex-shrink: 0;
}

.tab-extra {
  display: inline-grid;
  grid-template-columns: 1fr;
  white-space: nowrap;
  line-height: 1;
}

.tab-extra-content {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}

.tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
}

/* max-width で開閉すると、名前の幅を超える分だけ開く側と閉じる側の速さがずれて、タブ列ががたつく */
.tab-btn.tab-narrow .tab-extra {
  grid-template-columns: 0fr;
  margin-left: -6px;
  opacity: 0;
  transition: grid-template-columns 0.25s ease, opacity 0.2s ease, margin-left 0.25s ease;
}

/* ×のボタン内の空きの分、右へ寄せて左右の見た目の余白をそろえる。
   上下は、タブバーが44pxより高くならないようにする（タブを隠すサイドバー表示中と高さがずれる） */
.tab-btn.tab-narrow .tab-close {
  margin: -4px -4px -4px 0;
}

.tab-btn.tab-narrow .tab-label {
  max-width: 150px;
}

.tab-btn.tab-narrow.active .tab-extra {
  grid-template-columns: 1fr;
  margin-left: 0;
  opacity: 1;
}

.tab-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
  padding: 0;
}


.tab-btn :deep(.favicon-icon) {
  width: 18px;
  height: 18px;
  pointer-events: none;
  -webkit-touch-callout: none;
}

.tab-btn.tab-narrow :deep(.favicon-icon) {
  width: 20px;
  height: 20px;
}

@keyframes tab-activity-glow {
  0%, 100% { background: transparent; }
  50% { background: color-mix(in srgb, var(--accent) 25%, transparent); }
}

/* tab-working / tab-phrase-notify / tab-blocked の点滅は base.css で定義する */

</style>

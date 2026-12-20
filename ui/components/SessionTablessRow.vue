<template>
  <li class="session-sidebar-li session-sidebar-li-tabless" :class="{ 'session-group': compact, 'session-compact': compact }">
    <span v-if="!compact" class="session-sidebar-row1" @click="emit('open')">
      <button type="button" class="session-sidebar-item">
        <SessionRowContent :item="item" dim />
      </button>
      <SessionInactiveWorktreeToggle v-if="inactiveCount > 0" :count="inactiveCount" :expanded="inactiveExpanded" @toggle="emit('toggleInactive')" />
    </span>
    <span class="session-sidebar-row2" @click="emit('open')">
      <SessionPillBar :item="item" :tab="tab" :peek="peek" :compact="compact" @open="emit('pillOpen', $event)">
        <template v-if="compact" #meta>
          <button type="button" class="session-sidebar-item" :aria-label="t('sessionRow.openWorkspace', { name: item.workspace })">
            <SessionRowMeta :item="item" />
          </button>
        </template>
        <template #actions>
          <button
            v-if="removable"
            type="button"
            class="pill-close-btn pill-tab-close-btn"
            :aria-label="t('workspaceRow.removeWorktree')"
            :data-tooltip="t('workspaceRow.removeWorktree')"
            @click.stop="emit('remove')"
          ><span class="mdi mdi-close"></span></button>
          <button
            v-else-if="dismissable"
            type="button"
            class="pill-close-btn pill-tab-close-btn"
            :aria-label="t('sessionRow.dismissWorkspace')"
            :data-tooltip="t('sessionRow.dismissWorkspace')"
            @click.stop="emit('dismiss')"
          ><span class="mdi mdi-minus"></span></button>
        </template>
      </SessionPillBar>
    </span>
  </li>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, onMounted, type PropType } from "vue";
import SessionPillBar from "./SessionPillBar.vue";
import SessionRowContent from "./SessionRowContent.vue";
import SessionInactiveWorktreeToggle from "./SessionInactiveWorktreeToggle.vue";
import SessionRowMeta from "./SessionRowMeta.vue";
import { usePeekPills } from "../composables/usePeekPills.ts";
import { PILL_PEEK_DURATION_MS } from "../utils/constants.ts";
import { buildPeekFields, type PillFields } from "../utils/pill-fields.ts";
import type { tablessSidebarItem } from "../utils/session-sidebar.ts";

const props = defineProps({
  item: { type: Object as PropType<ReturnType<typeof tablessSidebarItem>>, required: true },
  // ベースの下に出す worktree は、開いた後の行（名前の行を省いた1行）と高さを揃える。
  compact: { type: Boolean, default: false },
  // 開いていない worktree の行だけに削除ボタンを出す（ベースのワークスペースの行は削除対象ではない）。
  removable: { type: Boolean, default: false },
  // ベースのワークスペースの行を、次に動くまでサイドバーから隠すボタンを出す（ワークスペース自体は消えない）。
  dismissable: { type: Boolean, default: false },
  // この行が「変化があったから出た」行の、変化の時刻（ms）。出た直後だけ、その変化をピークで見せる（行が現れた時点では、比較の基準が新しい値になっていて、通常の検出では出ないため）。
  changedAt: { type: Number, default: undefined },
  // このワークスペースの、開いていない worktree の件数と開閉（0 ならボタンを出さない）。
  inactiveCount: { type: Number, default: 0 },
  inactiveExpanded: { type: Boolean, default: false },
});

const emit = defineEmits<{ open: []; pillOpen: [key: string]; remove: []; dismiss: []; toggleInactive: [] }>();

const tab = computed(() => ({ workspace: props.item.workspace, wsIcon: props.item.wsIcon, sessionId: null }));
const peekFields = computed(() => buildPeekFields(tab.value, props.item as unknown as PillFields));
const peek = usePeekPills({
  peekFields,
  paneWorkspace: computed(() => (props.item.wsResolved ? { last_commit_message: props.item.lastCommitMessage } : undefined)),
  sessionId: () => null,
  workspaceKey: () => props.item.workspace,
  prsByWorkspace: computed(() => ({})),
  runsByWorkspace: computed(() => ({})),
  devServerEntry: computed(() => props.item.devServerEntry),
  ahead: computed(() => props.item.ahead),
  behind: computed(() => props.item.behind),
});

onMounted(() => {
  if (props.changedAt === undefined || Date.now() - props.changedAt >= PILL_PEEK_DURATION_MS) return;
  peek.triggerPeek(props.item.dirty ? "changes" : "branch");
});
</script>

<style scoped>
/* 開いているセッションより沈んだ見た目にして非アクティブと分かるようにする。区切り線は沈ませないため中身にだけ掛ける。 */
.session-sidebar-li-tabless > * {
  opacity: 0.6;
}
</style>

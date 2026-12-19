<template>
  <li class="session-sidebar-li session-sidebar-li-tabless" :class="{ 'session-group': compact, 'session-compact': compact }">
    <span v-if="!compact" class="session-sidebar-row1" @click="emit('open')">
      <button type="button" class="session-sidebar-item">
        <SessionRowContent :item="item" dim />
      </button>
    </span>
    <span class="session-sidebar-row2" @click="emit('open')">
      <button v-if="compact" type="button" class="session-sidebar-item" :aria-label="t('sessionRow.openWorkspace', { name: item.workspace })">
        <SessionRowMeta :item="item" />
      </button>
      <SessionRowMeta v-else :item="item" />
      <span class="session-sidebar-pills-row">
        <InfoPillRow
          class="session-sidebar-pills"
          :tab="{ workspace: item.workspace, wsIcon: item.wsIcon }"
          :max-width="PILL_MAX_WIDTH_UNLIMITED_PX"
          v-bind="buildInfoPillRowProps(item as unknown as PillFields, item.isWorktree)"
          @open="emit('pillOpen', $event)"
        />
        <button
          v-if="removable"
          type="button"
          class="pill-close-btn pill-tab-close-btn"
          :aria-label="t('workspaceRow.removeWorktree')"
          :data-tooltip="t('workspaceRow.removeWorktree')"
          @click.stop="emit('remove')"
        ><span class="mdi mdi-close"></span></button>
      </span>
    </span>
  </li>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import type { PropType } from "vue";
import InfoPillRow from "./InfoPillRow.vue";
import SessionRowContent from "./SessionRowContent.vue";
import SessionRowMeta from "./SessionRowMeta.vue";
import { PILL_MAX_WIDTH_UNLIMITED_PX } from "../utils/constants.ts";
import { buildInfoPillRowProps, type PillFields } from "../utils/pill-fields.ts";
import type { tablessSidebarItem } from "../utils/session-sidebar.ts";

defineProps({
  item: { type: Object as PropType<ReturnType<typeof tablessSidebarItem>>, required: true },
  // ベースの下に出す worktree は、開いた後の行（名前の行を省いた1行）と高さを揃える。
  compact: { type: Boolean, default: false },
  // 開いていない worktree の行だけに削除ボタンを出す（承認待ち dispatch の行は削除対象ではない）。
  removable: { type: Boolean, default: false },
});

const emit = defineEmits<{ open: []; pillOpen: [key: string]; remove: [] }>();
</script>

<style scoped>
/* 開いているセッションより沈んだ見た目にして非アクティブと分かるようにする。区切り線は沈ませないため中身にだけ掛ける。 */
.session-sidebar-li-tabless > * {
  opacity: 0.6;
}
</style>

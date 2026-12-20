<template>
  <span class="session-sidebar-main">
    <span v-if="wsIconHtml" class="session-sidebar-icon session-sidebar-icon-badge-wrap">
      <span v-html="wsIconHtml"></span>
      <span v-if="item.dirty" class="dirty-badge" :aria-label="t('workspaceRow.uncommittedChanges')"></span>
    </span>
    <span v-if="jobIconHtml" class="session-sidebar-icon" v-html="jobIconHtml"></span>
    <span v-if="!wsIconHtml && !jobIconHtml && !(item.isWorktree && item.inGroup)" class="mdi mdi-console session-sidebar-icon session-sidebar-icon-default"></span>
    <span class="session-sidebar-label" :class="{ 'session-sidebar-label-dim': dim }">{{ item.label }}</span>
    <WorkspaceManagerBadge :token-name="item.managerTokenName" />
    <span v-if="item.phraseNotify" class="mdi mdi-bell-ring-outline session-sidebar-notify" :aria-label="t('sessionRow.phraseDetected')"></span>
  </span>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed } from "vue";
import { renderIconStr } from "../utils/render-icon.ts";
import { isDefaultJob } from "../composables/useDefaultJob.ts";
import WorkspaceManagerBadge from "./WorkspaceManagerBadge.vue";

// SessionListView.vue の通常表示・編集モード共通の行1行目（アイコン・ラベル・worktree・フレーズ通知）。
// ブランチ名/エージェント状態は行2（SessionRowMeta.vue）が担当する。

const props = defineProps({
  item: { type: Object, required: true },
  // タブがまだ無いpendingワークスペース行（SessionListView.vue）用。
  // アクティブなセッションではないことが伝わるよう名前を控えめな色にする。
  dim: { type: Boolean, default: false },
});

const wsIconHtml = computed(() => (props.item.wsIcon && !(props.item.isWorktree && props.item.inGroup) ? renderIconStr(props.item.wsIcon.name, props.item.wsIcon.color, 18) : ""));
// デフォルトジョブは見分ける情報にならないので省く。ほかにアイコンが無い行では空にしないため残す。
const jobIconHtml = computed(() => {
  if (!props.item.jobIcon) return "";
  if (isDefaultJob(props.item.tab?.jobName) && (wsIconHtml.value || props.item.isWorktree)) return "";
  return renderIconStr(props.item.jobIcon.name, props.item.jobIcon.color, 18);
});
</script>

<style scoped>
.session-sidebar-main {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.session-sidebar-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  flex-shrink: 0;
  line-height: 1;
}

.session-sidebar-icon-default {
  color: var(--text-muted);
  font-size: 16px;
}

.session-sidebar-icon-badge-wrap {
  position: relative;
}

.session-sidebar-label {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.session-sidebar-label-dim {
  color: var(--text-muted);
  font-weight: 400;
}

.session-sidebar-notify {
  color: var(--warning);
  font-size: 14px;
  flex-shrink: 0;
}
</style>

<template>
  <span class="dispatch-queue-head-row">
    <span v-if="outcome" class="dispatch-queue-recent-head">
      <span v-if="isDirectRunResult" class="mdi mdi-flash-outline dispatch-queue-direct" role="img" :aria-label="t('dispatch.directRun', { outcome: outcomeHint })" :data-tooltip="t('dispatch.directRunTooltip', { outcome: outcomeHint })"></span>
      <span v-else class="mdi" :class="outcomeIcon" role="img" :aria-label="outcomeHint" :data-tooltip="outcomeHint"></span>
      <span v-if="headLabel" class="dispatch-queue-ws">{{ headLabel }}</span>
    </span>
    <span v-else-if="request.branch" class="dispatch-queue-ws">{{ request.branch }}</span>
    <span v-if="timeLabel" class="dispatch-queue-time" :data-tooltip="timeTooltip">
      <span class="mdi mdi-clock-outline"></span>{{ timeLabel }}
    </span>
  </span>
  <span v-if="substitutedJobNotice" class="dispatch-queue-substituted">{{ substitutedJobNotice }}</span>
  <span v-if="request.text" class="dispatch-queue-text">{{ request.text }}</span>
</template>

<script setup lang="ts">
import { t, type MessageKey } from "../utils/i18n.ts";
import { computed } from "vue";
import { isDirectRun, substitutedJobMessage } from "../utils/dispatch-request.ts";
import { formatClockDateTime, formatMinutesAgo } from "../utils/format.ts";

// Dispatch Queue 一覧の1行分の本文。ワークスペースは親タブで絞られているため、ワークスペース名・ジョブ名は出さない。
// pending 行と履歴行で表示ルールを共有する。outcome がある時だけ先頭に結果アイコンを付ける。
// アイコンの右にはブランチ → worktree → ジョブ名の順で最初に取れたものを出す。

const props = defineProps({
  request: { type: Object, required: true },
  outcome: { type: String, default: "" },
  // direct スコープのトークンで実行された履歴項目の実行元（`direct:<トークン名>`）。direct の判定にだけ使い、表示はしない。
  auth: { type: String, default: "" },
  // ジョブの表示用label（terminal等の既定ジョブや未解決の時は空文字）。
  jobLabel: { type: String, default: "" },
});

const isDirectRunResult = computed(() => props.outcome !== "discarded" && isDirectRun({ auth: props.auth }));

// pending行は受付時刻、決定済み行は決定時刻を「何分前」で表示する。
// hoverしたときだけ絶対時刻（日付込み）をtooltipで確認できるようにする。
const relevantAt = computed(() => {
  const decidedAt = props.request.decided_at;
  if (props.outcome && decidedAt != null) return decidedAt;
  return props.request.received_at;
});

const substitutedJobNotice = computed(() => substitutedJobMessage(props.request));

const timeLabel = computed(() => formatMinutesAgo(relevantAt.value));

const OUTCOME_ICONS: Record<string, string> = {
  executed: "mdi-check-circle-outline",
  failed: "mdi-alert-circle-outline",
  discarded: "mdi-close-circle-outline",
};
const outcomeIcon = computed(() => OUTCOME_ICONS[props.outcome] || OUTCOME_ICONS.discarded);

const OUTCOME_LABEL_KEYS: Record<string, MessageKey> = {
  executed: "dispatch.outcomeExecuted",
  failed: "dispatch.outcomeFailed",
  discarded: "dispatch.outcomeDiscarded",
};
const outcomeLabel = computed(() => t(OUTCOME_LABEL_KEYS[props.outcome] || OUTCOME_LABEL_KEYS.discarded!));

const outcomeHint = computed(() => outcomeLabel.value.toLocaleLowerCase());

const headLabel = computed(() => props.request.branch || props.request.worktree || props.jobLabel || "");

const timeTooltip = computed(() => {
  const label = props.outcome ? t("dispatch.decidedAt") : t("dispatch.receivedAt");
  const absolute = formatClockDateTime(relevantAt.value);
  return absolute ? `${label}: ${absolute}` : label;
});
</script>

<style scoped>
.dispatch-queue-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.dispatch-queue-substituted {
  font-size: 12px;
  color: var(--warning);
}

.dispatch-queue-ws {
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.dispatch-queue-time {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  gap: 2px;
  font-size: 12px;
  color: var(--text-muted);
}

.dispatch-queue-time .mdi {
  font-size: 12px;
}

.dispatch-queue-direct {
  flex-shrink: 0;
  font-size: 15px;
}

.dispatch-queue-text {
  font-size: 12px;
  color: var(--text-secondary);
  white-space: pre-wrap;
  word-break: break-word;
}

.dispatch-queue-recent-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

/* 実行/破棄の色は親（DispatchWorkspacePane.vue）の行クラスに応じて変える。 */
.dispatch-queue-recent-executed .dispatch-queue-recent-head .mdi {
  color: var(--success);
}

.dispatch-queue-recent-discarded .dispatch-queue-recent-head .mdi {
  color: var(--error);
}

.dispatch-queue-recent-failed .dispatch-queue-recent-head .mdi {
  color: var(--error);
}

</style>

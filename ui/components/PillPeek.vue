<template>
  <div
    class="pill-chip pill-peek-wide"
    role="button"
    tabindex="0"
    @pointerdown.stop
    @click.stop="emits('peek-click')"
    @keydown.enter.stop.prevent="emits('peek-click')"
    @keydown.space.stop.prevent="emits('peek-click')"
  >
    <span
      v-if="peekingKey === 'workspace' && tab.wsIcon"
      class="pill-peek-icon-slot"
      v-html="renderIconStr(tab.wsIcon.name, tab.wsIcon.color, 16)"
    ></span>
    <span
      v-else-if="peekingKey === 'job' && tab.icon"
      class="pill-peek-icon-slot"
      v-html="renderIconStr(tab.icon.name, tab.icon.color, 16)"
    ></span>
    <span v-else class="mdi pill-peek-icon" :class="iconClass"></span>
    <span class="pill-peek-text pill-peek-marquee" :style="{ maxWidth: maxWidth + 'px' }">
      <span
        :ref="setMarqueeTextEl"
        class="pill-peek-marquee-text"
        :class="{ 'pill-peek-marquee-run': marqueeRun }"
        :style="marqueeRun ? { animationDuration: marqueeDurationMs + 'ms', '--pill-peek-marquee-offset': marqueeOffset + 'px' } : null"
      >
        <template v-if="peekingKey === 'changes'">
          <span v-for="item in statusCountItems" :key="item.label" class="diff-status-count" :class="item.className">{{ item.count }}{{ item.label }}</span>
          <span class="numstat-added">+{{ insertions }}</span>
          <span class="numstat-deleted">-{{ deletions }}</span>
        </template>
        <template v-else-if="peekingKey === 'branch'">
          <template v-if="remoteResult">
            <template v-if="remoteResult.kind === 'none'">{{ branchName }} </template><span v-if="remoteResult.detail">{{ remoteResult.detail }} </span><span v-if="remoteResult.icon" class="mdi pill-peek-branch-done" :class="remoteResult.icon" role="img" :aria-label="remoteResult.headline"></span><span v-else class="pill-peek-branch-done" :class="remoteDoneClass">{{ remoteResult.headline }}</span>
          </template>
          <template v-else>
          {{ branchName }}<span v-if="ahead > 0" class="pill-peek-branch-ahead"> ↑{{ ahead }}</span><span v-if="behind > 0" class="pill-peek-branch-behind"> ↓{{ behind }}</span><span v-if="pushCount > 0" class="pill-peek-branch-done pill-peek-branch-push-done"> {{ pushCount }} Pushed</span><span v-if="pullCount > 0" class="pill-peek-branch-done pill-peek-branch-pull-done"> {{ pullCount }} Pulled</span>
          </template>
        </template>
        <template v-else-if="peekingKey === 'actions'">
          <span>[{{ actionName }}]</span> <span class="pill-peek-actions-status" :class="runStatusClass(actionStatusText)">{{ actionStatusText }}</span>
        </template>
        <template v-else>{{ text }}</template>
      </span>
    </span>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, type ComponentPublicInstance, type PropType } from "vue";
import { renderIconStr } from "../utils/render-icon.ts";
import type { RemoteResult } from "../utils/git-remote.ts";
import { PILL_PEEK_DURATION_MS, PILL_MARQUEE_END_HOLD_MS } from "../utils/constants.ts";
import { buildStatusCountItems } from "../utils/git.ts";
import { runStatusClass } from "../composables/useGitHub.ts";

// ピルの値が変化した時に一時表示する1本の長いピル。テキストは親（TerminalPane）が組み立て、ここは表示とマーキー判定のみ。

const props = defineProps({
  peekingKey: { type: String, required: true },
  iconClass: { type: String, default: "" },
  text: { type: String, default: "" },
  // 内容が変化した時だけマーキーを再測定するための、キーごとの比較用シグネチャ。
  signature: { type: String as PropType<string | null>, default: null },
  tab: { type: Object, required: true },
  maxWidth: { type: Number, required: true },
  insertions: { type: Number, default: 0 },
  deletions: { type: Number, default: 0 },
  statusCounts: { type: Object as PropType<Record<string, number>>, default: () => ({}) },
  branchName: { type: String, default: "" },
  ahead: { type: Number, default: 0 },
  behind: { type: Number, default: 0 },
  pushCount: { type: Number, default: 0 },
  pullCount: { type: Number, default: 0 },
  // pull/pushの実行結果（コミット件名つき）。ある時はahead/behind表示の代わりに出す。
  remoteResult: { type: Object as PropType<RemoteResult | null>, default: null },
  actionName: { type: String, default: "" },
  actionStatusText: { type: String, default: "" },
  // このpeekの実際の表示時間（キューで分割された場合はPILL_PEEK_DURATION_MSより短い）。
  peekDurationMs: { type: Number, default: PILL_PEEK_DURATION_MS },
});

const statusCountItems = computed(() => buildStatusCountItems(props.statusCounts));

// 表示時間ぴったりだと流れ終わった瞬間に消え末尾を読めないため、PILL_MARQUEE_END_HOLD_MSぶん早く再生を終え静止させる。
const marqueeDurationMs = computed(() => Math.max(500, props.peekDurationMs - PILL_MARQUEE_END_HOLD_MS));

const emits = defineEmits(["peek-click"]);

const remoteDoneClass = computed(() => {
  const kind = props.remoteResult?.kind;
  return kind === "push" || kind === "pull" ? `pill-peek-branch-${kind}-done` : "";
});

// ラベルがピル幅に収まらない時だけ、先頭から末尾が見えるまで1回きりスクロールする（infiniteループなし）。
const marqueeRun = ref(false);
const marqueeTextEl = ref<HTMLElement | null>(null);
// はみ出し幅（scrollWidth - clientWidth）。アニメーション移動量をこの実測値に合わせ、末尾がちょうど見える位置で止める。
const marqueeOffset = ref(0);

function measureMarquee() {
  const el = marqueeTextEl.value;
  const container = el?.parentElement;
  const overflow = container ? el.scrollWidth - container.clientWidth : 0;
  marqueeRun.value = overflow > 0;
  marqueeOffset.value = Math.max(0, overflow);
}

// Transition(mode="out-in") は旧要素のleave完了後に新要素を挿入するため、nextTick()だけだと挿入前に測って失敗する。
// DOM挿入された瞬間（関数refのマウント時）にも測る。
function setMarqueeTextEl(el: Element | ComponentPublicInstance | null) {
  marqueeTextEl.value = el as HTMLElement | null;
  if (el) nextTick(measureMarquee);
}

watch(
  () => props.signature,
  async (sig) => {
    if (!sig) { marqueeRun.value = false; return; }
    marqueeRun.value = false;
    await nextTick();
    if (marqueeTextEl.value) measureMarquee();
  },
);
</script>

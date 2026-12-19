<template>
  <Teleport to="body">
    <TransitionGroup name="toast" tag="div" class="toast-container" @after-leave="restack">
      <div
        v-for="toast in toasts"
        :key="toast.id"
        :class="['toast', `toast-${toast.type}`, 'show']"
        :style="{
          top: toast.top + 'px',
          transform: `translateX(-50%) translateY(${toast.swipeDy || 0}px)`,
          opacity: toast.swipeDy ? Math.max(0, 1 - Math.abs(toast.swipeDy) / 80) : undefined,
          transition: toast.swipeDy ? 'none' : undefined,
        }"
        :role="toast.type === 'error' ? 'alert' : 'status'"
        :aria-live="toast.type === 'error' ? 'assertive' : 'polite'"
        @pointerdown="onPointerDown(toast, $event)"
        @pointermove="onPointerMove(toast, $event)"
        @pointerup="onPointerUp(toast, $event)"
        @pointercancel="onPointerCancel(toast)"
      >
        <div v-for="(line, i) in toast.lines" :key="i" class="toast-line">
          {{ line }}<span v-if="toast.key && i === toast.lines.length - 1" class="loading-dots" aria-hidden="true"></span>
        </div>
      </div>
    </TransitionGroup>
  </Teleport>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, nextTick } from "vue";
import { TOAST_DEFAULT_DURATION_MS, TOAST_SWIPE_DISMISS_PX, TOAST_TAP_MAX_DELTA_PX, TOAST_TOP_GAP_PX } from "../utils/constants.ts";
import { emit } from "../app-bridge.ts";
import { copyText } from "../utils/clipboard.ts";

// action はイベント名の文字列、または { event, ...payload } 形式のオブジェクト。
type ToastAction = string | ({ event: string } & Record<string, unknown>);

interface ToastItem {
  id: number;
  message: string;
  lines: string[];
  type: string;
  top: number;
  action: ToastAction | null;
  key: string | null;
  swipeDy: number;
  _ty?: number;
  _tx?: number;
}

let idCounter = 0;
const toasts = ref<ToastItem[]>([]);

// タブバーに重ねないようターミナル領域の上端を基準にする。ログイン画面にはこの領域が無いので画面上端になる。
function toastBaseTop() {
  const contentArea = document.querySelector(".content-area");
  return (contentArea ? contentArea.getBoundingClientRect().top : 0) + TOAST_TOP_GAP_PX;
}

function restack() {
  let offset = toastBaseTop();
  for (const toast of toasts.value) {
    toast.top = offset;
    offset += 48;
  }
}

function dismiss(toast: ToastItem, { runAction = true } = {}) {
  if (runAction && toast.action) {
    const action = toast.action;
    if (typeof action === "string") {
      emit(action);
    } else {
      const { event, ...payload } = action;
      emit(event, payload);
    }
  } else if (runAction && !toast.action) {
    copyText(toast.message);
  }
  toasts.value = toasts.value.filter((t) => t.id !== toast.id);
  nextTick(restack);
}

function onPointerDown(toast: ToastItem, e: PointerEvent) {
  toast._ty = e.clientY;
  toast._tx = e.clientX;
  (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId);
}

function onPointerMove(toast: ToastItem, e: PointerEvent) {
  if (toast._ty === undefined) return;
  const dy = e.clientY - toast._ty;
  const dx = e.clientX - toast._tx!;
  if (Math.abs(dy) > Math.abs(dx)) toast.swipeDy = dy;
}

function onPointerUp(toast: ToastItem, e: PointerEvent) {
  const dy = toast.swipeDy || 0;
  toast.swipeDy = 0;
  toast._ty = undefined;
  (e.currentTarget as Element | null)?.releasePointerCapture?.(e.pointerId);
  if (Math.abs(dy) > TOAST_SWIPE_DISMISS_PX) {
    dismiss(toast, { runAction: false });
  } else if (Math.abs(dy) < TOAST_TAP_MAX_DELTA_PX) {
    dismiss(toast);
  }
}

function onPointerCancel(toast: ToastItem) {
  toast.swipeDy = 0;
  toast._ty = undefined;
}

function dismissByKey(key: string) {
  toasts.value = toasts.value.filter((t) => t.key !== key);
  nextTick(restack);
}

// duration が 0 のトーストは自動で消えない（key を付けて dismissByKey で消す）。
function show(message: string | { message?: string } | null | undefined, type = "error", duration = TOAST_DEFAULT_DURATION_MS, action: ToastAction | null = null, key: string | null = null) {
  const text = typeof message === "string" ? message : String(message?.message || message || t("app.unknownError"));
  const id = ++idCounter;
  const toast: ToastItem = { id, message: text, lines: text.split("\n"), type, top: toastBaseTop(), action, key, swipeDy: 0 };
  toasts.value.push(toast);
  nextTick(restack);
  if (duration > 0) {
    setTimeout(() => {
      toasts.value = toasts.value.filter((t) => t.id !== id);
      nextTick(restack);
    }, duration);
  }
}

defineExpose({ show, dismissByKey });
</script>

<style scoped>
.toast-container {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  z-index: 10000;
  pointer-events: none;
}
.toast {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  padding: 10px 20px;
  font-size: 13px;
  text-align: center;
  z-index: 10000;
  border-radius: var(--radius);
  box-shadow: 0 4px 12px var(--shadow);
  max-width: calc(100% - 32px);
  min-width: 200px;
  width: auto;
  cursor: pointer;
  pointer-events: auto;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
  transition: top 0.3s, opacity 0.3s;
}
.toast-line {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* エラーは原因調査に文言そのものが要ることが多いため、省略せず折り返して
   全文を出す（成功/情報トーストは短い定型文が多いので従来どおり1行省略）。 */
.toast-error .toast-line {
  overflow: visible;
  text-overflow: unset;
  white-space: normal;
  word-break: break-word;
}
.toast-error {
  background: color-mix(in srgb, var(--error) 85%, transparent);
  color: var(--on-accent);
}
.toast-success {
  background: color-mix(in srgb, var(--accent) 85%, transparent);
  color: var(--bg-primary);
}
.toast-info {
  background: color-mix(in srgb, var(--bg-tertiary) 85%, transparent);
  color: var(--text-primary);
}
.toast-warning {
  background: color-mix(in srgb, var(--warning) 85%, transparent);
  color: var(--bg-primary);
}
.toast-enter-from {
  opacity: 0;
  transform: translateX(-50%) translateY(-100%);
}
.toast-enter-active {
  transition: opacity 0.3s, transform 0.3s;
}
.toast-leave-active {
  transition: opacity 0.3s, transform 0.3s;
}
.toast-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(-100%);
}

@media (max-width: 768px) {
  .toast {
    padding: 8px 12px;
    max-width: calc(100% - 16px);
    min-width: 0;
    font-size: 12px;
  }
}
</style>

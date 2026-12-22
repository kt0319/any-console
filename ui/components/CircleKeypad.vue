<template>
  <div
    v-if="state.visible"
    class="circle-keypad"
    :class="{ inline, 'shift-layer': state.shiftLayer }"
    :style="inline ? undefined : { left: `${state.originX}px`, top: `${state.originY}px` }"
  >
    <div class="circle-keypad-ring"></div>
    <component
      :is="inline ? 'button' : 'div'"
      v-for="k in visibleKeys"
      :key="k.id"
      class="circle-keypad-item"
      :class="{ active: state.activeId === k.id }"
      :style="itemStyle(k)"
      :type="inline ? 'button' : undefined"
      :aria-pressed="inline ? state.activeId === k.id : undefined"
      @click="inline && $emit('select', k.id)"
    >{{ k.label }}</component>
    <template v-for="b in specials" :key="b.id">
      <component
        :is="inline ? 'button' : 'div'"
        v-if="b.action"
        class="circle-keypad-item special"
        :class="{ active: state.activeId === b.id }"
        :style="specialStyle(b)"
        :type="inline ? 'button' : undefined"
        :aria-pressed="inline ? state.activeId === b.id : undefined"
        @click="inline && $emit('select', b.id)"
      >{{ b.label }}</component>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, type PropType } from "vue";
import { SPECIAL_BUTTON_SIZE } from "../utils/circle-keypad-geometry.ts";

interface KeyPadState { visible: boolean; originX: number; originY: number; activeId: string | null; shiftLayer?: boolean }
interface KeyPadKey { id: string; angle: number; label: string }
interface KeyPadSpecial { id: string; label: string; action: string | null | undefined; offsetX: number; offsetY: number }

const props = defineProps({
  state: { type: Object as PropType<KeyPadState>, required: true },
  keys: { type: Array as PropType<KeyPadKey[]>, required: true },
  specials: { type: Array as PropType<KeyPadSpecial[]>, required: true },
  // 設定画面のプレビュー用。起点を画面座標ではなく親要素の中心に置く。
  inline: { type: Boolean, default: false },
});
defineEmits<{ select: [id: string] }>();

// 未割り当て（ラベルが空）の方向は、操作中は出さない。設定画面のプレビューでは、選べるように出す。
const visibleKeys = computed(() => (props.inline ? props.keys : props.keys.filter((k) => k.label)));

const RING_RADIUS = 44;
const RADIUS = RING_RADIUS + 44;

function itemStyle(k: KeyPadKey) {
  const rad = k.angle * (Math.PI / 180);
  const x = Math.cos(rad) * RADIUS;
  const y = Math.sin(rad) * RADIUS;
  return { transform: `translate(calc(-50% + ${x}px), calc(-50% + ${y}px))` };
}

function specialStyle(b: KeyPadSpecial) {
  return {
    minWidth: `${SPECIAL_BUTTON_SIZE.width}px`,
    minHeight: `${SPECIAL_BUTTON_SIZE.height}px`,
    transform: `translate(calc(-50% + ${b.offsetX}px), calc(-50% + ${b.offsetY}px))`,
  };
}
</script>

<style scoped>
.circle-keypad {
  position: fixed;
  z-index: 200;
  width: 0;
  height: 0;
  pointer-events: none;
}

.circle-keypad.inline {
  position: absolute;
  left: 50%;
  top: 50%;
  z-index: auto;
}

.circle-keypad.inline .circle-keypad-item {
  pointer-events: auto;
  cursor: pointer;
  font-family: inherit;
}

.circle-keypad::before {
  content: "";
  position: absolute;
  left: 50%;
  top: 50%;
  width: 16px;
  height: 16px;
  margin: -8px 0 0 -8px;
  border-radius: 50%;
  background: color-mix(in srgb, var(--accent) 60%, transparent);
  border: 1px solid var(--accent);
}

/* Shift 層は、ふだんの配色（黒い背景に、選択中だけ青）を反転して、青い背景に、選択中だけ黒にする。 */
.circle-keypad.shift-layer .circle-keypad-ring {
  border-style: solid;
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 20%, transparent);
}

.circle-keypad.shift-layer .circle-keypad-item:not(.special) {
  background: var(--accent);
  color: var(--bg-primary);
  border-color: var(--accent);
}

.circle-keypad.shift-layer .circle-keypad-item.active:not(.special) {
  background: var(--bg-primary);
  color: var(--text-secondary);
  border-color: var(--border);
  box-shadow: 0 0 12px color-mix(in srgb, var(--text-primary) 60%, transparent);
}

.circle-keypad-ring {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 88px;
  height: 88px;
  margin: -44px 0 0 -44px;
  border-radius: 50%;
  border: 1px dashed color-mix(in srgb, var(--accent) 50%, transparent);
  background: color-mix(in srgb, var(--bg-primary) 25%, transparent);
}

.circle-keypad-item {
  position: absolute;
  left: 0;
  top: 0;
  min-width: 44px;
  min-height: 44px;
  padding: 4px 8px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--bg-primary) 92%, transparent);
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-size: 14px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: center;
  user-select: none;
  -webkit-user-select: none;
  transition: transform 0.05s ease, background 0.1s ease, border-color 0.1s ease;
}

.circle-keypad-item.active {
  background: var(--accent);
  color: var(--bg-primary);
  border-color: var(--accent);
  box-shadow: 0 0 12px color-mix(in srgb, var(--accent) 60%, transparent);
}

.circle-keypad-item.special {
  background: color-mix(in srgb, var(--bg-primary) 70%, transparent);
  border-color: var(--border);
  color: var(--text-muted);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.circle-keypad-item.special.active {
  background: var(--warning);
  color: var(--bg-primary);
  border-color: var(--warning);
  box-shadow: 0 0 12px color-mix(in srgb, var(--warning) 50%, transparent);
}
</style>

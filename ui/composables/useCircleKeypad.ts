import { computed, reactive } from "vue";
import { dispatchKeyToTab, dispatchTextToTab } from "../utils/terminal-dispatch.ts";
import { emit as bridgeEmit } from "../app-bridge.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useTerminalStore } from "../stores/terminal.ts";
import type { TerminalTab } from "../stores/terminal.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { useCircleKeypadConfigStore } from "../stores/circle-keypad-config.ts";
import { CIRCLE_KEYPAD_SCROLL_LINES, CIRCLE_KEYPAD_SHIFT_RELEASE_GRACE_MS, CIRCLE_KEYPAD_WHEEL_LINES, REPEAT_DELAY, REPEAT_INTERVAL } from "../utils/constants.ts";
import { acceleratedRepeatInterval } from "../utils/key-repeat.ts";
import { circleKeypadSpecialLabel } from "../utils/circle-keypad-presets.ts";
import {
  CIRCLE_KEYPAD_ANGLES,
  SPECIAL_POSITIONS,
  specialIdAt,
  sectorIndexFromDelta,
} from "../utils/circle-keypad-geometry.ts";

// スワイプで起動するサークルキーパッド。
// ターミナル上でタッチ起点から一定距離（CIRCLE_KEYPAD_TRIGGER_PX）動かしたら起点に円形メニューを表示し、
// 指を離した方向に応じてキーを送信する。中心付近で離した場合はキャンセル。
export const CIRCLE_KEYPAD_TRIGGER_PX = 36;

export function useCircleKeypad() {
  const workspaceStore = useWorkspaceStore();
  const terminalStore = useTerminalStore();
  const layoutStore = useLayoutStore();
  const config = useCircleKeypadConfigStore();

  // Shift 層は、2 本目の指を置くたびに、方向のキーを通常と入れ替える。
  const keys = computed(() => toPadKeys(state.shiftLayer ? config.shiftKeys : config.keys));

  const toPadKeys = (source: typeof config.keys) => source.map((k, i) => ({
    id: `key:${i}`,
    angle: CIRCLE_KEYPAD_ANGLES[i],
    label: k.label || k.key || "",
    repeat: !!k.repeat,
    keyDef: { key: k.key, ctrl: !!k.ctrl, shift: !!k.shift, alt: !!k.alt },
  }));

  const specials = computed(() => config.specials.map((s, i) => ({
    id: `special:${i}`,
    label: circleKeypadSpecialLabel(s),
    action: s.action,
    payload: s.payload || null,
    offsetX: SPECIAL_POSITIONS[i].offsetX,
    offsetY: SPECIAL_POSITIONS[i].offsetY,
  })));

  const state = reactive({
    visible: false,
    originX: 0,
    originY: 0,
    activeId: null as string | null,
    shiftLayer: false,
  });

  // repeat が ON の方向に指を止めたままにすると、一定時間後から、そのキーを繰り返し送る。
  let repeatTimer: ReturnType<typeof setTimeout> | null = null;
  let repeatTab: TerminalTab | null | undefined = null;
  let repeatFired = false;
  // Shift の指が離れた時刻と、その時点で Shift 層のキーをリピートしていたか。
  let shiftRelease: { at: number, repeated: boolean } | null = null;

  function stopRepeat() {
    if (repeatTimer !== null) clearTimeout(repeatTimer);
    repeatTimer = null;
    repeatFired = false;
  }

  function restartRepeat() {
    stopRepeat();
    const active = state.activeId?.startsWith("key:") ? keys.value[Number(state.activeId.slice("key:".length))] : undefined;
    if (!active?.repeat || !active.keyDef.key) return;
    const sendRepeat = (interval: number) => {
      dispatchKeyToTab(repeatTab, active.keyDef);
      repeatTimer = setTimeout(() => sendRepeat(acceleratedRepeatInterval(interval)), interval);
    };
    repeatTimer = setTimeout(() => {
      repeatFired = true;
      sendRepeat(REPEAT_INTERVAL);
    }, REPEAT_DELAY);
  }

  function open(x: number, y: number) {
    state.originX = x;
    state.originY = y;
    state.activeId = null;
    state.shiftLayer = false;
    state.visible = true;
    shiftRelease = null;
    stopRepeat();
  }

  function setShiftLayer(on: boolean) {
    if (!state.visible) return;
    const next = on && config.shiftKeys.some((k) => k.key);
    if (next === state.shiftLayer) return;
    shiftRelease = next ? null : { at: Date.now(), repeated: repeatFired };
    state.shiftLayer = next;
    restartRepeat();
  }

  function update(x: number, y: number, tab?: TerminalTab | null) {
    if (!state.visible) return;
    repeatTab = tab;
    const dx = x - state.originX;
    const dy = y - state.originY;
    const specialId = specialIdAt(dx, dy);
    let nextId: string | null;
    if (specialId) {
      const idx = Number(specialId.slice("special:".length));
      // action 未割り当て（None）のコーナーはヒット判定しても表示・アクティブ化しない
      nextId = specials.value[idx]?.action ? specialId : null;
    } else {
      const idx = sectorIndexFromDelta(dx, dy);
      nextId = idx == null ? null : `key:${idx}`;
    }
    if (nextId === state.activeId) return;
    state.activeId = nextId;
    restartRepeat();
  }

  function emitSpecial(s: { action: string, payload: object | null }, tab: TerminalTab | null | undefined) {
    if (s.action === "selection:open") {
      if (tab?.workspace) workspaceStore.selectedWorkspace = tab.workspace;
      bridgeEmit("git:openFileModal", { pane: "select" });
      return;
    }
    if (s.action === "app:reload") {
      window.location.reload();
      return;
    }
    if (s.action === "terminal:clear") {
      dispatchTextToTab(tab, "\x0c"); // Ctrl+L 相当
      return;
    }
    if (s.action === "terminal:paste") {
      navigator.clipboard?.readText?.().then((text) => {
        if (text) dispatchTextToTab(tab, text);
      }).catch(() => { /* permission denied */ });
      return;
    }
    if (s.action === "terminal:wheelUp" || s.action === "terminal:wheelDown") {
      const deltaY = s.action === "terminal:wheelUp" ? -CIRCLE_KEYPAD_WHEEL_LINES : CIRCLE_KEYPAD_WHEEL_LINES;
      tab?.term?.element?.dispatchEvent?.(new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        deltaMode: WheelEvent.DOM_DELTA_LINE,
        deltaY,
      }));
      return;
    }
    if (s.action === "terminal:scrollUp" || s.action === "terminal:scrollDown") {
      tab?.term?.scrollLines?.(s.action === "terminal:scrollUp" ? -CIRCLE_KEYPAD_SCROLL_LINES : CIRCLE_KEYPAD_SCROLL_LINES);
      return;
    }
    if (s.action === "tab:refresh") {
      bridgeEmit("tab:reconnect", { tab });
      return;
    }
    if (s.action === "tab:close") {
      bridgeEmit("tab:close", { tab });
      return;
    }
    if (s.action === "tab:hide") {
      if (tab?.id != null) terminalStore.detachTab(tab.id);
      return;
    }
    if (s.action === "tab:next" || s.action === "tab:prev") {
      const tabs = terminalStore.openTabs;
      if (tabs.length < 2) return;
      const refId = tab?.id ?? terminalStore.activeTabId;
      const cur = tabs.findIndex((t) => t.id === refId);
      if (cur < 0) return;
      const delta = s.action === "tab:next" ? 1 : -1;
      const next = tabs[(cur + delta + tabs.length) % tabs.length];
      if (next) bridgeEmit("tab:select", { tab: next });
      return;
    }
    if (s.action === "layout:splitToggle") {
      if (layoutStore.isSplitMode) {
        layoutStore.exitSplitMode?.();
      } else {
        const ids = terminalStore.openTabs.map((t) => t.id);
        if (ids.length >= 2) {
          layoutStore.splitPaneTabIds = ids;
          layoutStore.activePaneIndex = 0;
          layoutStore.isSplitMode = true;
        }
      }
      return;
    }
    if (s.action === "terminal:newForWorkspace") {
      bridgeEmit("terminal:launch", tab?.workspace ? { workspace: tab.workspace } : {});
      return;
    }
    // git:* 系（WorkspaceDetail を開く）はそのターミナルのワークスペースを選択した状態で開く。
    if (s.action?.startsWith("git:") && tab?.workspace) {
      workspaceStore.selectedWorkspace = tab.workspace;
    }
    if (!s.action) return;
    bridgeEmit(s.action, s.payload);
  }

  function commitAndClose(tab: TerminalTab | null | undefined) {
    const id = state.activeId;
    const justReleasedShift = shiftRelease && Date.now() - shiftRelease.at <= CIRCLE_KEYPAD_SHIFT_RELEASE_GRACE_MS ? shiftRelease : null;
    // 層を戻すと keys が通常の層に変わるので、確定するキーは先に取り出す。
    const layer = justReleasedShift ? toPadKeys(config.shiftKeys) : keys.value;
    const keyDef = id?.startsWith("key:") ? layer[Number(id.slice("key:".length))]?.keyDef : undefined;
    // リピートが始まっていたら、離したときの 1 回は送らない。
    const repeated = repeatFired || !!justReleasedShift?.repeated;
    stopRepeat();
    state.visible = false;
    state.activeId = null;
    state.shiftLayer = false;
    if (!id) return;
    if (id.startsWith("special:")) {
      const idx = Number(id.slice("special:".length));
      const s = specials.value[idx];
      if (s) emitSpecial(s, tab);
      return;
    }
    if (keyDef?.key && !repeated) dispatchKeyToTab(tab, keyDef);
  }

  function cancel() {
    stopRepeat();
    state.visible = false;
    state.activeId = null;
    state.shiftLayer = false;
  }

  const enabled = computed(() => config.enabled);

  return { state, open, update, setShiftLayer, commitAndClose, cancel, keys, specials, enabled };
}

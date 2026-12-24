import type { Ref } from "vue";
import type { TerminalTab } from "../stores/terminal.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { useTerminalLinkNav } from "./useTerminalLinkNav.ts";
import { createTouchTracker } from "../utils/gesture.ts";
import { findPathInBuffer, findUrlInBuffer } from "../utils/terminal-buffer-text.ts";
import { emit } from "../app-bridge.ts";
import { CIRCLE_KEYPAD_TRIGGER_PX } from "./useCircleKeypad.ts";
import { LONG_PRESS_URL_MS, TAP_MAX_DELTA_PX } from "../utils/constants.ts";

// useCircleKeypad() の戻り値のうち、このジェスチャ処理が利用する部分。
interface CircleKeypadLike {
  enabled: Ref<boolean>;
  state: { visible: boolean };
  open: (x: number, y: number) => void;
  update: (x: number, y: number, tab?: TerminalTab | null) => void;
  setShiftLayer: (on: boolean) => void;
  commitAndClose: (tab: TerminalTab | null | undefined) => void;
  cancel: () => void;
}

// ターミナル本体のタッチは
//   - 長押し・タップ（合成クリック）: URL / ファイルパスを開く
//   - スワイプ: サークルキー（Select & Copy も含む）
//   - 短いタップ: split mode のときだけ pane 選択
// を扱う。
export function useTerminalPaneGestures({ tab, pillEl, circleKeypad, isActive, paneIndex, onSelectPane }: {
  tab: Ref<TerminalTab | null | undefined>,
  pillEl: Ref<HTMLElement | null>,
  circleKeypad?: CircleKeypadLike | null,
  isActive?: Ref<boolean> | null,
  paneIndex?: Ref<number> | null,
  onSelectPane?: ((index: number | undefined) => void) | null,
}) {
  const layoutStore = useLayoutStore();
  const linkNav = useTerminalLinkNav();
  const paneTouch = createTouchTracker();

  // タップ位置にパス風文字列があれば URL と同じく即振動してダイアログを開く（実在確認は PathPreviewDialog）。
  function openPathAt(x: number, y: number) {
    const path = findPathInBuffer(tab.value?.term, x, y);
    const sessionId = tab.value?.sessionId;
    if (!path || !sessionId) return;
    if (navigator.vibrate) navigator.vibrate(40);
    linkNav.collect(tab.value?.term, { type: "path", value: path }, sessionId);
    emit("terminal:path", { path, sessionId });
  }

  function openUrl(url: string) {
    linkNav.collect(tab.value?.term, { type: "url", value: url }, tab.value?.sessionId || "");
    emit("terminal:url", { uri: url });
  }

  let startX = 0;
  let startY = 0;
  let touchMoved = false;
  // サークルキーパッドを動かす指。もう 1 本が触れている間は Shift 層にする。
  let primaryTouchId: number | null = null;
  // 開く前の 2 本目の指。こちらが先に動いたら、キーパッドを動かす指にする。
  let secondFinger: { id: number, x: number, y: number } | null = null;
  // 1 本目の指が先に離れた後は、残った指でキーパッドを開き直さない。
  let primaryGone = false;
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelLongPressTimer() {
    if (longPressTimer !== null) {
      clearTimeout(longPressTimer);
      longPressTimer = null;
    }
  }

  function isOnPill(target: EventTarget | null) {
    return pillEl.value && pillEl.value.contains(target as Node | null);
  }

  function primaryTouch(e: TouchEvent): Touch | undefined {
    if (primaryGone) return undefined;
    if (primaryTouchId === null) return e.touches?.[0];
    return Array.from(e.touches ?? []).find((touch) => touch.identifier === primaryTouchId);
  }

  function rememberSecondFinger(touch: Touch | undefined) {
    if (!touch || circleKeypad?.state.visible) return;
    secondFinger = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
  }

  function promoteSecondFingerIfSwiped(e: TouchEvent) {
    if (!secondFinger || circleKeypad?.state.visible) return;
    const { id, x, y } = secondFinger;
    const touch = Array.from(e.touches ?? []).find((t) => t.identifier === id);
    if (!touch || Math.hypot(touch.clientX - x, touch.clientY - y) <= CIRCLE_KEYPAD_TRIGGER_PX) return;
    primaryTouchId = id;
    startX = x;
    startY = y;
    secondFinger = null;
  }

  function onTouchStart(e: TouchEvent) {
    if (isOnPill(e.target)) return;
    // 2本が同時に触れた場合は指の追加ではないので、1本目の開始として扱う。
    const addedFinger = e.touches.length > 1 && e.changedTouches?.length !== e.touches.length;
    if (addedFinger) {
      cancelLongPressTimer();
      if (e.touches.length === 2) {
        rememberSecondFinger(e.changedTouches?.[0]);
        circleKeypad?.setShiftLayer(true);
      }
      return;
    }
    paneTouch.start(e);
    const t = e.touches?.[0];
    primaryTouchId = t?.identifier ?? null;
    primaryGone = false;
    secondFinger = null;
    startX = t?.clientX || 0;
    startY = t?.clientY || 0;
    touchMoved = false;
    cancelLongPressTimer();
    if (e.touches.length > 1) {
      rememberSecondFinger(e.touches[1]);
      return;
    }
    longPressTimer = setTimeout(() => {
      longPressTimer = null;
      if (touchMoved || circleKeypad?.state.visible) return;
      const url = findUrlInBuffer(tab.value?.term, startX, startY);
      if (!url) {
        openPathAt(startX, startY);
        return;
      }
      if (navigator.vibrate) navigator.vibrate(40);
      openUrl(url);
    }, LONG_PRESS_URL_MS);
  }

  function onTouchMove(e: TouchEvent) {
    if (isOnPill(e.target)) return;
    if (!primaryGone) promoteSecondFingerIfSwiped(e);
    const t = primaryTouch(e);
    if (!t) return;
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (!touchMoved && Math.hypot(dx, dy) > 20) {
      touchMoved = true;
      cancelLongPressTimer();
    }
    if (circleKeypad && circleKeypad.enabled) {
      if (!circleKeypad.state.visible && Math.hypot(dx, dy) > CIRCLE_KEYPAD_TRIGGER_PX) {
        // 分割中、非アクティブペインでサークルキーパッドを開いた場合は、
        // 操作対象がどのペインか分かるようそのペインをアクティブにする。
        if (layoutStore.isSplitMode && !isActive?.value) onSelectPane?.(paneIndex?.value);
        circleKeypad.open(startX, startY);
        if (e.touches.length > 1) circleKeypad.setShiftLayer(true);
        if (navigator.vibrate) navigator.vibrate(15);
      }
      if (circleKeypad.state.visible) circleKeypad.update(t.clientX, t.clientY, tab.value);
    }
  }

  function onTouchEnd(e: TouchEvent) {
    if (Array.from(e.changedTouches ?? []).some((touch) => touch.identifier === secondFinger?.id)) secondFinger = null;
    const primaryLifted = primaryTouchId === null || Array.from(e.changedTouches ?? []).some((touch) => touch.identifier === primaryTouchId);
    if (!primaryLifted && e.touches.length > 0) {
      if (e.touches.length === 1) circleKeypad?.setShiftLayer(false);
      return;
    }
    cancelLongPressTimer();
    primaryGone = e.touches.length > 0;
    if (circleKeypad?.state.visible) {
      circleKeypad.commitAndClose(tab.value);
      return;
    }
    if (!layoutStore.isSplitMode) return;
    if (isActive?.value) return;
    const t = e.changedTouches?.[0];
    if (!t) return;
    const dx = Math.abs(t.clientX - startX);
    const dy = Math.abs(t.clientY - startY);
    if (dx > TAP_MAX_DELTA_PX || dy > TAP_MAX_DELTA_PX) return;
    onSelectPane?.(paneIndex?.value);
  }

  function onTouchCancel() {
    cancelLongPressTimer();
    if (circleKeypad?.state.visible) circleKeypad.cancel();
  }

  // PC向け: 右クリック+ドラッグでサークルキーパッドを開く（タッチのスワイプ相当）。
  // コンテキストメニューは常に抑止する（isOnPill時はピル自身の右クリックのため素通し）。
  let mouseStartX = 0;
  let mouseStartY = 0;
  let onMouseMove: ((ev: MouseEvent) => void) | null = null;
  let onMouseUp: (() => void) | null = null;

  function onContextMenu(e: MouseEvent) {
    if (isOnPill(e.target)) return;
    e.preventDefault();
  }

  function onMouseDown(e: MouseEvent) {
    if (e.button === 0) {
      onUrlClickMouseDown(e);
      return;
    }
    if (e.button !== 2 || isOnPill(e.target)) return;
    mouseStartX = e.clientX;
    mouseStartY = e.clientY;

    onMouseMove = (ev) => {
      if (!circleKeypad || !circleKeypad.enabled) return;
      const dx = ev.clientX - mouseStartX;
      const dy = ev.clientY - mouseStartY;
      if (!circleKeypad.state.visible && Math.hypot(dx, dy) > CIRCLE_KEYPAD_TRIGGER_PX) {
        if (layoutStore.isSplitMode && !isActive?.value) onSelectPane?.(paneIndex?.value);
        circleKeypad.open(mouseStartX, mouseStartY);
      }
      if (circleKeypad.state.visible) circleKeypad.update(ev.clientX, ev.clientY, tab.value);
    };
    onMouseUp = () => {
      document.removeEventListener("mousemove", onMouseMove!);
      document.removeEventListener("mouseup", onMouseUp!);
      onMouseMove = null;
      onMouseUp = null;
      if (circleKeypad?.state.visible) circleKeypad.commitAndClose(tab.value);
    };
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
  }

  // クリック（モバイルの合成クリック含む）で URL・パスを開く。ドラッグ選択は TAP_MAX_DELTA_PX で除外される。
  let urlClickStartX = 0;
  let urlClickStartY = 0;
  let onUrlClickMouseUp: ((ev: MouseEvent) => void) | null = null;

  function onUrlClickMouseDown(e: MouseEvent) {
    if (isOnPill(e.target)) return;
    urlClickStartX = e.clientX;
    urlClickStartY = e.clientY;
    onUrlClickMouseUp = (ev) => {
      document.removeEventListener("mouseup", onUrlClickMouseUp!);
      onUrlClickMouseUp = null;
      const dx = ev.clientX - urlClickStartX;
      const dy = ev.clientY - urlClickStartY;
      if (Math.hypot(dx, dy) > TAP_MAX_DELTA_PX) return;
      const url = findUrlInBuffer(tab.value?.term, urlClickStartX, urlClickStartY);
      if (url) {
        openUrl(url);
        return;
      }
      openPathAt(urlClickStartX, urlClickStartY);
    };
    document.addEventListener("mouseup", onUrlClickMouseUp);
  }

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel, onContextMenu, onMouseDown };
}

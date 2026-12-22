import { isHardwareKeyboardEvent } from "./keyboard-event.ts";

// 直近の操作が touch だったかをアプリ全体で1つ保持する。TerminalPane.vue のフォーカスガードが、
// ダイアログ操作直後など対象要素が pointerdown を検知していない focus() でも判定できるようにするため。
// 物理キーボードで打った後は "keyboard" にして、タッチ端末でも xterm にフォーカスを持たせ、日本語入力ができるようにする。
let lastPointerType = "mouse";

if (typeof document !== "undefined") {
  document.addEventListener(
    "pointerdown",
    (e) => { lastPointerType = e.pointerType; },
    { capture: true },
  );
  document.addEventListener(
    "keydown",
    (e) => { if (isHardwareKeyboardEvent(e)) lastPointerType = "keyboard"; },
    { capture: true },
  );
}

export function getLastPointerType() {
  return lastPointerType;
}

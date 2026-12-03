import { resolveQwertyVerticalFlick, resolveFnNumberKey } from "../utils/qwerty-key.ts";
import { showFlickDirection } from "../utils/flick-direction.ts";
import { QWERTY_FLICK_THRESHOLD } from "../utils/constants.ts";

// KeyboardQwertyKey.vue の QwertyKeyDef 相当 + ctrl/shift（onQwertyTap でのマージ用）。
type QwertyKeyDef = {
  label?: string,
  key: string,
  flickUp?: string,
  flickDown?: string,
  ctrl?: boolean,
  shift?: boolean,
};

type ModifierState = { ctrl: boolean, shift: boolean };

type TouchTarget = HTMLElement & { _touchStartY?: number };

/** QWERTY キーのタッチ/タップ処理。縦フリック判定と修飾キーのマージを行いターミナルへ送る。 */
export function useQwertyKeyPress({
  modifierState,
  sendKeyToTerminal,
  openCamera,
}: {
  modifierState: ModifierState,
  sendKeyToTerminal: (keyDef: QwertyKeyDef) => void,
  openCamera: () => void,
}) {
  function onQwertyTouchStart(e: TouchEvent) {
    (e.currentTarget as TouchTarget).classList.add("pressed");
    (e.currentTarget as TouchTarget)._touchStartY = e.touches[0].clientY;
  }

  function onQwertyTouchMove(e: TouchEvent, keyDef: QwertyKeyDef) {
    const el = e.currentTarget as TouchTarget;
    const dy = e.touches[0].clientY - (el._touchStartY || 0);
    showFlickDirection(el, resolveQwertyVerticalFlick(dy, keyDef) ? (dy < 0 ? "up" : "down") : null);
  }

  function onQwertyTouchEnd(e: TouchEvent, keyDef: QwertyKeyDef) {
    (e.currentTarget as TouchTarget).classList.remove("pressed");
    showFlickDirection(e.currentTarget as TouchTarget, null);
    const dy = e.changedTouches[0].clientY - ((e.currentTarget as TouchTarget)._touchStartY || 0);
    const flick = resolveQwertyVerticalFlick(dy, keyDef);
    if (flick) {
      if (flick.key) sendKeyToTerminal({ key: flick.key, label: flick.key });
      return;
    }
    onQwertyTap(keyDef);
  }

  function onQwertyTap(keyDef: QwertyKeyDef) {
    if (keyDef.key === "_camera") { openCamera(); return; }
    const merged: QwertyKeyDef = { ...keyDef };
    if (modifierState.ctrl) merged.ctrl = true;
    if (modifierState.shift) merged.shift = true;
    sendKeyToTerminal(merged);
  }

  function onFnNumberTouchStart(e: TouchEvent) {
    (e.currentTarget as TouchTarget).classList.add("pressed");
    (e.currentTarget as TouchTarget)._touchStartY = e.touches[0].clientY;
  }

  function onFnNumberTouchMove(e: TouchEvent, keyDef: QwertyKeyDef) {
    const el = e.currentTarget as TouchTarget;
    const dy = e.touches[0].clientY - (el._touchStartY || 0);
    showFlickDirection(el, keyDef.flickUp && dy < -QWERTY_FLICK_THRESHOLD ? "up" : null);
  }

  function onFnNumberTouchEnd(e: TouchEvent, keyDef: QwertyKeyDef) {
    (e.currentTarget as TouchTarget).classList.remove("pressed");
    showFlickDirection(e.currentTarget as TouchTarget, null);
    const dy = e.changedTouches[0].clientY - ((e.currentTarget as TouchTarget)._touchStartY || 0);
    sendKeyToTerminal({ key: resolveFnNumberKey(dy, keyDef) });
  }

  return {
    onQwertyTouchStart,
    onQwertyTouchMove,
    onQwertyTouchEnd,
    onQwertyTap,
    onFnNumberTouchStart,
    onFnNumberTouchMove,
    onFnNumberTouchEnd,
  };
}

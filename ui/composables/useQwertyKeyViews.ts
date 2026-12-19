import type { ComputedRef } from "vue";
import { ref, watch } from "vue";
import { createFlickHandlers } from "../utils/flick-handlers.ts";

type ModifierState = { ctrl: boolean, shift: boolean, alt: boolean, capsLock: boolean };
type KeyDef = { key: string, ctrl?: boolean, shift?: boolean, alt?: boolean };

export function useQwertyKeyViews({
  modifierState,
  showSnippetView,
  dismissSnippetView,
  closeSnippetView,
  sendKeyToTerminal,
  onReload,
}: {
  modifierState: ModifierState,
  showSnippetView: ComputedRef<boolean>,
  dismissSnippetView: () => void,
  closeSnippetView: () => void,
  sendKeyToTerminal: (keyDef: KeyDef) => void,
  onReload: () => void,
}) {
  const showFnView = ref(false);

  watch(showSnippetView, (val) => { if (val) showFnView.value = false; });

  function toggleShift() {
    dismissSnippetView();
    modifierState.shift = !modifierState.shift;
    if (modifierState.shift) { showFnView.value = false; }
  }

  function toggleCapsLock() {
    dismissSnippetView();
    modifierState.capsLock = !modifierState.capsLock;
  }

  function toggleAlt() {
    dismissSnippetView();
    modifierState.alt = !modifierState.alt;
    if (modifierState.alt) showFnView.value = false;
  }

  function toggleCtrl() {
    dismissSnippetView();
    modifierState.ctrl = !modifierState.ctrl;
    if (modifierState.ctrl) showFnView.value = false;
  }

  function toggleFnView() {
    showFnView.value = !showFnView.value;
    if (showFnView.value) {
      modifierState.shift = false;
      modifierState.ctrl = false;
      closeSnippetView();
    }
  }

  function sendSpace() { sendKeyToTerminal({ key: " " }); }

  const shiftFlick = createFlickHandlers({
    up: toggleCapsLock,
    down: onReload,
    left: () => sendKeyToTerminal({ key: "u", ctrl: true }),
    right: () => sendKeyToTerminal({ key: "k", ctrl: true }),
    tap: toggleShift,
  });

  const ctrlFlick = createFlickHandlers({
    up: () => sendKeyToTerminal({ key: "c", ctrl: true }),
    down: () => sendKeyToTerminal({ key: "o", ctrl: true }),
    left: () => sendKeyToTerminal({ key: "l", ctrl: true }),
    right: () => sendKeyToTerminal({ key: "r", ctrl: true }),
    tap: toggleCtrl,
  });

  const escFlick = createFlickHandlers({
    up: toggleAlt,
    tap: () => sendKeyToTerminal({ key: "Escape" }),
  });

  const spaceFlick = createFlickHandlers({
    up: () => sendKeyToTerminal({ key: "PageUp" }),
    down: () => sendKeyToTerminal({ key: "PageDown" }),
    left: () => sendKeyToTerminal({ key: "Home" }),
    right: () => sendKeyToTerminal({ key: "End" }),
    tap: sendSpace,
  });

  return {
    showFnView,
    toggleShift,
    toggleCtrl,
    toggleFnView,
    sendSpace,
    shiftFlick,
    ctrlFlick,
    escFlick,
    spaceFlick,
  };
}

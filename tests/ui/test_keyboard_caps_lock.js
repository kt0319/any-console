// @vitest-environment happy-dom
// @ts-check
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { computed } from "vue";

const dispatchKeyToTab = vi.fn();
vi.mock("../../ui/utils/terminal-dispatch.ts", () => ({
  dispatchKeyToTab: (...args) => dispatchKeyToTab(...args),
  dispatchTextToTab: vi.fn(),
}));

import { useKeyboard } from "../../ui/composables/useKeyboard.ts";
import { useQwertyKeyViews } from "../../ui/composables/useQwertyKeyViews.ts";

describe("Caps Lock", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    dispatchKeyToTab.mockClear();
    const { modifierState } = useKeyboard();
    modifierState.capsLock = false;
    modifierState.shift = false;
    modifierState.ctrl = false;
    modifierState.alt = false;
  });

  it("有効の間は、英字が大文字で送られ、何度送っても解除されない", () => {
    const { modifierState, sendKeyToTerminal } = useKeyboard();
    modifierState.capsLock = true;
    sendKeyToTerminal({ key: "a" });
    sendKeyToTerminal({ key: "b" });
    expect(dispatchKeyToTab.mock.calls.map((c) => c[1])).toEqual([
      { key: "a", shift: true },
      { key: "b", shift: true },
    ]);
    expect(modifierState.capsLock).toBe(true);
  });

  it("英字以外（数字・Enter）と、Ctrl つきの英字には、効かない", () => {
    const { modifierState, sendKeyToTerminal } = useKeyboard();
    modifierState.capsLock = true;
    sendKeyToTerminal({ key: "1" });
    sendKeyToTerminal({ key: "Enter" });
    sendKeyToTerminal({ key: "c", ctrl: true });
    expect(dispatchKeyToTab.mock.calls.map((c) => c[1])).toEqual([
      { key: "1" },
      { key: "Enter" },
      { key: "c", ctrl: true },
    ]);
  });

  it("Shift キーを上にフリックすると、Caps Lock が切り替わる", () => {
    const { modifierState, sendKeyToTerminal } = useKeyboard();
    const sent = vi.fn(sendKeyToTerminal);
    const onReload = vi.fn();
    const views = useQwertyKeyViews({
      modifierState,
      showSnippetView: computed(() => false),
      dismissSnippetView: () => {},
      closeSnippetView: () => {},
      sendKeyToTerminal: sent,
      onReload,
    });
    expect(modifierState.capsLock).toBe(false);
    const touch = (y) => ({ touches: [{ clientX: 0, clientY: y }], changedTouches: [{ clientX: 0, clientY: y }], currentTarget: document.createElement("div"), target: document.createElement("div") });
    views.shiftFlick.onStart(touch(60));
    views.shiftFlick.onEnd(touch(0));
    expect(modifierState.capsLock).toBe(true);
    views.shiftFlick.onStart(touch(60));
    views.shiftFlick.onEnd(touch(0));
    expect(modifierState.capsLock).toBe(false);
    expect(sent).not.toHaveBeenCalled();
    views.shiftFlick.onStart(touch(0));
    views.shiftFlick.onEnd(touch(60));
    expect(onReload).toHaveBeenCalledTimes(1);
  });

  it("Esc キーを上にフリックすると Alt が入り、次のキーに付いて、1つ送ると解除される", () => {
    const { modifierState, sendKeyToTerminal } = useKeyboard();
    const views = useQwertyKeyViews({
      modifierState,
      showSnippetView: computed(() => false),
      dismissSnippetView: () => {},
      closeSnippetView: () => {},
      sendKeyToTerminal,
      onReload: () => {},
    });
    const touch = (y) => ({ touches: [{ clientX: 0, clientY: y }], changedTouches: [{ clientX: 0, clientY: y }], currentTarget: document.createElement("div"), target: document.createElement("div") });
    views.escFlick.onStart(touch(60));
    views.escFlick.onEnd(touch(0));
    expect(modifierState.alt).toBe(true);
    sendKeyToTerminal({ key: "b" });
    sendKeyToTerminal({ key: "f" });
    expect(dispatchKeyToTab.mock.calls.map((c) => c[1])).toEqual([{ key: "b", alt: true }, { key: "f" }]);
    expect(modifierState.alt).toBe(false);
  });
});

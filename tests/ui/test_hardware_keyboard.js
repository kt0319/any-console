// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { defineComponent, ref } from "vue";

const sendKeyToTerminal = vi.fn();
vi.mock("../../ui/composables/useKeyboard.ts", () => ({
  useKeyboard: () => ({ sendKeyToTerminal }),
}));

const { useHardwareKeyboard } = await import("../../ui/composables/useHardwareKeyboard.ts");
const { useLayoutStore } = await import("../../ui/stores/layout.ts");

const Host = defineComponent({
  setup() {
    useHardwareKeyboard({ inputEl: ref(null), composing: ref(false) });
    return () => null;
  },
});

function press(key, target = document.body) {
  const event = new KeyboardEvent("keydown", { key, code: "KeyA", bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

describe("useHardwareKeyboard とセッションサイドバー", () => {
  let wrapper;
  let layoutStore;

  beforeEach(() => {
    setActivePinia(createPinia());
    layoutStore = useLayoutStore();
    layoutStore.isSessionSidebarOpen = true;
    sendKeyToTerminal.mockClear();
    wrapper = mount(Host);
  });
  afterEach(() => {
    wrapper.unmount();
    document.body.innerHTML = "";
  });

  function focusableInSidebar() {
    document.body.innerHTML = '<nav class="session-sidebar"><button></button></nav>';
    return document.querySelector("button");
  }

  it("広い画面の常時表示ではターミナルへ流す", () => {
    layoutStore.isTabBarAtBottom = false;
    press("a");
    expect(sendKeyToTerminal).toHaveBeenCalledWith({ key: "a", ctrl: false, shift: false });
  });

  it("狭い画面で覆っている間は流さず、Esc も横取りしない", () => {
    layoutStore.isTabBarAtBottom = true;
    press("a");
    const escape = press("Escape");
    expect(sendKeyToTerminal).not.toHaveBeenCalled();
    expect(escape.defaultPrevented).toBe(false);
  });

  it("サイドバー内の操作キーはサイドバーに残し、文字は流す", () => {
    layoutStore.isTabBarAtBottom = false;
    const button = focusableInSidebar();
    for (const key of ["Enter", "Escape", "Tab", "ArrowDown", " "]) {
      expect(press(key, button).defaultPrevented).toBe(false);
    }
    expect(sendKeyToTerminal).not.toHaveBeenCalled();
    press("a", button);
    expect(sendKeyToTerminal).toHaveBeenCalledTimes(1);
  });
});

describe("useHardwareKeyboard とダイアログ・画面の重なり", () => {
  let wrapper;
  let layoutStore;

  beforeEach(() => {
    setActivePinia(createPinia());
    layoutStore = useLayoutStore();
    sendKeyToTerminal.mockClear();
    wrapper = mount(Host);
  });
  afterEach(() => {
    wrapper.unmount();
    document.body.innerHTML = "";
  });

  it("ダイアログ内のボタンにフォーカスがあるとき、文字も Enter も流さず、既定動作も止めない", () => {
    document.body.innerHTML = '<div role="dialog"><button id="ok">OK</button></div>';
    const button = document.getElementById("ok");
    for (const key of ["a", "Enter"]) {
      expect(press(key, button).defaultPrevented).toBe(false);
    }
    expect(sendKeyToTerminal).not.toHaveBeenCalled();
  });

  it("セッション一覧だけが開いている（常時表示のサイドバー）間は、キーを流す", () => {
    layoutStore.isAnyOverlayOpen = true;
    layoutStore.isContentOverlayOpen = false;
    press("a");
    expect(sendKeyToTerminal).toHaveBeenCalledWith({ key: "a", ctrl: false, shift: false });
  });

  it("入力バーにフォーカスが無いのに変換中フラグが残っていたら、解除してキーを流す", () => {
    const composing = ref(true);
    const Stale = defineComponent({
      setup() {
        useHardwareKeyboard({ inputEl: ref(null), composing });
        return () => null;
      },
    });
    const stale = mount(Stale);
    press("a");
    stale.unmount();
    expect(composing.value).toBe(false);
    expect(sendKeyToTerminal).toHaveBeenCalledWith({ key: "a", ctrl: false, shift: false });
  });

  it("設定などの画面が重なっている間は流さず、閉じたら流す", () => {
    layoutStore.isContentOverlayOpen = true;
    expect(press("a").defaultPrevented).toBe(false);
    expect(sendKeyToTerminal).not.toHaveBeenCalled();
    layoutStore.isContentOverlayOpen = false;
    press("a");
    expect(sendKeyToTerminal).toHaveBeenCalledWith({ key: "a", ctrl: false, shift: false });
  });
});

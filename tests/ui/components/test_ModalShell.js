// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import ModalShell from "../../../ui/components/ModalShell.vue";
import { useTerminalStore } from "../../../ui/stores/terminal.ts";
import { useLayoutStore } from "../../../ui/stores/layout.ts";

function stubTouchOnly(touchOnly) {
  vi.stubGlobal("matchMedia", (query) => ({ matches: touchOnly && query.includes("hover: none"), addEventListener() {}, removeEventListener() {} }));
}

describe("ModalShell: 閉じたあとのフォーカス", () => {
  let focus;
  let layoutStore;

  beforeEach(() => {
    setActivePinia(createPinia());
    focus = vi.fn();
    const terminalStore = useTerminalStore();
    terminalStore.openTabs = [{ id: 1, term: { focus } }];
    terminalStore.activeTabId = 1;
    layoutStore = useLayoutStore();
    stubTouchOnly(false);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  async function openThenClose() {
    const wrapper = mount(ModalShell, { attachTo: document.body, props: { isOpen: false, title: "t", closeLabel: "Close" } });
    await wrapper.setProps({ isOpen: true });
    await flushPromises();
    await wrapper.setProps({ isOpen: false });
    await flushPromises();
    wrapper.unmount();
  }

  it("閉じたら、アクティブなタブのターミナルにフォーカスを戻す", async () => {
    await openThenClose();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("タッチ専用の端末では戻さない（ソフトキーボードが出るため）", async () => {
    stubTouchOnly(true);
    await openThenClose();
    expect(focus).not.toHaveBeenCalled();
  });

  it("別の全面オーバーレイが開いている間は戻さない（そちらのフォーカスを奪わない）", async () => {
    layoutStore.isContentOverlayOpen = true;
    await openThenClose();
    expect(focus).not.toHaveBeenCalled();
  });
});

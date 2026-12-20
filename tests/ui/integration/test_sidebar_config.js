// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: SidebarConfig（サイドバーの設定） */
import { ref } from "vue";
import { describe, it, expect, vi, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import SidebarConfig from "../../../ui/components/SidebarConfig.vue";
import { useSidebarPrefs } from "../../../ui/composables/useSidebarPrefs.ts";
import { DEFAULT_SIDEBAR_PREFS } from "../../../ui/utils/sidebar-prefs.ts";

describe("SidebarConfig", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
    useSidebarPrefs().value = { ...DEFAULT_SIDEBAR_PREFS };
  });

  function mountIt() {
    setActivePinia(createPinia());
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve({
      ok: true,
      status: 200,
      json: async () => [{ name: "proj" }, { name: "other" }, { name: "proj:feat", worktree: true, worktree_base: "proj" }],
    })));
    return mount(SidebarConfig, { global: { provide: { modalTitle: ref("") } } });
  }

  const boxes = (wrapper) => wrapper.findAll('.sidebar-settings-workspaces input[type="checkbox"]');

  it("既定は「すべて」で、全部のワークスペース（worktree を除く）がチェックされ、この端末だけの保存だと伝える", async () => {
    const wrapper = mountIt();
    await flushPromises();
    expect(boxes(wrapper).map((b) => b.element.checked)).toEqual([true, true, true]);
    expect(wrapper.text()).toContain("All workspaces");
    expect(wrapper.text()).toContain("saved on this device only");
    expect(wrapper.find(".token-workspaces-dialog").exists()).toBe(false);
    wrapper.unmount();
  });

  it("1つ外すと選んだものだけになり、全部そろえると「すべて」に戻る", async () => {
    const wrapper = mountIt();
    await flushPromises();
    await boxes(wrapper)[2].setValue(false);
    expect(useSidebarPrefs().value.activeWorkspaceNames).toEqual(["proj"]);
    expect(boxes(wrapper).map((b) => b.element.checked)).toEqual([false, true, false]);
    await boxes(wrapper)[2].setValue(true);
    expect(useSidebarPrefs().value.activeWorkspaceNames).toBeNull();
    wrapper.unmount();
  });

  it("「すべて」を外すと全部が外れ（出さない）、入れると全部に戻る", async () => {
    const wrapper = mountIt();
    await flushPromises();
    await boxes(wrapper)[0].setValue(false);
    expect(useSidebarPrefs().value.activeWorkspaceNames).toEqual([]);
    expect(boxes(wrapper).map((b) => b.element.checked)).toEqual([false, false, false]);
    await boxes(wrapper)[0].setValue(true);
    expect(useSidebarPrefs().value.activeWorkspaceNames).toBeNull();
    wrapper.unmount();
  });
});

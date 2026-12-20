// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import SessionTablessRow from "../../../ui/components/SessionTablessRow.vue";
import { tablessSidebarItem } from "../../../ui/utils/session-sidebar.ts";

function mountRow(props = {}) {
  setActivePinia(createPinia());
  const workspaces = [{ name: "app", branch: "main", is_git_repo: true, clean: true }];
  return mount(SessionTablessRow, { props: { item: tablessSidebarItem("app", workspaces, {}), ...props }, attachTo: document.body });
}

describe("SessionTablessRow: マイナスボタン", () => {
  it("dismissable の行は、ピルの行の右端にマイナスボタンを出し、押すと dismiss を通知して、行は開かない", async () => {
    const wrapper = mountRow({ dismissable: true });
    const button = wrapper.find(".pill-tab-close-btn");
    expect(button.exists()).toBe(true);
    expect(button.find(".mdi-minus").exists()).toBe(true);
    await button.trigger("click");
    expect(wrapper.emitted("dismiss")).toHaveLength(1);
    expect(wrapper.emitted("open")).toBeUndefined();
    wrapper.unmount();
  });

  it("既定では、ボタンを出さない", () => {
    const wrapper = mountRow();
    expect(wrapper.find(".pill-tab-close-btn").exists()).toBe(false);
    wrapper.unmount();
  });

  it("開いていない worktree の行（removable）は、×の削除ボタンのままで、マイナスは出さない", () => {
    const wrapper = mountRow({ compact: true, removable: true, dismissable: true });
    expect(wrapper.find(".mdi-close").exists()).toBe(true);
    expect(wrapper.find(".mdi-minus").exists()).toBe(false);
    wrapper.unmount();
  });
});

// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import SessionRowMeta from "../../../ui/components/SessionRowMeta.vue";

const baseItem = { branch: "main", isWorktree: false, agent: null, phraseNotify: false };

describe("SessionRowMeta の numstat", () => {
  it("未コミットの変更がある行には、追加と削除の行数を出す", () => {
    const wrapper = mount(SessionRowMeta, { props: { item: { ...baseItem, dirty: true, insertions: 40, deletions: 3 } } });
    expect(wrapper.find(".numstat-added").text()).toBe("+40");
    expect(wrapper.find(".numstat-deleted").text()).toBe("-3");
    expect(wrapper.find(".session-sidebar-numstat").attributes("aria-label")).toBe("40 lines added, 3 lines deleted");
  });

  it("変更が無い行には、出さない", () => {
    const wrapper = mount(SessionRowMeta, { props: { item: { ...baseItem, dirty: false, insertions: 0, deletions: 0 } } });
    expect(wrapper.find(".session-sidebar-numstat").exists()).toBe(false);
  });

  it("行数が未取得でも、0 として出し、壊れない", () => {
    const wrapper = mount(SessionRowMeta, { props: { item: { ...baseItem, dirty: true } } });
    expect(wrapper.find(".numstat-added").text()).toBe("+0");
    expect(wrapper.find(".numstat-deleted").text()).toBe("-0");
  });
});

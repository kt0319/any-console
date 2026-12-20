// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import SessionRowContent from "../../../ui/components/SessionRowContent.vue";

const baseItem = { label: "boss", wsIcon: null, jobIcon: null, isWorktree: false, inGroup: false, dirty: false, phraseNotify: false };

describe("SessionRowContent の Manager バッジ", () => {
  it("manager のトークンを持つワークスペースの行には、バッジを出す", () => {
    const wrapper = mount(SessionRowContent, { props: { item: { ...baseItem, managerTokenName: "boss-token" } } });
    expect(wrapper.find(".workspace-manager-badge").exists()).toBe(true);
    expect(wrapper.find(".workspace-manager-badge").attributes("data-tooltip")).toBe("Holds manager token: boss-token");
  });

  it("持たないワークスペースの行には、出さない", () => {
    const wrapper = mount(SessionRowContent, { props: { item: { ...baseItem, managerTokenName: null } } });
    expect(wrapper.find(".workspace-manager-badge").exists()).toBe(false);
  });
});

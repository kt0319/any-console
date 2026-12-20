// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import WorkspaceManagerBadge from "../../../ui/components/WorkspaceManagerBadge.vue";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";

describe("WorkspaceManagerBadge", () => {
  afterEach(() => {
    setLocalePreference("en");
  });

  it("司令塔のトークンを持つワークスペースには、トークン名つきの鍵を出す", () => {
    const wrapper = mount(WorkspaceManagerBadge, { props: { tokenName: "boss" } });
    expect(wrapper.text()).toBe("Manager");
    expect(wrapper.find(".workspace-manager-badge").attributes("aria-label")).toBe("Holds manager token: boss");
  });

  it("トークンを持たないワークスペースには、鍵を出さない", () => {
    expect(mount(WorkspaceManagerBadge, { props: {} }).find(".workspace-manager-badge").exists()).toBe(false);
    expect(mount(WorkspaceManagerBadge, { props: { tokenName: null } }).find(".workspace-manager-badge").exists()).toBe(false);
  });

  it("日本語では、ツールチップが日本語になる", () => {
    setLocalePreference("ja");
    const wrapper = mount(WorkspaceManagerBadge, { props: { tokenName: "boss" } });
    expect(wrapper.text()).toBe("管理");
    expect(wrapper.find(".workspace-manager-badge").attributes("data-tooltip")).toBe("司令塔のトークンを持っています: boss");
  });
});

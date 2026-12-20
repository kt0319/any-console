// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import WorkspaceManagedKey from "../../../ui/components/WorkspaceManagedKey.vue";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";

describe("WorkspaceManagedKey", () => {
  afterEach(() => {
    setLocalePreference("en");
  });

  it("司令塔のトークンを持つワークスペースには、トークン名つきの鍵を出す", () => {
    const wrapper = mount(WorkspaceManagedKey, { props: { tokenName: "boss" } });
    expect(wrapper.text()).toBe("Manager");
    expect(wrapper.find(".workspace-manager-badge").attributes("aria-label")).toBe("Holds orchestrator token: boss");
  });

  it("トークンを持たないワークスペースには、鍵を出さない", () => {
    expect(mount(WorkspaceManagedKey, { props: {} }).find(".workspace-manager-badge").exists()).toBe(false);
    expect(mount(WorkspaceManagedKey, { props: { tokenName: null } }).find(".workspace-manager-badge").exists()).toBe(false);
  });

  it("日本語では、ツールチップが日本語になる", () => {
    setLocalePreference("ja");
    const wrapper = mount(WorkspaceManagedKey, { props: { tokenName: "boss" } });
    expect(wrapper.text()).toBe("管理");
    expect(wrapper.find(".workspace-manager-badge").attributes("data-tooltip")).toBe("司令塔のトークンを持っています: boss");
  });
});

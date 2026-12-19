// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import WorkspaceManagedKey from "../../../ui/components/WorkspaceManagedKey.vue";
import { useOrchestratorWorkspaces } from "../../../ui/composables/useOrchestratorWorkspaces.ts";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";

describe("WorkspaceManagedKey", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useOrchestratorWorkspaces().setTokens([
      { scope: "orchestrator", name: "boss", allowed_workspaces: ["app"] },
      { scope: "orchestrator", name: "boss2", allowed_workspaces: ["app", "api"] },
      { scope: "direct", name: "cron", allowed_workspaces: ["web"] },
    ]);
  });
  afterEach(() => {
    setLocalePreference("en");
    useOrchestratorWorkspaces().setTokens([]);
    vi.unstubAllGlobals();
  });

  it("管理しているトークンがあるワークスペースには、トークン名つきの鍵を出す", () => {
    const wrapper = mount(WorkspaceManagedKey, { props: { workspace: "app" } });
    expect(wrapper.find(".mdi-key-variant").attributes("aria-label")).toBe("Managed by token: boss, boss2");
  });

  it("管理されていないワークスペース（direct トークンだけを含む）には、鍵を出さない", () => {
    expect(mount(WorkspaceManagedKey, { props: { workspace: "web" } }).find(".mdi-key-variant").exists()).toBe(false);
    expect(mount(WorkspaceManagedKey, { props: { workspace: "none" } }).find(".mdi-key-variant").exists()).toBe(false);
  });

  it("日本語では、ツールチップが日本語になる", () => {
    setLocalePreference("ja");
    const wrapper = mount(WorkspaceManagedKey, { props: { workspace: "api" } });
    expect(wrapper.find(".mdi-key-variant").attributes("data-tooltip")).toBe("トークンが管理: boss2");
  });
});

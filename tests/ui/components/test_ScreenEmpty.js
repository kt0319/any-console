// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import ScreenEmpty from "../../../ui/components/ScreenEmpty.vue";
import { useSettingsNav } from "../../../ui/composables/useSettingsNav.ts";
import { useLayoutStore } from "../../../ui/stores/layout.ts";
import { expectNoA11yViolations } from "./axe-helper.js";

const apiGetMock = vi.fn();

vi.mock("../../../ui/composables/useApi.ts", () => ({
  useApi: () => ({ apiGet: (...args) => apiGetMock(...args) }),
}));

// マイクロタスクの深さ(getWithRetry→apiGet→auth_requiredチェック→devices取得、と
// 直列awaitが連鎖する)を数えず確実に流すため、マクロタスク境界(setTimeout)まで待つ。
async function flushPromises() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function mockApi({ authRequired, devices }) {
  apiGetMock.mockImplementation(async (url) => {
    if (url === "/settings/auth") return { ok: true, data: { auth_required: authRequired } };
    if (url === "/devices") return { ok: true, data: devices };
    if (url === "/system/info") return { ok: true, data: { gh_authenticated: true } };
    return { ok: false, data: null };
  });
}

describe("ScreenEmpty: phone pairing shortcut", () => {
  let wrapper;

  beforeEach(() => {
    setActivePinia(createPinia());
    apiGetMock.mockReset();
  });

  afterEach(() => {
    wrapper?.unmount();
    document.body.innerHTML = "";
  });

  it("shows the shortcut on a PC-sized viewport with auth on and no mobile device yet", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = false;
    mockApi({ authRequired: true, devices: [] });

    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).toContain("Connect your phone");
  });

  it("shows the shortcut on a mobile-sized viewport too", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = true;
    mockApi({ authRequired: true, devices: [] });

    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).toContain("Connect your phone");
  });

  it("collapses the Setup section once all eligible items are done, and keeps the checkmark once expanded", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = false;
    mockApi({
      authRequired: true,
      devices: [{ id: "dev_1", name: "Safari on iOS", user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1" }],
    });

    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).not.toContain("Connect your phone");
    await wrapper.find(".screen-empty-section-toggle").trigger("click");

    expect(wrapper.text()).toContain("Connect your phone");
    expect(wrapper.find(".screen-empty-menu-item-done").exists()).toBe(true);
  });

  it("lists each setup screen with its own state, opens only that one, and refreshes when settings close", async () => {
    const agent = { command: "claude", label: "Claude Code", detected: true, registered: false, default: false };
    const status = {
      workspaces: { registered: 1 }, agents: [agent],
      claude_hooks: { installed: false }, tailscale: { installed: true, serve_url: null },
    };
    const devices = [];
    apiGetMock.mockImplementation(async (url) => {
      if (url === "/setup/status") return { ok: true, data: structuredClone(status) };
      if (url === "/settings/auth") return { ok: true, data: { auth_required: true } };
      if (url === "/devices") return { ok: true, data: [...devices] };
      if (url === "/system/info") return { ok: true, data: { gh_authenticated: false } };
      return { ok: false, data: null };
    });
    const settings = useSettingsNav();
    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();
    const rows = () => wrapper.find(".screen-empty-section").findAll(".screen-empty-menu-item")
      .map((b) => [b.text(), b.classes().includes("screen-empty-menu-item-done")]);
    expect(rows()).toEqual([
      ["Choose workspaces", true],
      ["Choose an agent", false],
      ["Claude Code hooks", false],
      ["Publish with Tailscale", false],
      ["Connect your phone", false],
      ["Log in to GitHub CLI", false],
    ]);

    await wrapper.findAll(".screen-empty-menu-item").find((b) => b.text() === "Choose an agent").trigger("click");
    expect(settings.currentView.value).toBe("SetupWizard");
    expect(settings.currentState.value).toEqual({ onlyStep: "agents" });
    agent.registered = true;
    devices.push({ id: "dev_1", user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)" });
    settings.closeNav();
    await flushPromises();
    expect(rows()).toContainEqual(["Choose an agent", true]);
    expect(rows()).toContainEqual(["Connect your phone", true]);
  });

  it("shows the GitHub CLI login item as not-done when gh is unauthenticated", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = false;
    apiGetMock.mockImplementation(async (url) => {
      if (url === "/settings/auth") return { ok: true, data: { auth_required: false } };
      if (url === "/system/info") return { ok: true, data: { gh_authenticated: false } };
      return { ok: false, data: null };
    });

    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).toContain("Log in to GitHub CLI");
    const item = wrapper.findAll("button").find((b) => b.text().includes("Log in to GitHub CLI"));
    expect(item.find(".screen-empty-menu-item-done").exists()).toBe(false);
  });

  it("does not list Preview Server HTTPS in the Setup items (it is configured in Settings > Preview Server)", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = false;
    apiGetMock.mockImplementation(async (url) => {
      if (url === "/settings/auth") return { ok: true, data: { auth_required: false } };
      if (url === "/system/info") return { ok: true, data: { gh_authenticated: false, preview_https: false, preview_enabled: true, preview_https_enabled: true } };
      return { ok: false, data: null };
    });
    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.text()).toContain("Log in to GitHub CLI");
    expect(wrapper.text()).not.toContain("Preview Server");
  });

  it("shows the Full Disk Access item only when the server reports it", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = false;
    mockApi({ authRequired: false, devices: [] });
    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.text()).not.toContain("Full Disk Access");
    wrapper.unmount();

    apiGetMock.mockImplementation(async (url) => {
      if (url === "/settings/auth") return { ok: true, data: { auth_required: false } };
      if (url === "/system/info") return { ok: true, data: { gh_authenticated: true, full_disk_access: false, server_binary: "/opt/any-console-server" } };
      return { ok: false, data: null };
    });
    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();
    const item = wrapper.findAll("button").find((b) => b.text().includes("Full Disk Access"));
    expect(item).toBeTruthy();
    expect(item.find(".screen-empty-menu-check").exists()).toBe(false);
  });

  it("hides the shortcut when authentication is disabled", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = false;
    mockApi({ authRequired: false, devices: [] });

    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();

    expect(wrapper.text()).not.toContain("Connect your phone");
  });

  it("opens only the phone screen when clicked", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = false;
    mockApi({ authRequired: true, devices: [] });

    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();

    const { on } = await import("../../../ui/app-bridge.ts");
    const handler = vi.fn();
    const off = on("settings:open", handler);
    await wrapper.findAll("button").find((b) => b.text().includes("Connect your phone"))?.trigger("click");

    expect(handler).toHaveBeenCalledWith({ view: "SetupWizard", state: { onlyStep: "phone" } });
    off();
  });

  it("has no a11y violations with the phone pairing shortcut visible", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isTabBarAtBottom = false;
    mockApi({ authRequired: true, devices: [] });

    wrapper = mount(ScreenEmpty, { attachTo: document.body });
    await flushPromises();

    await expectNoA11yViolations(wrapper.element);
  });
});

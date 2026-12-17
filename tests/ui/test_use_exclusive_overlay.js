// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useLayoutStore } from "../../ui/stores/layout.ts";
import { useLayoutPrefs } from "../../ui/composables/useLayoutPrefs.ts";

async function freshModule() {
  vi.resetModules();
  return import("../../ui/composables/useExclusiveOverlay.ts");
}

function registerAll(registerOverlay, closed) {
  registerOverlay("sessionList", () => closed.push("sessionList"));
  registerOverlay("sessionOpen", () => closed.push("sessionOpen"));
  registerOverlay("settings", () => closed.push("settings"));
  registerOverlay("workspaceDetail", () => closed.push("workspaceDetail"));
}

beforeEach(() => {
  setActivePinia(createPinia());
});

describe("useExclusiveOverlay", () => {
  it("モバイルでは4つ全てが互いに排他", async () => {
    useLayoutStore().isNarrowViewport = true;
    const { useExclusiveOverlay } = await freshModule();
    const { registerOverlay, closeOthersOn } = useExclusiveOverlay();
    const closed = [];
    registerAll(registerOverlay, closed);

    closeOthersOn("sessionOpen");

    expect(closed.sort()).toEqual(["sessionList", "settings", "workspaceDetail"]);
  });

  it("PCではsessionOpenを開いてもsessionListは対象外で閉じない", async () => {
    useLayoutStore().isNarrowViewport = false;
    const { useExclusiveOverlay } = await freshModule();
    const { registerOverlay, closeOthersOn } = useExclusiveOverlay();
    const closed = [];
    registerAll(registerOverlay, closed);

    closeOthersOn("sessionOpen");

    expect(closed.sort()).toEqual(["settings", "workspaceDetail"]);
  });

  it("広い画面はタブバーが下でもsessionListを閉じない", async () => {
    const layoutStore = useLayoutStore();
    layoutStore.isNarrowViewport = false;
    useLayoutPrefs().value.wideTabPosition = "bottom";
    expect(layoutStore.isTabBarAtBottom).toBe(true);
    const { useExclusiveOverlay } = await freshModule();
    const { registerOverlay, closeOthersOn } = useExclusiveOverlay();
    const closed = [];
    registerAll(registerOverlay, closed);

    closeOthersOn("settings");

    expect(closed.sort()).toEqual(["sessionOpen", "workspaceDetail"]);
    useLayoutPrefs().value.wideTabPosition = "top";
  });

  it("PCでsessionListを開いても他の3つは閉じない", async () => {
    useLayoutStore().isNarrowViewport = false;
    const { useExclusiveOverlay } = await freshModule();
    const { registerOverlay, closeOthersOn } = useExclusiveOverlay();
    const closed = [];
    registerAll(registerOverlay, closed);

    closeOthersOn("sessionList");

    expect(closed).toEqual([]);
  });

  it("PCでもsessionOpen/settings/workspaceDetailの3つは互いに排他", async () => {
    useLayoutStore().isNarrowViewport = false;
    const { useExclusiveOverlay } = await freshModule();
    const { registerOverlay, closeOthersOn } = useExclusiveOverlay();
    const closed = [];
    registerOverlay("settings", () => closed.push("settings"));
    registerOverlay("workspaceDetail", () => closed.push("workspaceDetail"));

    closeOthersOn("settings");

    expect(closed).toEqual(["workspaceDetail"]);
  });

  it("未登録キーへのcloseOthersOnは何も起きない", async () => {
    useLayoutStore().isNarrowViewport = true;
    const { useExclusiveOverlay } = await freshModule();
    const { closeOthersOn } = useExclusiveOverlay();
    expect(() => closeOthersOn("sessionList")).not.toThrow();
  });
});

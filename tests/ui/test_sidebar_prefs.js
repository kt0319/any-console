import { describe, it, expect } from "vitest";
import { activeWorkspaceTargets, DEFAULT_SIDEBAR_PREFS, normalizeSidebarPrefs, toggleActiveWorkspace } from "../../ui/utils/sidebar-prefs.ts";

describe("normalizeSidebarPrefs", () => {
  it("未保存・壊れた値は、既定値（すべて = null）にする", () => {
    expect(DEFAULT_SIDEBAR_PREFS.activeWorkspaceNames).toBeNull();
    expect(normalizeSidebarPrefs(null)).toEqual(DEFAULT_SIDEBAR_PREFS);
    expect(normalizeSidebarPrefs("x")).toEqual(DEFAULT_SIDEBAR_PREFS);
    expect(normalizeSidebarPrefs({ activeWorkspaceNames: "app" })).toEqual(DEFAULT_SIDEBAR_PREFS);
  });

  it("配列は文字列だけを残し、空配列（出さない）もそのまま採用する", () => {
    expect(normalizeSidebarPrefs({ activeWorkspaceNames: ["app", 1, "", null, "api"] })).toEqual({ activeWorkspaceNames: ["app", "api"] });
    expect(normalizeSidebarPrefs({ activeWorkspaceNames: [] })).toEqual({ activeWorkspaceNames: [] });
  });
});

describe("activeWorkspaceTargets", () => {
  const all = ["app", "api", "web"];

  it("null は全ワークスペース、空配列は何も観測しない", () => {
    expect(activeWorkspaceTargets({ activeWorkspaceNames: null }, all)).toEqual(all);
    expect(activeWorkspaceTargets({ activeWorkspaceNames: [] }, all)).toEqual([]);
  });

  it("配列は、登録済みの選んだ名前だけを返す", () => {
    expect(activeWorkspaceTargets({ activeWorkspaceNames: ["web", "gone", "app"] }, all)).toEqual(["web", "app"]);
  });
});

describe("toggleActiveWorkspace", () => {
  const all = ["app", "api", "web"];

  it("すべての状態から1つ外すと、残りの配列になる", () => {
    expect(toggleActiveWorkspace({ activeWorkspaceNames: null }, all, "api", false)).toEqual({ activeWorkspaceNames: ["app", "web"] });
  });

  it("全部が揃ったら null（すべて）に戻す", () => {
    expect(toggleActiveWorkspace({ activeWorkspaceNames: ["app", "web"] }, all, "api", true)).toEqual({ activeWorkspaceNames: null });
  });

  it("空から1つ足すと、その1つだけになる", () => {
    expect(toggleActiveWorkspace({ activeWorkspaceNames: [] }, all, "web", true)).toEqual({ activeWorkspaceNames: ["web"] });
  });
});

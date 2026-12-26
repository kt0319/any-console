// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { LS_KEY_ACTIVE_WORKSPACE_EXPIRES_AT } from "../../ui/utils/constants.ts";

const workspaces = [
  { name: "app" },
  { name: "app:feature", worktree: true, worktree_base: "app" },
  { name: "other" },
];
const later = Date.now() + 3_600_000;

async function setup() {
  vi.resetModules();
  localStorage.setItem(LS_KEY_ACTIVE_WORKSPACE_EXPIRES_AT, JSON.stringify({ app: later, "app:feature": later, other: later }));
  return import("../../ui/composables/useActiveWorkspaces.ts");
}

const savedNames = () => Object.keys(JSON.parse(localStorage.getItem(LS_KEY_ACTIVE_WORKSPACE_EXPIRES_AT)));

describe("dismissClosedWorkspace", () => {
  beforeEach(() => localStorage.clear());

  it("最後のタブを閉じたら、作成元と worktree の非活性の行を出さない", async () => {
    const { dismissClosedWorkspace } = await setup();
    dismissClosedWorkspace("app", [{ workspace: "other" }], workspaces);
    expect(savedNames()).toEqual(["other"]);
  });

  it("worktree のタブが最後の1つでも、同じように扱う", async () => {
    const { dismissClosedWorkspace } = await setup();
    dismissClosedWorkspace("app:feature", [], workspaces);
    expect(savedNames()).toEqual(["other"]);
  });

  it("同じワークスペースのタブが残っていれば、何もしない", async () => {
    const { dismissClosedWorkspace } = await setup();
    dismissClosedWorkspace("app", [{ workspace: "app:feature" }], workspaces);
    expect(savedNames()).toEqual(["app", "app:feature", "other"]);
  });

  it("ワークスペースの無いタブは、何もしない", async () => {
    const { dismissClosedWorkspace } = await setup();
    dismissClosedWorkspace(null, [], workspaces);
    expect(savedNames()).toEqual(["app", "app:feature", "other"]);
  });
});

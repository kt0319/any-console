import { describe, it, expect } from "vitest";
import {
  createWorkspaceActivityState,
  workspaceActivityItems,
  reduceWorkspaceActivity,
  recentlyActiveWorkspaceNames,
  sidebarActiveWorkspaceNames,
  latestChangedAt,
  isDismissedUntilNextChange,
} from "../../ui/utils/workspace-activity.ts";

const ALL_ON = { branch: true, changes: true, files: true };
const ws = (overrides = {}) => ({
  is_git_repo: true, clean: true, branch: "main", ahead: 0, behind: 0,
  changed_files: 0, insertions: 0, deletions: 0, status_counts: {}, ...overrides,
});
const observe = (state, name, wsValue, now) =>
  reduceWorkspaceActivity(state, [{ name, items: workspaceActivityItems(name, wsValue, ALL_ON) }], now);

describe("workspaceActivityItems", () => {
  it("ステータスが未取得（clean が無い）なら null", () => {
    expect(workspaceActivityItems("app", { is_git_repo: true }, ALL_ON)).toBeNull();
    expect(workspaceActivityItems("app", undefined, ALL_ON)).toBeNull();
  });

  it("変更とブランチだけを返し、Files などは含めない", () => {
    const items = workspaceActivityItems("app", ws({ clean: false, changed_files: 1, insertions: 3, status_counts: { M: 1 } }), ALL_ON);
    expect(items.map((i) => i.key)).toEqual(["changes", "branch"]);
  });
});

describe("reduceWorkspaceActivity", () => {
  it("初めて見たワークスペースは基準にするだけで、動いたとはしない", () => {
    const state = observe(createWorkspaceActivityState(), "app", ws({ clean: false, changed_files: 2, insertions: 5 }), 1000);
    expect(recentlyActiveWorkspaceNames(state, 1000, 300000).size).toBe(0);
  });

  it("変更の件数が変わると、動いたことになる", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws({ clean: false, changed_files: 1, insertions: 1 }), 1000);
    state = observe(state, "app", ws({ clean: false, changed_files: 1, insertions: 4 }), 2000);
    expect([...recentlyActiveWorkspaceNames(state, 2000, 300000)]).toEqual(["app"]);
  });

  it("きれいな状態から変更ありになっても、動いたことになる", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws({ clean: false, changed_files: 1, insertions: 1, status_counts: { M: 1 } }), 2000);
    expect(recentlyActiveWorkspaceNames(state, 2000, 300000).has("app")).toBe(true);
  });

  it("ブランチや ahead が変わると、動いたことになる", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws({ ahead: 1 }), 2000);
    expect(recentlyActiveWorkspaceNames(state, 2000, 300000).has("app")).toBe(true);
  });

  it("値が同じなら、動いたことにならない", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws(), 2000);
    expect(recentlyActiveWorkspaceNames(state, 2000, 300000).size).toBe(0);
  });

  it("指定した時間を過ぎると、出さなくなる", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws({ ahead: 1 }), 2000);
    expect(recentlyActiveWorkspaceNames(state, 2000 + 299999, 300000).has("app")).toBe(true);
    expect(recentlyActiveWorkspaceNames(state, 2000 + 300000, 300000).has("app")).toBe(false);
  });

  it("ワークスペースごとに別々に判定する", () => {
    let state = reduceWorkspaceActivity(createWorkspaceActivityState(), [
      { name: "a", items: workspaceActivityItems("a", ws(), ALL_ON) },
      { name: "b", items: workspaceActivityItems("b", ws(), ALL_ON) },
    ], 1000);
    state = reduceWorkspaceActivity(state, [
      { name: "a", items: workspaceActivityItems("a", ws({ behind: 2 }), ALL_ON) },
      { name: "b", items: workspaceActivityItems("b", ws(), ALL_ON) },
    ], 2000);
    expect([...recentlyActiveWorkspaceNames(state, 2000, 300000)]).toEqual(["a"]);
  });
});

describe("sidebarActiveWorkspaceNames", () => {
  it("worktree と、編集画面で「出さない」にしたものを除いた、ベースのワークスペースを返す", () => {
    const workspaces = [
      { name: "app" },
      { name: "api", sidebar_hidden: false },
      { name: "web", sidebar_hidden: true },
      { name: "app:feat", worktree: true, worktree_base: "app" },
    ];
    expect(sidebarActiveWorkspaceNames(workspaces)).toEqual(["app", "api"]);
    expect(sidebarActiveWorkspaceNames(undefined)).toEqual([]);
  });
});

describe("latestChangedAt", () => {
  it("指定した名前のうち、いちばん新しい変化の時刻を返し、どれも動いていなければ undefined", () => {
    const changedAt = new Map([["app", 100], ["app:feat", 300], ["api", 999]]);
    expect(latestChangedAt(changedAt, ["app", "app:feat"])).toBe(300);
    expect(latestChangedAt(changedAt, ["web"])).toBeUndefined();
    expect(latestChangedAt(changedAt, [])).toBeUndefined();
  });
});

describe("isDismissedUntilNextChange", () => {
  it("隠していなければ false", () => {
    expect(isDismissedUntilNextChange(undefined, 100)).toBe(false);
  });

  it("隠した時刻と同じかそれ以前の変化しか無ければ、隠したまま", () => {
    expect(isDismissedUntilNextChange(500, 500)).toBe(true);
    expect(isDismissedUntilNextChange(500, 400)).toBe(true);
    expect(isDismissedUntilNextChange(500, undefined)).toBe(true);
  });

  it("隠した後に動いたら、また出す", () => {
    expect(isDismissedUntilNextChange(500, 501)).toBe(false);
  });
});

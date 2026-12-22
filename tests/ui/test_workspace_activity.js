import { describe, it, expect } from "vitest";
import {
  createWorkspaceActivityState,
  workspaceActivityItems,
  reduceWorkspaceActivity,
  recentlyActiveWorkspaceNames,
  sidebarActiveWorkspaceNames,
  dismissWorkspaceActivity,
  diffWorktreeNames,
  markWorkspaceActive,
  parseStoredTimes,
  newlyActiveNames,
} from "../../ui/utils/workspace-activity.ts";

const ALL_ON = { branch: true, changes: true, files: true };
const ws = (overrides = {}) => ({
  is_git_repo: true, clean: true, branch: "main", ahead: 0, behind: 0,
  changed_files: 0, insertions: 0, deletions: 0, status_counts: {}, ...overrides,
});
const VISIBLE_MS = 300000;
const observe = (state, name, wsValue, now) =>
  reduceWorkspaceActivity(state, [{ name, items: workspaceActivityItems(name, wsValue, ALL_ON) }], now, VISIBLE_MS);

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
    expect(recentlyActiveWorkspaceNames(state, 1000).size).toBe(0);
  });

  it("変更の件数が変わると、動いたことになる", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws({ clean: false, changed_files: 1, insertions: 1 }), 1000);
    state = observe(state, "app", ws({ clean: false, changed_files: 1, insertions: 4 }), 2000);
    expect([...recentlyActiveWorkspaceNames(state, 2000)]).toEqual(["app"]);
  });

  it("きれいな状態から変更ありになっても、動いたことになる", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws({ clean: false, changed_files: 1, insertions: 1, status_counts: { M: 1 } }), 2000);
    expect(recentlyActiveWorkspaceNames(state, 2000).has("app")).toBe(true);
  });

  it("ブランチや ahead が変わると、動いたことになる", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws({ ahead: 1 }), 2000);
    expect(recentlyActiveWorkspaceNames(state, 2000).has("app")).toBe(true);
  });

  it("値が同じなら、動いたことにならない", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws(), 2000);
    expect(recentlyActiveWorkspaceNames(state, 2000).size).toBe(0);
  });

  it("指定した時間を過ぎると、出さなくなる", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws({ ahead: 1 }), 2000);
    expect(recentlyActiveWorkspaceNames(state, 2000 + 299999).has("app")).toBe(true);
    expect(recentlyActiveWorkspaceNames(state, 2000 + 300000).has("app")).toBe(false);
  });

  it("ワークスペースごとに別々に判定する", () => {
    let state = reduceWorkspaceActivity(createWorkspaceActivityState(), [
      { name: "a", items: workspaceActivityItems("a", ws(), ALL_ON) },
      { name: "b", items: workspaceActivityItems("b", ws(), ALL_ON) },
    ], 1000, VISIBLE_MS);
    state = reduceWorkspaceActivity(state, [
      { name: "a", items: workspaceActivityItems("a", ws({ behind: 2 }), ALL_ON) },
      { name: "b", items: workspaceActivityItems("b", ws(), ALL_ON) },
    ], 2000, VISIBLE_MS);
    expect([...recentlyActiveWorkspaceNames(state, 2000)]).toEqual(["a"]);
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

describe("dismissWorkspaceActivity", () => {
  it("指定した作成元と worktree の出す時間を終わらせ、ほかのワークスペースは残す", () => {
    const state = createWorkspaceActivityState(new Map([["app", 9000], ["app:feat", 9000], ["api", 9000]]));
    const next = dismissWorkspaceActivity(state, ["app", "app:feat"]);
    expect([...recentlyActiveWorkspaceNames(next, 1000)]).toEqual(["api"]);
  });

  it("隠したあとに動けば、また出る", () => {
    let state = observe(createWorkspaceActivityState(), "app", ws(), 1000);
    state = observe(state, "app", ws({ ahead: 1 }), 2000);
    state = dismissWorkspaceActivity(state, ["app"]);
    expect(recentlyActiveWorkspaceNames(state, 3000).size).toBe(0);
    state = observe(state, "app", ws({ ahead: 2 }), 4000);
    expect(recentlyActiveWorkspaceNames(state, 4000).has("app")).toBe(true);
  });
});

describe("diffWorktreeNames", () => {
  const names = (entries) => new Map(entries.map(([base, list]) => [base, new Set(list)]));

  it("増えた数・増えた名前・減った数を、作成元ごとに返す", () => {
    const previous = names([["app", ["app:a", "app:b"]], ["api", []]]);
    const current = names([["app", ["app:b", "app:c", "app:d"]], ["api", []]]);
    expect(diffWorktreeNames(previous, current)).toEqual([{ base: "app", added: 2, removed: 1, addedNames: ["app:c", "app:d"] }]);
  });

  it("前回の一覧が無い作成元は、基準にするだけで、変化とはしない", () => {
    expect(diffWorktreeNames(new Map(), names([["app", ["app:a"]]]))).toEqual([]);
  });

  it("作成元が一覧から外れても、減ったとは数えない", () => {
    expect(diffWorktreeNames(names([["app", ["app:a"]]]), new Map())).toEqual([]);
  });
});

describe("markWorkspaceActive", () => {
  it("指定したワークスペースを、今から指定した時間だけ出す", () => {
    const state = markWorkspaceActive(createWorkspaceActivityState(), ["app"], 1000, VISIBLE_MS);
    expect(recentlyActiveWorkspaceNames(state, 1000 + VISIBLE_MS - 1).has("app")).toBe(true);
    expect(recentlyActiveWorkspaceNames(state, 1000 + VISIBLE_MS).has("app")).toBe(false);
  });
});

describe("worktree ごとの出す時間", () => {
  it("編集した worktree だけが動いたことになり、作成元の値は変わらない", () => {
    let state = reduceWorkspaceActivity(createWorkspaceActivityState(), [
      { name: "app", items: workspaceActivityItems("app", ws(), ALL_ON) },
      { name: "app:feat", items: workspaceActivityItems("app:feat", ws(), ALL_ON) },
    ], 1000, VISIBLE_MS);
    state = reduceWorkspaceActivity(state, [
      { name: "app", items: workspaceActivityItems("app", ws(), ALL_ON) },
      { name: "app:feat", items: workspaceActivityItems("app:feat", ws({ clean: false, changed_files: 1, insertions: 1 }), ALL_ON) },
    ], 2000, VISIBLE_MS);
    expect([...recentlyActiveWorkspaceNames(state, 2000)]).toEqual(["app:feat"]);
  });
});

describe("出し終えた項目", () => {
  it("観測のたびに、出し終えた項目を捨てる", () => {
    const state = createWorkspaceActivityState(new Map([["old", 500], ["new", 9000]]));
    const next = reduceWorkspaceActivity(state, [], 1000, VISIBLE_MS);
    expect([...next.expiresAt.keys()]).toEqual(["new"]);
  });
});

describe("parseStoredTimes", () => {
  it("名前ごとの時刻を読み戻し、壊れた項目と、配列・null などの形違いは捨てる", () => {
    expect([...parseStoredTimes({ a: 1000, b: "x", c: -1, d: null, e: Infinity })]).toEqual([["a", 1000]]);
    expect(parseStoredTimes(null).size).toBe(0);
    expect(parseStoredTimes([1, 2]).size).toBe(0);
    expect(parseStoredTimes("text").size).toBe(0);
  });

  it("読み戻した「出し終える時刻」が、まだ先のワークスペースだけを出す", () => {
    const state = createWorkspaceActivityState(parseStoredTimes({ a: 20 * 60_000, b: 40 * 60_000 }));
    expect([...recentlyActiveWorkspaceNames(state, 30 * 60_000)]).toEqual(["b"]);
  });

  it("読み戻したあとの最初の観測は基準にするだけで、出し終える時刻を更新しない", () => {
    const state = createWorkspaceActivityState(parseStoredTimes({ a: 1000 }));
    const next = observe(state, "a", ws(), 500);
    expect(next.expiresAt.get("a")).toBe(1000);
  });
});

describe("newlyActiveNames", () => {
  it("前回に無く今回にある名前だけを返す", () => {
    expect(newlyActiveNames(new Set(["a"]), new Set(["a", "b", "c"]))).toEqual(["b", "c"]);
  });

  it("消えた名前や変わらない名前は返さない", () => {
    expect(newlyActiveNames(new Set(["a", "b"]), new Set(["a"]))).toEqual([]);
    expect(newlyActiveNames(new Set(), new Set())).toEqual([]);
  });
});

// @vitest-environment happy-dom
// @ts-nocheck
import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useWorkspaceStore } from "../../ui/stores/workspace.ts";

describe("workspace store: applyStatuses", () => {
  let store;
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    store = useWorkspaceStore();
    store.allWorkspaces = [
      { name: "ws1", path: "/repos/ws1", is_git_repo: true },
      { name: "ws2", path: "/repos/ws2", is_git_repo: true },
    ];
  });

  it("該当ワークスペースへステータスをマージする", () => {
    store.applyStatuses([
      { name: "ws1", clean: false, ahead: 2, behind: 1, branch: "main" },
    ]);
    const ws1 = store.allWorkspaces.find((w) => w.name === "ws1");
    expect(ws1.clean).toBe(false);
    expect(ws1.ahead).toBe(2);
    expect(ws1.behind).toBe(1);
    const ws2 = store.allWorkspaces.find((w) => w.name === "ws2");
    expect(ws2.clean).toBeUndefined();
  });

  it("null 値では既存値を上書きしない", () => {
    store.applyStatuses([{ name: "ws1", branch: "main", last_commit_message: "feat: x" }]);
    store.applyStatuses([{ name: "ws1", branch: "feature", last_commit_message: null }]);
    const ws1 = store.allWorkspaces.find((w) => w.name === "ws1");
    expect(ws1.branch).toBe("feature");
    expect(ws1.last_commit_message).toBe("feat: x");
  });

  it("未設定フィールドには null も反映する（未コミットのリポジトリ）", () => {
    store.applyStatuses([
      { name: "ws1", branch: "main", last_commit_message: null, clean: true },
    ]);
    const ws1 = store.allWorkspaces.find((w) => w.name === "ws1");
    // undefined ではなく null になることで statusLoading が解ける
    expect(ws1.last_commit_message).toBeNull();
    expect(ws1.branch).toBe("main");
  });

  it("未知のワークスペース名は無視する", () => {
    expect(() => store.applyStatuses([{ name: "nope", clean: false }])).not.toThrow();
  });

  it("配列以外・空配列は何もしない", () => {
    expect(() => store.applyStatuses(null)).not.toThrow();
    expect(() => store.applyStatuses([])).not.toThrow();
  });

  it("キャッシュ対象フィールドを localStorage へ保存する", () => {
    store.applyStatuses([{ name: "ws1", branch: "main", last_commit_message: "feat: x" }]);
    const cached = JSON.parse(localStorage.getItem("ws_meta_status_cache"));
    expect(cached.ws1).toEqual({ branch: "main", last_commit_message: "feat: x" });
  });
});

describe("workspace store: fetchWorkspaces の worktree 追加検知", () => {
  const base = { name: "proj", path: "/repos/proj" };
  const wt = { name: "proj@feat", worktree: true, worktree_base: "proj", worktree_branch: "feat" };

  async function setup(initial, fetched) {
    vi.resetModules();
    const emitted = [];
    vi.doMock("../../ui/app-bridge.ts", () => ({ emit: (name, payload) => emitted.push([name, payload]) }));
    vi.doMock("../../ui/composables/useApi.ts", () => ({ useApi: () => ({ apiGet: async () => ({ ok: true, data: fetched }) }) }));
    localStorage.clear();
    const { setActivePinia, createPinia } = await import("pinia");
    setActivePinia(createPinia());
    const { useWorkspaceStore } = await import("../../ui/stores/workspace.ts");
    const store = useWorkspaceStore();
    store.allWorkspaces = initial;
    return { store, emitted };
  }

  it("取得で worktree が増えたら作成元に Worktree created を1回出す", async () => {
    const { store, emitted } = await setup([base], [base, wt]);
    await store.fetchWorkspaces();
    await store.fetchWorkspaces();
    expect(emitted).toHaveLength(1);
    expect(emitted[0][0]).toBe("git:actionResult");
    expect(emitted[0][1].wsName).toBe("proj");
    expect(emitted[0][1].result.headline).toBe("Worktree created");
    expect(emitted[0][1].result.icon).toBe("mdi-file-tree");
  });

  it("初回取得（前回が空）では出さない", async () => {
    const { store, emitted } = await setup([], [base, wt]);
    await store.fetchWorkspaces();
    expect(emitted).toHaveLength(0);
  });

  it("worktree が増えていなければ出さない", async () => {
    const { store, emitted } = await setup([base, wt], [base, wt]);
    await store.fetchWorkspaces();
    expect(emitted).toHaveLength(0);
  });
});

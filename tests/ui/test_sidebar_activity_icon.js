// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ref, nextTick, effectScope } from "vue";
import { createPinia, setActivePinia } from "pinia";
import { emit as busEmit } from "../../ui/app-bridge.ts";

const recentlyActive = ref(new Set());
vi.mock("../../ui/composables/useActiveWorkspaces.ts", () => ({
  useRecentlyActiveWorkspaces: () => recentlyActive,
}));

import { useWorkspaceStore } from "../../ui/stores/workspace.ts";
import { useTerminalStore } from "../../ui/stores/terminal.ts";
import { useSidebarActivityIcon } from "../../ui/composables/useSidebarActivityIcon.ts";
import { useLayoutPrefs } from "../../ui/composables/useLayoutPrefs.ts";
import { SIDEBAR_ACTIVITY_ICON_DURATION_MS } from "../../ui/utils/constants.ts";

describe("useSidebarActivityIcon", () => {
  let scope;
  let isSidebarOpen;
  let icon;

  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    useWorkspaceStore().allWorkspaces = [{ name: "a", icon: "mdi-a" }, { name: "b", icon: "mdi-b" }];
    recentlyActive.value = new Set();
    isSidebarOpen = ref(false);
    scope = effectScope();
    icon = scope.run(() => useSidebarActivityIcon(isSidebarOpen));
  });

  afterEach(() => {
    scope.stop();
    vi.useRealTimers();
  });

  async function setActive(names) {
    recentlyActive.value = new Set(names);
    await nextTick();
  }

  it("サイドバーが閉じている間に新しく出た名前を出し、一定時間で消す", async () => {
    await setActive(["a"]);
    expect(icon.activityIcon.value?.workspace.name).toBe("a");
    vi.advanceTimersByTime(SIDEBAR_ACTIVITY_ICON_DURATION_MS);
    expect(icon.activityIcon.value).toBeNull();
  });

  it("同時に複数出たら、1つずつ順に出す", async () => {
    await setActive(["a", "b"]);
    expect(icon.activityIcon.value?.workspace.name).toBe("a");
    vi.advanceTimersByTime(SIDEBAR_ACTIVITY_ICON_DURATION_MS);
    expect(icon.activityIcon.value?.workspace.name).toBe("b");
    vi.advanceTimersByTime(SIDEBAR_ACTIVITY_ICON_DURATION_MS);
    expect(icon.activityIcon.value).toBeNull();
  });

  it("すでに出ている名前が残っているだけなら、出さない", async () => {
    await setActive(["a"]);
    vi.advanceTimersByTime(SIDEBAR_ACTIVITY_ICON_DURATION_MS);
    await setActive(["a"]);
    expect(icon.activityIcon.value).toBeNull();
  });

  it("タブが開いているワークスペースは、出さない", async () => {
    useTerminalStore().openTabs = [{ id: 1, workspace: "a" }];
    await setActive(["a", "b"]);
    expect(icon.activityIcon.value?.workspace.name).toBe("b");
  });

  it("ワークツリーのタブが開いている作成元も、出さない", async () => {
    useTerminalStore().openTabs = [{ id: 1, workspace: "a:feature" }];
    await setActive(["a"]);
    expect(icon.activityIcon.value).toBeNull();
  });

  it("表示中にそのワークスペースのタブが開いたら、ハンバーガーに戻す", async () => {
    await setActive(["a"]);
    useTerminalStore().openTabs = [{ id: 1, workspace: "a" }];
    await nextTick();
    expect(icon.activityIcon.value).toBeNull();
  });

  it("表示時間が 0 なら、新しく出た名前も、ワークツリーの追加も出さない", async () => {
    const prefs = useLayoutPrefs();
    const before = prefs.value.sidebarActiveMinutes;
    prefs.value.sidebarActiveMinutes = 0;
    await setActive(["a"]);
    busEmit("worktree:changed", { wsName: "b", added: 1, removed: 0 });
    expect(icon.activityIcon.value).toBeNull();
    prefs.value.sidebarActiveMinutes = before;
  });

  it("サイドバーが開いている間は出さない", async () => {
    isSidebarOpen.value = true;
    await setActive(["a"]);
    expect(icon.activityIcon.value).toBeNull();
  });

  it("表示中にサイドバーを開いたら消し、待っていた分も出さない", async () => {
    await setActive(["a", "b"]);
    isSidebarOpen.value = true;
    await nextTick();
    expect(icon.activityIcon.value).toBeNull();
    vi.advanceTimersByTime(SIDEBAR_ACTIVITY_ICON_DURATION_MS * 2);
    expect(icon.activityIcon.value).toBeNull();
  });

  it("行がすでに出ていても、ワークツリーの増減を知らせる通知で出す", async () => {
    await setActive(["a"]);
    vi.advanceTimersByTime(SIDEBAR_ACTIVITY_ICON_DURATION_MS);
    expect(icon.activityIcon.value).toBeNull();
    busEmit("worktree:changed", { wsName: "a", text: "Worktree +1", added: 1, removed: 0 });
    expect(icon.activityIcon.value?.workspace.name).toBe("a");
  });

  it("ワークツリーの通知と新しく出た通知が重なっても、1回だけ出す", async () => {
    await setActive(["a"]);
    busEmit("worktree:changed", { wsName: "a", text: "Worktree +1", added: 1, removed: 0 });
    vi.advanceTimersByTime(SIDEBAR_ACTIVITY_ICON_DURATION_MS);
    expect(icon.activityIcon.value).toBeNull();
  });

  it("サイドバーが開いている間は、ワークツリーの通知でも出さない", async () => {
    isSidebarOpen.value = true;
    busEmit("worktree:changed", { wsName: "a", text: "Worktree +1", added: 1, removed: 0 });
    expect(icon.activityIcon.value).toBeNull();
  });

  it("ワークツリーが増えたら added で出す", async () => {
    busEmit("worktree:changed", { wsName: "a", text: "x", added: 1, removed: 0 });
    expect(icon.activityIcon.value?.kind).toBe("added");
  });

  it("ワークツリーが減っただけなら、何も出さず、新しく出た分も取り消す", async () => {
    busEmit("worktree:changed", { wsName: "a", text: "x", added: 0, removed: 1 });
    expect(icon.activityIcon.value).toBeNull();
    await setActive(["a"]);
    expect(icon.activityIcon.value?.kind).toBe("active");
    busEmit("worktree:changed", { wsName: "a", text: "x", added: 0, removed: 1 });
    expect(icon.activityIcon.value).toBeNull();
  });

  it("取り消しても、待っていた別のワークスペースは出す", async () => {
    await setActive(["a", "b"]);
    busEmit("worktree:changed", { wsName: "a", text: "x", added: 0, removed: 1 });
    expect(icon.activityIcon.value?.workspace.name).toBe("b");
  });

  it("新しく出ただけの表示（active）は、ワークツリーの増減が分かったら、その種類に置き換わる", async () => {
    await setActive(["a"]);
    expect(icon.activityIcon.value?.kind).toBe("active");
    busEmit("worktree:changed", { wsName: "a", text: "x", added: 1, removed: 0 });
    expect(icon.activityIcon.value?.kind).toBe("added");
    vi.advanceTimersByTime(SIDEBAR_ACTIVITY_ICON_DURATION_MS);
    expect(icon.activityIcon.value).toBeNull();
  });
});

// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: SessionSidebar / SessionListView */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { emit, on } from "../../../ui/app-bridge.ts";
import SessionSidebar from "../../../ui/components/SessionSidebar.vue";
import SessionListView from "../../../ui/components/SessionListView.vue";
import { useLayoutStore } from "../../../ui/stores/layout.ts";
import { useTerminalStore } from "../../../ui/stores/terminal.ts";
import { useAgentStateStore } from "../../../ui/stores/agent-state.ts";
import { useWorkspaceStore } from "../../../ui/stores/workspace.ts";
import { applyDispatchQueue } from "../../../ui/composables/useDispatchQueue.ts";

const confirmAndRemoveWorktreeMock = vi.fn();
vi.mock("../../../ui/composables/useWorktreeRemoveConfirm.ts", () => ({
  useWorktreeRemoveConfirm: () => ({ confirmAndRemoveWorktree: confirmAndRemoveWorktreeMock }),
}));

describe("SessionSidebar: セッション選択とモバイル全面表示", () => {
  /** @type {import('@vue/test-utils').VueWrapper|null} */
  let wrapper = null;

  beforeEach(() => {
    setActivePinia(createPinia());
    // dispatchキューはモジュールスコープの共有stateのため、前のdescribeから漏れないようリセットする。
    applyDispatchQueue([]);
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    // isSessionSidebarOpenはlocalStorageへ永続化されるため、他ファイルへ漏れないよう戻す。
    useLayoutStore().isSessionSidebarOpen = false;
  });

  function seedSidebar({ panelBottom = false } = {}) {
    const layoutStore = useLayoutStore();
    const terminalStore = useTerminalStore();
    const workspaceStore = useWorkspaceStore();
    layoutStore.isSessionSidebarOpen = true;
    layoutStore.isTabBarAtBottom = panelBottom;
    terminalStore.openTabs = [
      { id: 1, sessionId: "s1", workspace: "app", label: "app", wsIcon: null, icon: null },
      { id: 2, sessionId: "s2", workspace: null, label: "bare", wsIcon: null, icon: null },
    ];
    terminalStore.activeTabId = 1;
    workspaceStore.allWorkspaces = [
      { name: "app", branch: "main", clean: false, ahead: 2, behind: 0, changed_files: 1, insertions: 5, deletions: 2 },
    ];
    // SessionSidebar.vueはPC専用のため、行の中身（SessionListView.vue）を直接マウントして検証する。
    wrapper = panelBottom
      ? mount(SessionListView, { attachTo: document.body })
      : mount(SessionSidebar, { attachTo: document.body });
    return { layoutStore, terminalStore };
  }

  it("幅をキー操作で変更・保存し、狭い画面ではハンドルを表示しない", async () => {
    const { layoutStore } = seedSidebar();
    layoutStore.sessionSidebarWidth = 320;
    const handle = wrapper.find('[role="separator"]');
    await handle.trigger("keydown", { key: "ArrowRight" });
    expect(layoutStore.sessionSidebarWidth).toBe(336);
    expect(handle.attributes("aria-valuenow")).toBe("336");
    expect(JSON.parse(localStorage.getItem("any_console_session_sidebar_width"))).toBe(336);
    await handle.trigger("keydown", { key: "Home" });
    expect(layoutStore.sessionSidebarWidth).toBe(240);
    await handle.trigger("keydown", { key: "End" });
    expect(Number(handle.attributes("aria-valuenow"))).toBe(Number(handle.attributes("aria-valuemax")));
    layoutStore.isNarrowViewport = true;
    await flushPromises();
    expect(wrapper.find('[role="separator"]').exists()).toBe(false);
    localStorage.removeItem("any_console_session_sidebar_width");
  });

  it("ドラッグで幅を変更し、終了後は追従を止める", async () => {
    const { layoutStore } = seedSidebar();
    layoutStore.sessionSidebarWidth = 320;
    const handle = wrapper.find('[role="separator"]');
    handle.element.setPointerCapture = vi.fn();
    handle.element.hasPointerCapture = vi.fn(() => true);
    handle.element.releasePointerCapture = vi.fn();
    await handle.trigger("pointerdown", { button: 0, pointerId: 1, clientX: 320 });
    await handle.trigger("pointermove", { pointerId: 1, clientX: 400 });
    expect(layoutStore.sessionSidebarWidth).toBe(400);
    await handle.trigger("pointerup", { pointerId: 1 });
    await handle.trigger("pointermove", { pointerId: 1, clientX: 450 });
    expect(layoutStore.sessionSidebarWidth).toBe(400);
    expect(handle.element.releasePointerCapture).toHaveBeenCalledWith(1);
    localStorage.removeItem("any_console_session_sidebar_width");
  });

  it("一覧末尾の Open session ボタンで Open Session を開く", async () => {
    seedSidebar({ panelBottom: true });
    const { useSessionOpenNav } = await import("../../../ui/composables/useSessionOpenNav.ts");
    const { isOpen, closeNav } = useSessionOpenNav();
    await wrapper.findAll("button").find((b) => b.text() === "Open session").trigger("click");
    expect(isOpen.value).toBe(true);
    closeNav();
  });

  it("エージェント状態がある行でも行2のブランチアイコンは変えず、行にworkingのクラスを付ける", async () => {
    const { terminalStore } = seedSidebar();
    useAgentStateStore().agentStates.s1 = "working";
    await flushPromises();
    const rows = wrapper.findAll(".session-sidebar-item");
    expect(rows).toHaveLength(2);
    const row1s = wrapper.findAll(".session-sidebar-row1");
    expect(row1s[0].classes()).toContain("active");
    expect(rows[1].text()).toContain("bare");
    const lis = wrapper.findAll(".session-sidebar-li");
    expect(lis[0].text()).toContain("main");
    expect(lis[0].text()).not.toContain("Working");
    expect(lis[0].find(".session-sidebar-agent").exists()).toBe(false);
    expect(lis[0].find(".session-sidebar-meta .mdi-source-branch").exists()).toBe(true);
    expect(lis[0].classes()).toContain("session-working");
  });

  it("エージェント状態が無い行は行2にブランチ名だけ表示する", async () => {
    seedSidebar();
    await flushPromises();
    const lis = wrapper.findAll(".session-sidebar-li");
    expect(lis[0].text()).toContain("main");
    expect(lis[0].text()).not.toContain("Working");
    expect(lis[0].find(".session-sidebar-meta .mdi-source-branch").exists()).toBe(true);
    expect(lis[0].find(".session-sidebar-agent").exists()).toBe(false);
  });

  it("PC: 行クリックで tab:select が emit されサイドバーは開いたまま", async () => {
    const { layoutStore } = seedSidebar({ panelBottom: false });
    const selected = [];
    const off = on("tab:select", (detail) => selected.push(detail));
    await wrapper.findAll(".session-sidebar-item")[1].trigger("click");
    off();
    expect(selected).toHaveLength(1);
    expect(selected[0].tab.id).toBe(2);
    expect(selected[0].skipFocus).toBe(false);
    expect(layoutStore.isSessionSidebarOpen).toBe(true);
  });

  it("モバイル: 行選択でtab:selectがemitされ（skipFocus付き）サイドバーを閉じる", async () => {
    const { layoutStore } = seedSidebar({ panelBottom: true });
    layoutStore.isNarrowViewport = true;
    const selected = [];
    const off = on("tab:select", (detail) => selected.push(detail));
    await wrapper.findAll(".session-sidebar-item")[1].trigger("click");
    off();
    expect(selected).toHaveLength(1);
    expect(selected[0].skipFocus).toBe(true);
    expect(layoutStore.isSessionSidebarOpen).toBe(false);
  });

  it("モバイル: アクティブな行の選択は tab:select を出さずサイドバーだけ閉じる", async () => {
    const { layoutStore } = seedSidebar({ panelBottom: true });
    layoutStore.isNarrowViewport = true;
    const selected = [];
    const off = on("tab:select", (detail) => selected.push(detail));
    await wrapper.findAll(".session-sidebar-item")[0].trigger("click");
    off();
    expect(selected).toHaveLength(0);
    expect(layoutStore.isSessionSidebarOpen).toBe(false);
  });

  it("行をドラッグして別の行へドロップするとタブ順が入れ替わる", async () => {
    const { terminalStore } = seedSidebar({ panelBottom: true });
    const rows = wrapper.findAll(".session-sidebar-li");
    const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
    await rows[0].trigger("dragstart", { dataTransfer });
    await rows[1].trigger("dragover", { dataTransfer });
    expect(rows[1].classes()).toContain("drag-over-below");
    await rows[1].trigger("drop", { dataTransfer });
    expect(terminalStore.openTabs.map((t) => t.id)).toEqual([2, 1]);
  });

  it("行のドラッグ中は分割ドロップ用にdragTabIdを立て、終了で解除する", async () => {
    const { layoutStore } = seedSidebar({ panelBottom: true });
    const rows = wrapper.findAll(".session-sidebar-li");
    const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
    await rows[1].trigger("dragstart", { dataTransfer });
    expect(layoutStore.dragTabId).toBe(2);
    await rows[1].trigger("dragend", { dataTransfer });
    expect(layoutStore.dragTabId).toBeNull();
  });

  it("Esc でサイドバーが閉じる", async () => {
    const { layoutStore } = seedSidebar();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await flushPromises();
    expect(layoutStore.isSessionSidebarOpen).toBe(false);
  });

  it("分割モード中も開いていれば表示する", async () => {
    const { layoutStore } = seedSidebar();
    layoutStore.isSplitMode = true;
    await flushPromises();
    expect(wrapper.find(".session-sidebar").exists()).toBe(true);
  });

  it("タブの無いworktreeは名前行右端のボタンで開閉し、既定は畳んで、開くと薄い行で出てタップで起動する", async () => {
    const { terminalStore } = seedSidebar({ panelBottom: true });
    useWorkspaceStore().allWorkspaces.push({
      name: "app:feat-x", worktree: true, worktree_base: "app", worktree_branch: "feat-x", branch: "feat-x", clean: true,
    });
    await flushPromises();
    const toggle = wrapper.find(".session-sidebar-row1 .session-inactive-wt-toggle");
    expect(toggle.attributes("aria-label")).toBe("Show inactive worktrees");
    expect(wrapper.findAll(".session-inactive-wt-toggle")).toHaveLength(1);
    expect(wrapper.text()).not.toContain("feat-x");
    const launched = [];
    const off = on("terminal:launch", (detail) => launched.push(detail));
    await toggle.trigger("click");
    const row = wrapper.find(".session-sidebar-li-tabless");
    expect(row.find(".session-sidebar-row1").exists()).toBe(false);
    expect(row.find(".session-sidebar-row2").text()).toContain("feat-x");
    expect(row.find(".session-sidebar-meta .mdi-file-tree").exists()).toBe(true);
    await row.find(".session-sidebar-row2 .session-sidebar-item").trigger("click");
    off();
    expect(launched).toHaveLength(1);
    expect(launched[0].workspace).toBe("app:feat-x");
    expect(terminalStore.openTabs).toHaveLength(2);
  });

  it("タブの無いworktreeの行に削除ボタンを出し、押すと行は開かず worktree の削除確認へ進む", async () => {
    const { terminalStore } = seedSidebar({ panelBottom: true });
    const worktree = {
      name: "app:feat-x", worktree: true, worktree_base: "app", worktree_branch: "feat-x", branch: "feat-x", clean: true,
    };
    useWorkspaceStore().allWorkspaces.push(worktree);
    await flushPromises();
    await wrapper.find(".session-inactive-wt-toggle").trigger("click");
    const button = wrapper.find(".session-sidebar-li-tabless .pill-tab-close-btn");
    expect(button.attributes("aria-label")).toBe("Remove worktree");
    confirmAndRemoveWorktreeMock.mockClear();
    const launched = [];
    const off = on("terminal:launch", (detail) => launched.push(detail));
    await button.trigger("click");
    off();
    expect(confirmAndRemoveWorktreeMock).toHaveBeenCalledWith("app", worktree);
    expect(launched).toHaveLength(0);
    expect(terminalStore.openTabs).toHaveLength(2);
  });
});

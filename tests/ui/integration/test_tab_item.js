// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: TabItem */
import { markRaw } from "vue";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import TabItem from "../../../ui/components/TabItem.vue";
import SessionRowContent from "../../../ui/components/SessionRowContent.vue";
import { useDefaultJob } from "../../../ui/composables/useDefaultJob.ts";
import { useTerminalStore } from "../../../ui/stores/terminal.ts";
import { useWorkspaceStore } from "../../../ui/stores/workspace.ts";
import { useAgentStateStore } from "../../../ui/stores/agent-state.ts";

describe("TabItem: markRawなtabの変更がtabWorkspaceVersion経由で再描画される", () => {
  // tab は markRaw のため tab.workspace/wsIcon/icon の直接読み取りは依存トラッキングされない。
  // setTabWorkspace/setTabJob が進める tabWorkspaceVersion を label/wsIconHtml/iconHtml の各 computed が読んでいないと、
  // 自動紐付け・ジョブ自動検知でタブ表示が更新されない（E2Eで再現した回帰）。
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("setTabWorkspaceでラベル・アイコンが即座に更新される", async () => {
    const terminalStore = useTerminalStore();
    const workspaceStore = useWorkspaceStore();
    workspaceStore.allWorkspaces = [{ name: "proj", icon: "mdi-rocket", icon_color: "#f00", clean: true }];
    const tab = markRaw({ id: 1, sessionId: "s1", workspace: null, label: "terminal", wsIcon: null, icon: null, jobName: null, jobLabel: null });
    terminalStore.openTabs = [tab];

    const wrapper = mount(TabItem, { props: { tab, activeTabId: 1 } });
    expect(wrapper.get(".tab-extra").text()).toContain("terminal");
    expect(wrapper.find(".mdi-rocket").exists()).toBe(false);

    terminalStore.setTabWorkspace(1, "proj", { icon: "mdi-rocket", iconColor: "#f00" });
    await flushPromises();

    expect(wrapper.get(".tab-extra").text()).toContain("proj");
    expect(wrapper.find(".mdi-rocket").exists()).toBe(true);
  });

  it("worktreeのタブは、ベースのタブの右に続く時だけブランチ名を出し、ジョブアイコンは出さない", async () => {
    const workspaceStore = useWorkspaceStore();
    workspaceStore.allWorkspaces = [
      { name: "proj:feat", worktree: true, worktree_base: "proj", branch: "feat/x", clean: true },
    ];
    const tab = markRaw({ id: 3, sessionId: "s3", workspace: "proj:feat", label: "proj", wsIcon: null, icon: { name: "mdi-rocket-launch", color: null }, jobName: null, jobLabel: null });
    useTerminalStore().openTabs = [tab];

    const head = mount(TabItem, { props: { tab, activeTabId: 3, inGroup: true, followsBase: false } });
    expect(head.get(".tab-extra").text()).toContain("proj");
    expect(head.get(".tab-extra").text()).not.toContain("feat/x");
    expect(head.find(".mdi-rocket-launch").exists()).toBe(true);

    const next = mount(TabItem, { props: { tab, activeTabId: 3, inGroup: true, followsBase: true } });
    expect(next.get(".tab-extra").text()).toContain("feat/x");
    expect(next.find(".worktree-icon").exists()).toBe(true);
    expect(next.find(".mdi-rocket-launch").exists()).toBe(false);
  });

  it("worktreeアイコンは状態アイコンに差し替えず、隣に状態アイコンを足す", async () => {
    const workspaceStore = useWorkspaceStore();
    workspaceStore.allWorkspaces = [
      { name: "proj:feat", worktree: true, worktree_base: "proj", branch: "feat/x", clean: true },
    ];
    const tab = markRaw({ id: 4, sessionId: "s4", workspace: "proj:feat", label: "proj", wsIcon: null, icon: null, jobName: null, jobLabel: null });
    useTerminalStore().openTabs = [tab];
    const wrapper = mount(TabItem, { props: { tab, activeTabId: 1, inGroup: true, followsBase: true } });
    expect(wrapper.find(".tab-state-icon").exists()).toBe(false);

    useAgentStateStore().applyAgentStates([{ session_id: "s4", state: "working" }]);
    await flushPromises();

    expect(wrapper.find(".worktree-icon").exists()).toBe(true);
    expect(wrapper.get(".tab-state-icon").classes()).toContain("agent-state-working");
  });

  it("デフォルトジョブのアイコンは、ワークスペースアイコンがあるタブでは出さない", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ claude: { default: true } }))));
    await useDefaultJob().loadDefaultJob();
    const tabOf = (id, wsIcon, jobName) => markRaw({
      id, sessionId: `s${id}`, workspace: null, label: "terminal", wsIcon,
      icon: { name: "mdi-rocket-launch", color: null }, jobName, jobLabel: null,
    });
    const jobIconOf = (tab) => mount(TabItem, { props: { tab, activeTabId: tab.id } }).find(".mdi-rocket-launch").exists();

    expect(jobIconOf(tabOf(4, { name: "mdi-folder", color: null }, "claude"))).toBe(false);
    expect(jobIconOf(tabOf(5, { name: "mdi-folder", color: null }, "build"))).toBe(true);
    expect(jobIconOf(tabOf(6, null, "claude"))).toBe(true);

    // セッション一覧の行も同じ判定にする
    const rowIcon = (tab) => mount(SessionRowContent, {
      props: { item: { tab, label: "row", wsIcon: tab.wsIcon, jobIcon: tab.icon } },
    }).find(".mdi-rocket-launch").exists();
    expect(rowIcon(tabOf(7, { name: "mdi-folder", color: null }, "claude"))).toBe(false);
    expect(rowIcon(tabOf(8, null, "claude"))).toBe(true);
    vi.unstubAllGlobals();
  });

  it("状態がある間はワークスペースアイコンを状態アイコンに差し替え、workingのタブには流れるアニメーション用のクラスを付ける", async () => {
    const agentStateStore = useAgentStateStore();
    const tab = markRaw({ id: 9, sessionId: "s9", workspace: null, label: "terminal", wsIcon: { name: "mdi-folder", color: null }, icon: null, jobName: null, jobLabel: null });
    const wrapper = mount(TabItem, { props: { tab, activeTabId: 1 } });
    expect(wrapper.find(".tab-state-icon").exists()).toBe(false);
    expect(wrapper.find(".mdi-folder").exists()).toBe(true);

    agentStateStore.applyAgentStates([{ session_id: "s9", state: "working" }]);
    await flushPromises();

    expect(wrapper.get(".tab-state-icon").classes()).toContain("agent-state-working");
    expect(wrapper.find(".mdi-folder").exists()).toBe(false);
    expect(wrapper.classes()).toContain("tab-working");

    agentStateStore.applyAgentStates([{ session_id: "s9", state: "idle" }]);
    await flushPromises();
    expect(wrapper.classes()).not.toContain("tab-working");
  });

  it("setTabJobでjobアイコンが即座に更新される", async () => {
    const terminalStore = useTerminalStore();
    const tab = markRaw({ id: 2, sessionId: "s2", workspace: null, label: "terminal", wsIcon: null, icon: null, jobName: null, jobLabel: null });
    terminalStore.openTabs = [tab];

    const wrapper = mount(TabItem, { props: { tab, activeTabId: 2 } });
    expect(wrapper.find(".mdi-rocket-launch").exists()).toBe(false);

    terminalStore.setTabJob(2, "job_x", "My Job", { icon: "mdi-rocket-launch", iconColor: "#f00" });
    await flushPromises();

    expect(wrapper.find(".mdi-rocket-launch").exists()).toBe(true);
  });
});

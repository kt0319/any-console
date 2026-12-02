// @vitest-environment happy-dom
// @ts-nocheck
import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useTerminalStore } from "../../ui/stores/terminal.ts";
import { useAgentStateStore } from "../../ui/stores/agent-state.ts";

const agentStore = () => useAgentStateStore();
import { WORKING_MIN_DURATION_MS } from "../../ui/utils/constants.ts";

// addTerminalTab は xterm 依存で重いので使わず、必要最小プロパティだけのタブを直接挿入する。
// term:null で dispose をスキップ、sessionId:"" で API fetch をスキップ。
function seedTabs(store, specs) {
  store.openTabs = specs.map((s) => ({
    sessionId: "",
    term: null,
    ws: null,
    ...s,
  }));
}

describe("terminal store: active 再選出", () => {
  let store;
  beforeEach(() => {
    setActivePinia(createPinia());
    store = useTerminalStore();
  });

  describe("detachTab", () => {
    it("アクティブタブを detach すると次のタブへ active が移る", () => {
      seedTabs(store, [{ id: 1 }, { id: 2 }, { id: 3 }]);
      store.activeTabId = 1;
      store.detachTab(1);
      expect(store.activeTabId).toBe(2);
    });

    it("アクティブタブを detach して次のタブへ active が移ると、そのタブの doneSessions がクリアされる", () => {
      seedTabs(store, [{ id: 1, sessionId: "s1" }, { id: 2, sessionId: "s2" }]);
      agentStore().doneSessions.s2 = true;
      store.activeTabId = 1;
      store.detachTab(1);
      expect(store.activeTabId).toBe(2);
      expect(agentStore().doneSessions.s2).toBeUndefined();
    });

    it("後続タブが無ければ手前のタブが選ばれる", () => {
      seedTabs(store, [{ id: 1 }, { id: 2 }, { id: 3 }]);
      store.activeTabId = 3;
      store.detachTab(3);
      expect(store.activeTabId).toBe(2);
    });

    it("非アクティブタブを detach しても active は変わらない", () => {
      seedTabs(store, [{ id: 1 }, { id: 2 }]);
      store.activeTabId = 1;
      store.detachTab(2);
      expect(store.activeTabId).toBe(1);
    });

    it("最後のタブを detach したら active は null", () => {
      seedTabs(store, [{ id: 1 }]);
      store.activeTabId = 1;
      store.detachTab(1);
      expect(store.activeTabId).toBe(null);
    });

    it("detach したタブは openTabs から消える", () => {
      seedTabs(store, [{ id: 1 }, { id: 2 }]);
      store.detachTab(1);
      expect(store.openTabs.map((t) => t.id)).toEqual([2]);
    });
  });

  describe("removeTab", () => {
    it("アクティブタブ削除で次のタブへ active が移る", () => {
      seedTabs(store, [{ id: 1 }, { id: 2 }, { id: 3 }]);
      store.activeTabId = 1;
      store.removeTab(1);
      expect(store.activeTabId).toBe(2);
    });

    it("後続タブが無ければ手前のタブが選ばれる", () => {
      seedTabs(store, [{ id: 1 }, { id: 2 }, { id: 3 }]);
      store.activeTabId = 3;
      store.removeTab(3);
      expect(store.activeTabId).toBe(2);
    });

    it("非アクティブタブ削除では active は変わらない", () => {
      seedTabs(store, [{ id: 1 }, { id: 2 }]);
      store.activeTabId = 2;
      store.removeTab(1);
      expect(store.activeTabId).toBe(2);
    });
  });
});

describe("terminal store: setTabWorkspace", () => {
  let store;
  beforeEach(() => {
    setActivePinia(createPinia());
    store = useTerminalStore();
  });

  it("workspace を更新するが、tab オブジェクト自体の参照は維持する", () => {
    // tab は markRaw で WS/入力バインドが identity をクロージャで握るため、差し替えずフィールドだけ変更する
    // （変更の伝播は tabWorkspaceVersion が担う）。
    seedTabs(store, [{ id: 1 }, { id: 2 }]);
    const before = store.openTabs.find((t) => t.id === 1);
    store.setTabWorkspace(1, "ws1");
    const after = store.openTabs.find((t) => t.id === 1);
    expect(after.workspace).toBe("ws1");
    expect(after).toBe(before);
  });

  it("tabWorkspaceVersion を進め、tab は markRaw でも変更を検知できるようにする", () => {
    seedTabs(store, [{ id: 1 }]);
    const before = store.tabWorkspaceVersion;
    store.setTabWorkspace(1, "ws1");
    expect(store.tabWorkspaceVersion).toBe(before + 1);
  });

  it("存在しない tabId は何もしない", () => {
    seedTabs(store, [{ id: 1 }]);
    const beforeVersion = store.tabWorkspaceVersion;
    store.setTabWorkspace(999, "ws1");
    expect(store.tabWorkspaceVersion).toBe(beforeVersion);
    expect(store.openTabs.find((t) => t.id === 1).workspace).toBeUndefined();
  });

  it("iconInfoを渡すとtab.wsIconも更新する（タブアイコン即時反映）", () => {
    seedTabs(store, [{ id: 1, wsIcon: null }]);
    store.setTabWorkspace(1, "ws1", { icon: "mdi-folder", iconColor: "#f00" });
    const tab = store.openTabs.find((t) => t.id === 1);
    expect(tab.wsIcon).toEqual({ name: "mdi-folder", color: "#f00" });
  });

  it("iconInfoを渡さない場合はtab.wsIconを変更しない", () => {
    seedTabs(store, [{ id: 1, wsIcon: { name: "mdi-old", color: null } }]);
    store.setTabWorkspace(1, "ws1");
    const tab = store.openTabs.find((t) => t.id === 1);
    expect(tab.wsIcon).toEqual({ name: "mdi-old", color: null });
  });
});

describe("terminal store: setTabJob", () => {
  let store;
  beforeEach(() => {
    setActivePinia(createPinia());
    store = useTerminalStore();
  });

  it("jobName/jobLabelを更新するが、tab オブジェクト自体の参照は維持する", () => {
    seedTabs(store, [{ id: 1 }]);
    const before = store.openTabs.find((t) => t.id === 1);
    store.setTabJob(1, "job_x", "My Job");
    const after = store.openTabs.find((t) => t.id === 1);
    expect(after.jobName).toBe("job_x");
    expect(after.jobLabel).toBe("My Job");
    expect(after).toBe(before);
  });

  it("tabWorkspaceVersion を進める（setTabWorkspaceと同じ変更通知の仕組みを使う）", () => {
    seedTabs(store, [{ id: 1 }]);
    const before = store.tabWorkspaceVersion;
    store.setTabJob(1, "job_x", "My Job");
    expect(store.tabWorkspaceVersion).toBe(before + 1);
  });

  it("存在しない tabId は何もしない", () => {
    seedTabs(store, [{ id: 1 }]);
    const beforeVersion = store.tabWorkspaceVersion;
    store.setTabJob(999, "job_x", "My Job");
    expect(store.tabWorkspaceVersion).toBe(beforeVersion);
    expect(store.openTabs.find((t) => t.id === 1).jobName).toBeUndefined();
  });

  it("iconInfoを渡すとtab.iconも更新する（タブアイコン即時反映）", () => {
    seedTabs(store, [{ id: 1, icon: { name: "mdi-console", color: null } }]);
    store.setTabJob(1, "job_x", "My Job", { icon: "mdi-rocket", iconColor: "#f00" });
    const tab = store.openTabs.find((t) => t.id === 1);
    expect(tab.icon).toEqual({ name: "mdi-rocket", color: "#f00" });
  });

  it("iconInfo.iconが無い場合はtab.iconを変更しない", () => {
    seedTabs(store, [{ id: 1, icon: { name: "mdi-console", color: null } }]);
    store.setTabJob(1, "job_x", "My Job", { icon: null, iconColor: null });
    const tab = store.openTabs.find((t) => t.id === 1);
    expect(tab.icon).toEqual({ name: "mdi-console", color: null });
  });
});

describe("terminal store: addTerminalTab の重複防止", () => {
  let store;
  beforeEach(() => {
    setActivePinia(createPinia());
    store = useTerminalStore();
  });

  it("同一 session_id で2回呼んでも既存タブを返しタブは増えない", () => {
    // dispatch のセッション作成通知(WS)とポーリング同期が競合しても二重タブが生成されない回帰テスト。
    const tab1 = store.addTerminalTab({ wsUrl: "/terminal/ws/sess1", workspace: "ws1" });
    const tab2 = store.addTerminalTab({ wsUrl: "/terminal/ws/sess1", workspace: "ws1" });
    expect(tab2).toBe(tab1);
    expect(store.openTabs.length).toBe(1);
  });

  it("session_id が異なれば別タブとして追加される", () => {
    store.addTerminalTab({ wsUrl: "/terminal/ws/sess1", workspace: "ws1" });
    store.addTerminalTab({ wsUrl: "/terminal/ws/sess2", workspace: "ws1" });
    expect(store.openTabs.length).toBe(2);
  });

  it("restored でも adjacent なら同じベースのタブの隣に入り、無指定なら末尾に入る", () => {
    store.addTerminalTab({ wsUrl: "/terminal/ws/a", workspace: "ws1" });
    store.addTerminalTab({ wsUrl: "/terminal/ws/b", workspace: "other" });
    store.addTerminalTab({ wsUrl: "/terminal/ws/c", workspace: "ws1:wt", restored: true, adjacent: true });
    store.addTerminalTab({ wsUrl: "/terminal/ws/d", workspace: "ws1:wt2", restored: true });
    expect(store.openTabs.map((t) => t.sessionId)).toEqual(["a", "c", "b", "d"]);
  });
});

describe("terminal store: agentStates", () => {
  let store;
  beforeEach(() => {
    setActivePinia(createPinia());
    store = useTerminalStore();
  });

  it("applyAgentStates で sessionId ごとの状態をマージする", () => {
    agentStore().applyAgentStates([
      { session_id: "s1", state: "idle" },
      { session_id: "s2", state: "working" },
    ]);
    expect(agentStore().agentStates.s1).toBe("idle");
    expect(agentStore().agentStates.s2).toBe("working");

    agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
    expect(agentStore().agentStates.s1).toBe("working");
    expect(agentStore().agentStates.s2).toBe("working");
  });

  it("applyAgentStates でsourceも一緒にマージする（デバッグ表示用）", () => {
    agentStore().applyAgentStates([{ session_id: "s1", state: "working", source: "hook" }]);
    expect(agentStore().agentStates.s1).toBe("working");
    expect(agentStore().agentStateSources.s1).toBe("hook");

    agentStore().applyAgentStates([{ session_id: "s1", state: "idle", source: "manifest" }]);
    expect(agentStore().agentStateSources.s1).toBe("manifest");
  });

  it("sourceが無いエントリはagentStateSourcesを変更しない", () => {
    agentStore().applyAgentStates([{ session_id: "s1", state: "working", source: "hook" }]);
    agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
    expect(agentStore().agentStates.s1).toBe("idle");
    expect(agentStore().agentStateSources.s1).toBe("hook");
  });

  it("不正なエントリと配列以外は無視する", () => {
    agentStore().applyAgentStates([
      null,
      { session_id: 1, state: "working" },
      { session_id: "s3" },
    ]);
    expect(Object.keys(agentStore().agentStates)).toEqual([]);
    agentStore().applyAgentStates("not-an-array");
    expect(Object.keys(agentStore().agentStates)).toEqual([]);
  });

  it("working が WORKING_MIN_DURATION_MS 以上続いてから idle に遷移すると doneSessions が立つ", () => {
    vi.useFakeTimers();
    try {
      agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
      vi.advanceTimersByTime(WORKING_MIN_DURATION_MS);
      agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
      expect(agentStore().doneSessions.s1).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("working が WORKING_MIN_DURATION_MS 未満で idle に戻ると doneSessions は立たない（一瞬のworking誤検出対策）", () => {
    vi.useFakeTimers();
    try {
      agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
      vi.advanceTimersByTime(WORKING_MIN_DURATION_MS - 1000);
      agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
      expect(agentStore().doneSessions.s1).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("working継続中に届く重複working通知はworking開始時刻をリセットしない", () => {
    vi.useFakeTimers();
    try {
      agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
      vi.advanceTimersByTime(3000);
      agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
      vi.advanceTimersByTime(3000);
      agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
      expect(agentStore().doneSessions.s1).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("working を経由しない idle は doneSessions を立てない", () => {
    agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
    expect(agentStore().doneSessions.s1).toBeUndefined();
  });

  it("done中にworking/blockedが届くとdoneSessionsはクリアされる", () => {
    vi.useFakeTimers();
    try {
      agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
      vi.advanceTimersByTime(WORKING_MIN_DURATION_MS);
      agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
      expect(agentStore().doneSessions.s1).toBe(true);
      agentStore().applyAgentStates([{ session_id: "s1", state: "blocked" }]);
      expect(agentStore().doneSessions.s1).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("done中にworkingへ戻るとdoneSessionsはクリアされ、再度idleで立ち直す", () => {
    vi.useFakeTimers();
    try {
      agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
      vi.advanceTimersByTime(WORKING_MIN_DURATION_MS);
      agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
      expect(agentStore().doneSessions.s1).toBe(true);
      agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
      expect(agentStore().doneSessions.s1).toBeUndefined();
      vi.advanceTimersByTime(WORKING_MIN_DURATION_MS);
      agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
      expect(agentStore().doneSessions.s1).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("switchTab でタブを見ると doneSessions がクリアされる", () => {
    seedTabs(store, [{ id: 1, sessionId: "s1" }]);
    vi.useFakeTimers();
    agentStore().applyAgentStates([{ session_id: "s1", state: "working" }]);
    vi.advanceTimersByTime(WORKING_MIN_DURATION_MS);
    agentStore().applyAgentStates([{ session_id: "s1", state: "idle" }]);
    vi.useRealTimers();
    expect(agentStore().doneSessions.s1).toBe(true);
    store.switchTab(1);
    expect(agentStore().doneSessions.s1).toBeUndefined();
  });

  it("clearAgentState で agentStates と agentStateSources と doneSessions を消す", () => {
    vi.useFakeTimers();
    agentStore().applyAgentStates([{ session_id: "s1", state: "working", source: "hook" }]);
    vi.advanceTimersByTime(WORKING_MIN_DURATION_MS);
    agentStore().applyAgentStates([{ session_id: "s1", state: "idle", source: "hook" }]);
    vi.useRealTimers();
    agentStore().clearAgentState("s1");
    expect(agentStore().agentStates.s1).toBeUndefined();
    expect(agentStore().agentStateSources.s1).toBeUndefined();
    expect(agentStore().doneSessions.s1).toBeUndefined();
  });
});

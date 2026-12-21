// @vitest-environment happy-dom
// @ts-check
/**
 * アクセシビリティ自動検査（axe-core）。docs/A11Y_AUDIT.md で監査した構造的違反（ARIA・ロール・アクセシブルネーム等）の再混入を防ぐ。
 * 色コントラスト・実機 SR 検証は対象外（axe-helper.js のコメント参照）。
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent, h, nextTick, ref } from "vue";
import ConfirmDialog from "../../../ui/components/ConfirmDialog.vue";
import DockerPane from "../../../ui/components/DockerPane.vue";
import PromptDialog from "../../../ui/components/PromptDialog.vue";
import SessionListPanel from "../../../ui/components/SessionListPanel.vue";
import CommandPaletteInput from "../../../ui/components/CommandPaletteInput.vue";
import { useCommandPalette } from "../../../ui/composables/useCommandPalette.ts";
import GitActionBtn from "../../../ui/components/GitActionBtn.vue";
import AppToast from "../../../ui/components/AppToast.vue";
import FileItem from "../../../ui/components/FileItem.vue";
import SplitModeSelector from "../../../ui/components/SplitModeSelector.vue";
import WorkspaceGroupDialog from "../../../ui/components/WorkspaceGroupDialog.vue";
import TokenWorkspacesDialog from "../../../ui/components/TokenWorkspacesDialog.vue";
import WorkspaceJobDialog from "../../../ui/components/WorkspaceJobDialog.vue";
import UrlActionDialog from "../../../ui/components/UrlActionDialog.vue";
import PathPreviewDialog from "../../../ui/components/PathPreviewDialog.vue";
import TerminalSplitDropZones from "../../../ui/components/TerminalSplitDropZones.vue";
import SplitEmptyPane from "../../../ui/components/SplitEmptyPane.vue";
import ApiTokensConfig from "../../../ui/components/ApiTokensConfig.vue";
import InfoPillRow from "../../../ui/components/InfoPillRow.vue";
import PillPeek from "../../../ui/components/PillPeek.vue";
import FileBrowser from "../../../ui/components/FileBrowser.vue";
import SessionSidebar from "../../../ui/components/SessionSidebar.vue";
import TabBar from "../../../ui/components/TabBar.vue";
import DisplayConfig from "../../../ui/components/DisplayConfig.vue";
import CircleKeypadConfig from "../../../ui/components/CircleKeypadConfig.vue";
import { useCircleKeypadConfigStore } from "../../../ui/stores/circle-keypad-config.ts";
import { createPinia, setActivePinia } from "pinia";
import { useConfirm } from "../../../ui/composables/useConfirm.ts";
import { usePrompt } from "../../../ui/composables/usePrompt.ts";
import { useWorkspaceStore } from "../../../ui/stores/workspace.ts";
import { useAuthStore } from "../../../ui/stores/auth.ts";
import { emit, on } from "../../../ui/app-bridge.ts";
import { expectNoA11yViolations } from "./axe-helper.js";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a11y: ConfirmDialog", () => {
  it("確認ダイアログに a11y 違反が無い", async () => {
    const wrapper = mount(ConfirmDialog, { attachTo: document.body });
    const { confirm, onCancel } = useConfirm();
    confirm("Delete file \"foo.txt\"? This cannot be undone.");
    await Promise.resolve();
    await expectNoA11yViolations(wrapper.find(".confirm-dialog").element);
    onCancel();
    wrapper.unmount();
  });
});

describe("a11y: PromptDialog", () => {
  it("入力ダイアログに a11y 違反が無い", async () => {
    const wrapper = mount(PromptDialog, { attachTo: document.body });
    const { prompt } = usePrompt();
    prompt({ title: "Rename", message: "New name", initialValue: "old.txt" });
    await Promise.resolve();
    await expectNoA11yViolations(wrapper.find(".prompt-dialog").element);
    wrapper.unmount();
  });
});

describe("a11y: セッションサイドバーのコマンド検索", () => {
  it("検索入力と結果リストに a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ recent_jobs: [] }) })));
    const wrapper = mount(
      defineComponent({ render: () => h("div", [h(CommandPaletteInput), h(SessionListPanel)]) }),
      {
        attachTo: document.body,
        global: { stubs: { SessionListView: { template: "<div></div>" } } },
      },
    );
    useCommandPalette().setQuery("settings");
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
    useCommandPalette().setQuery("");
    vi.unstubAllGlobals();
  });
});

describe("a11y: CircleKeypadConfig", () => {
  it("プレビューを含む設定画面に a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    useCircleKeypadConfigStore().loaded = true;
    const wrapper = mount(CircleKeypadConfig, {
      attachTo: document.body,
      global: {
        provide: {
          modalTitle: ref(""),
          modalBranch: ref(""),
          viewState: ref({}),
          pushView: () => {},
          popView: () => {},
          updateViewState: () => {},
        },
      },
    });
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

describe("a11y: GitActionBtn", () => {
  it("アイコンボタンにアクセシブルネームがある", async () => {
    const wrapper = mount(GitActionBtn, {
      props: { icon: "pull", title: "Pull" },
      attachTo: document.body,
    });
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

describe("a11y: AppToast", () => {
  it("各タイプのトーストに a11y 違反が無い", async () => {
    const wrapper = mount(AppToast, { attachTo: document.body });
    wrapper.vm.show("Error message", "error");
    wrapper.vm.show("Success message", "success");
    wrapper.vm.show("Info message", "info");
    await nextTick();
    // Teleport to="body" のため body 全体を検査する
    await expectNoA11yViolations(document.body);
    wrapper.unmount();
  });
});

describe("a11y: FileItem", () => {
  it("ファイル行に a11y 違反が無い", async () => {
    const wrapper = mount(FileItem, {
      props: { label: "README.md", sizeText: "12 KB", mtimeText: "2h ago" },
      attachTo: document.body,
    });
    // FileItem のルートは <li>。<ul> への内包は親 (FileBrowser) の責務であり
    // 単体マウントでは構造が成立しないため list/listitem ルールは除外する。
    await expectNoA11yViolations(wrapper.element, {
      rules: { list: { enabled: false }, listitem: { enabled: false } },
    });
    wrapper.unmount();
  });
});


describe("a11y: WorkspaceGroupDialog", () => {
  it("グループ名入力ダイアログに a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    const wrapper = mount(WorkspaceGroupDialog, { attachTo: document.body });
    wrapper.vm.openAdd();
    await nextTick();
    await expectNoA11yViolations(wrapper.find(".ws-group-dialog").element);
    wrapper.unmount();
  });

  it("リネームモードのダイアログに a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    const wrapper = mount(WorkspaceGroupDialog, { attachTo: document.body });
    wrapper.vm.openRename({ id: "g1", name: "Tools" });
    await nextTick();
    await expectNoA11yViolations(wrapper.find(".ws-group-dialog").element);
    wrapper.unmount();
  });
});

describe("a11y: TokenWorkspacesDialog", () => {
  it("ワークスペースの複数選択ダイアログ（絞り込み欄あり・なし）に a11y 違反が無い", async () => {
    const many = Array.from({ length: 12 }, (_, i) => `ws-${i}`);
    for (const names of [["proj", "other"], many]) {
      const wrapper = mount(TokenWorkspacesDialog, {
        props: { names, open: true, modelValue: [names[0]] },
        attachTo: document.body,
      });
      await nextTick();
      await expectNoA11yViolations(wrapper.find(".token-workspaces-dialog").element);
      wrapper.unmount();
    }
  });
});

describe("a11y: WorkspaceJobDialog", () => {
  it("ジョブ選択ダイアログに a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    const wrapper = mount(WorkspaceJobDialog, { attachTo: document.body, global: { provide: { pushView: () => {} } } });
    wrapper.vm.open("proj");
    await nextTick();
    await expectNoA11yViolations(wrapper.find(".ws-job-dialog").element);
    wrapper.unmount();
  });
});

describe("a11y: UrlActionDialog", () => {
  it("URL アクションダイアログに a11y 違反が無い", async () => {
    const wrapper = mount(UrlActionDialog, { attachTo: document.body });
    emit("terminal:url", { uri: "https://example.com/path" });
    await nextTick();
    expect(wrapper.find(".dialog-title").text()).toBe("Open URL");
    expect(wrapper.find(".dialog-copy-input").element.value).toBe("https://example.com/path");
    expect(wrapper.findAll(".dialog-buttons > .dialog-btn").map((b) => b.text())).toEqual(["Open"]);
    await expectNoA11yViolations(wrapper.find(".dialog-box").element);
    wrapper.unmount();
  });

  it("title 指定時はタイトルを差し替える", async () => {
    const wrapper = mount(UrlActionDialog, { attachTo: document.body });
    emit("terminal:url", { uri: "https://example.com/", title: "Open preview server" });
    await nextTick();
    expect(wrapper.find(".dialog-title").text()).toBe("Open preview server");
    wrapper.unmount();
  });
});

describe("a11y: PathPreviewDialog", () => {
  function mockOpenPath(result) {
    setActivePinia(createPinia());
    const auth = useAuthStore();
    auth.apiFetch = vi.fn(() => Promise.resolve(result));
    return auth;
  }

  it("見つからないパスは、トーストを出さずにダイアログも開かない。それ以外の失敗はトーストを出す", async () => {
    const toasts = [];
    const off = on("toast:show", (payload) => toasts.push(payload));
    const auth = mockOpenPath({ ok: false, status: 404, json: async () => ({ detail: "File not found" }) });
    const wrapper = mount(PathPreviewDialog, { attachTo: document.body });
    emit("terminal:path", { path: "/no/such", sessionId: "s1" });
    await vi.waitFor(() => expect(auth.apiFetch).toHaveBeenCalledTimes(1));
    await flushPromises();
    expect(toasts).toEqual([]);
    expect(wrapper.find(".path-preview-dialog").exists()).toBe(false);

    auth.apiFetch = vi.fn(() => Promise.resolve({ ok: false, status: 500, json: async () => ({ detail: "Internal error" }) }));
    emit("terminal:path", { path: "/broken", sessionId: "s1" });
    await vi.waitFor(() => expect(toasts.map((t) => t.message)).toEqual(["Internal error"]));
    off();
    wrapper.unmount();
  });

  it("ワークスペース内のファイルはダイアログを閉じてFilesタブで開く（workspace_pathを渡す）", async () => {
    mockOpenPath({ ok: true, json: async () => ({ content: "x", size: 1, workspace_path: "src/a.rs" }) });
    const { useTerminalStore } = await import("../../../ui/stores/terminal.ts");
    useTerminalStore().openTabs = [{ id: 1, sessionId: "s1", workspace: "ws1" }];
    const opened = [];
    const off = on("git:openFileModal", (detail) => opened.push(detail));
    const wrapper = mount(PathPreviewDialog, { attachTo: document.body });
    emit("terminal:path", { path: "/work/ws1/src/a.rs", sessionId: "s1" });
    await flushPromises();
    off();
    expect(opened).toEqual([{ pane: "files", filePath: "src/a.rs" }]);
    expect(wrapper.find(".path-preview-dialog").exists()).toBe(false);
    wrapper.unmount();
  });

  it("ワークスペース内のディレクトリはFilesタブでそのフォルダを開く（dirPathを渡す）", async () => {
    mockOpenPath({ ok: true, json: async () => ({ directory: true, path: "/work/ws1/src", entries: [], workspace_path: "src" }) });
    const { useTerminalStore } = await import("../../../ui/stores/terminal.ts");
    useTerminalStore().openTabs = [{ id: 1, sessionId: "s1", workspace: "ws1" }];
    const opened = [];
    const off = on("git:openFileModal", (detail) => opened.push(detail));
    const wrapper = mount(PathPreviewDialog, { attachTo: document.body });
    emit("terminal:path", { path: "/work/ws1/src", sessionId: "s1" });
    await flushPromises();
    off();
    expect(opened).toEqual([{ pane: "files", dirPath: "src" }]);
    wrapper.unmount();
  });

  it("ワークスペース外のディレクトリは一覧をダイアログに出し、項目タップで開き直す（a11y 違反なし）", async () => {
    const auth = mockOpenPath({
      ok: true,
      json: async () => ({ directory: true, path: "/Users/me/Library/CloudStorage", entries: [{ name: "iCloud", type: "dir" }, { name: "a.txt", type: "file" }] }),
    });
    const wrapper = mount(PathPreviewDialog, { attachTo: document.body });
    emit("terminal:path", { path: "~/Library/CloudStorage", sessionId: "s1" });
    await flushPromises();
    expect(wrapper.find(".dialog-title").text()).toBe("Preview directory");
    expect(wrapper.find(".dialog-copy-input").element.value).toBe("/Users/me/Library/CloudStorage");
    expect(wrapper.findAll(".file-browser-item-name").map((n) => n.text())).toEqual(["..", "iCloud", "a.txt"]);
    expect(wrapper.find(".path-preview-download").exists()).toBe(false);
    await expectNoA11yViolations(wrapper.find(".path-preview-dialog").element);

    auth.apiFetch.mockClear();
    await wrapper.findAll(".file-browser-item")[1].trigger("click");
    expect(auth.apiFetch.mock.calls[0][0]).toContain(encodeURIComponent("/Users/me/Library/CloudStorage/iCloud"));
    wrapper.unmount();
  });

  it("パスのタップですぐにダイアログを開き（Loading...）、取得後にプレビューへ切り替わる（a11y 違反なし）", async () => {
    mockOpenPath({ ok: true, json: async () => ({ content: "127.0.0.1 localhost\n", size: 20 }) });
    const wrapper = mount(PathPreviewDialog, { attachTo: document.body });
    emit("terminal:path", { path: "/etc/hosts", sessionId: "s1" });
    await nextTick();
    expect(wrapper.find(".dialog-title").text()).toBe("Preview file");
    expect(wrapper.find(".dialog-copy-input").element.value).toBe("/etc/hosts");
    expect(wrapper.text()).toContain("Loading...");

    await flushPromises();
    expect(wrapper.text()).toContain("127.0.0.1 localhost");
    expect(wrapper.findAll(".dialog-buttons > .dialog-btn").map((b) => b.attributes("aria-label"))).toEqual(["Download"]);
    await expectNoA11yViolations(wrapper.find(".path-preview-dialog").element);
    await wrapper.find(".dialog-close-btn").trigger("click");
    expect(wrapper.find(".path-preview-dialog").exists()).toBe(false);
    wrapper.unmount();
  });

  it("タイトルをタップするとダイアログを閉じる", async () => {
    mockOpenPath({ ok: true, json: async () => ({ content: "127.0.0.1 localhost\n", size: 20 }) });
    const wrapper = mount(PathPreviewDialog, { attachTo: document.body });
    emit("terminal:path", { path: "/etc/hosts", sessionId: "s1" });
    await flushPromises();
    expect(wrapper.find(".path-preview-dialog").exists()).toBe(true);
    await wrapper.find(".dialog-title").trigger("click");
    expect(wrapper.find(".path-preview-dialog").exists()).toBe(false);
    wrapper.unmount();
  });

  it("Download は読み込み中は押せず、押すと open-path/download から取得して保存する", async () => {
    const blob = new Blob(["127.0.0.1 localhost\n"]);
    const auth = mockOpenPath({
      ok: true,
      json: async () => ({ content: "127.0.0.1 localhost\n", size: 20 }),
      blob: async () => blob,
      headers: { get: () => null },
    });
    const createObjectURL = vi.fn(() => "blob:x");
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const wrapper = mount(PathPreviewDialog, { attachTo: document.body });
    try {
      emit("terminal:path", { path: "/etc/hosts", sessionId: "s1" });
      await nextTick();
      const downloadBtn = () => wrapper.findAll(".dialog-buttons > .dialog-btn").find((b) => b.attributes("aria-label") === "Download");
      expect(downloadBtn().attributes("disabled")).toBeDefined();

      await flushPromises();
      expect(downloadBtn().attributes("disabled")).toBeUndefined();
      auth.apiFetch.mockClear();
      await downloadBtn().trigger("click");
      await flushPromises();
      expect(auth.apiFetch).toHaveBeenCalledWith("/terminal/sessions/s1/open-path/download?path=%2Fetc%2Fhosts");
      expect(createObjectURL).toHaveBeenCalledWith(blob);
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
      wrapper.unmount();
    }
  });

  it("取得に失敗したらダイアログを閉じる", async () => {
    mockOpenPath({ ok: false, json: async () => ({ detail: "not found" }) });
    const wrapper = mount(PathPreviewDialog, { attachTo: document.body });
    emit("terminal:path", { path: "/nope", sessionId: "s1" });
    await nextTick();
    expect(wrapper.find(".path-preview-dialog").exists()).toBe(true);
    await flushPromises();
    expect(wrapper.find(".path-preview-dialog").exists()).toBe(false);
    wrapper.unmount();
  });
});

describe("a11y: SplitModeSelector", () => {
  it("分割モード選択に a11y 違反が無い", async () => {
    const wrapper = mount(SplitModeSelector, {
      props: { currentMode: "normal", tabCount: 2 },
      attachTo: document.body,
    });
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

describe("a11y: TerminalSplitDropZones", () => {
  it("分割ドロップゾーンに a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    const wrapper = mount(TerminalSplitDropZones, { attachTo: document.body });
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

describe("a11y: SplitEmptyPane", () => {
  it("空きペイン（タブ選択+分割パターン選択+Add pane+Remove pane）に a11y 違反が無い", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { useLayoutStore } = await import("../../../ui/stores/layout.ts");
    const layoutStore = useLayoutStore();
    layoutStore.splitWithDrop(1, "left", []);
    layoutStore.splitPaneTabIds = [1, "empty:1"];
    const wrapper = mount(SplitEmptyPane, {
      props: { paneIndex: 1 },
      attachTo: document.body,
    });
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

describe("a11y: ApiTokensConfig", () => {
  const openPurpose = async (wrapper, scope) => {
    await wrapper.find(`.api-token-purpose[data-scope="${scope}"] input`).setValue(true);
  };

  function jsonResponse(data) {
    return Promise.resolve({ ok: true, status: 200, json: async () => data });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("トークン一覧・作成直後の raw トークン表示に a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    let created = false;
    vi.stubGlobal("fetch", vi.fn((url, opts = {}) => {
      const method = opts.method || "GET";
      if (url === "/api-tokens" && method === "GET") {
        return jsonResponse(created ? [{ id: "tok_1", name: "ci", scope: "dispatch", last_used: null }] : []);
      }
      if (url === "/api-tokens" && method === "POST") {
        created = true;
        return jsonResponse({ id: "tok_1", name: "ci", scope: "dispatch", last_used: null, token: "raw-secret" });
      }
      return jsonResponse({});
    }));

    const wrapper = mount(ApiTokensConfig, {
      global: { provide: { modalTitle: ref("") } },
      attachTo: document.body,
    });
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);

    // Create 直後（raw トークン表示 + Copy ボタン）も検査する。
    await openPurpose(wrapper, "dispatch");
    await wrapper.find('input.api-token-name').setValue("ci");
    await wrapper.findAll("button").find((b) => b.text() === "Create").trigger("click");
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);

    wrapper.unmount();
  });

  it("direct スコープ選択時の制限入力と direct トークン一覧に a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    vi.stubGlobal("fetch", vi.fn((url, opts = {}) => {
      const method = opts.method || "GET";
      if (url === "/api-tokens" && method === "GET") {
        return jsonResponse([{
          id: "tok_2", name: "cron", scope: "direct", max_per_day: 5,
          allowed_workspaces: ["proj"], expires_at: 4102444800, last_used: null,
        }]);
      }
      if (url === "/workspaces") return jsonResponse([{ name: "proj" }, { name: "other" }]);
      return jsonResponse({});
    }));

    const wrapper = mount(ApiTokensConfig, {
      global: { provide: { modalTitle: ref("") } },
      attachTo: document.body,
    });
    await flushPromises();
    await openPurpose(wrapper, "direct");
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);

    wrapper.unmount();
  });
});

describe("a11y: InfoPillRow", () => {
  it("全ピル表示状態でアクセシブルネーム等に a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    const wrapper = mount(InfoPillRow, {
      props: {
        tab: { id: "t1", sessionId: "s1", workspace: "ws1", label: "ws1" },
        maxWidth: 400,
        isGitRepo: true,
        isDirty: true,
        ahead: 2,
        behind: 1,
        hasPr: true,
        hasAction: true,
        hasDevServer: true,
        hasDocker: true,
        issuesCount: 2,
        dispatchCount: 2,
        tooltips: {
          files: "ws1  ·  Browse files",
          history: "History: feat: something",
          changes: "Changes: 1F +2 -3",
          branch: "Branches: main",
          prs: "GitHub PR #1: feat",
          actions: "GitHub Actions: CI (in_progress)",
          devserver: "Dev Server: http://localhost:23000",
          docker: "Docker: web-1",
          issues: "GitHub Issues: 2 open",
          dispatch: "Dispatch: 2 pending",
        },
      },
      attachTo: document.body,
    });
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

describe("a11y: PillPeek", () => {
  it("peekピル（role=button）に a11y 違反が無い", async () => {
    const wrapper = mount(PillPeek, {
      props: {
        peekingKey: "history",
        iconClass: "mdi-history",
        text: "feat: something",
        tab: { id: "t1" },
        maxWidth: 300,
      },
      attachTo: document.body,
    });
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

describe("a11y: FileBrowser (Loading / Error メッセージ)", () => {
  function jsonResponse(data) {
    return { ok: true, json: async () => data };
  }

  it("読み込み中は role=status、エラー時は role=alert を持つ", async () => {
    setActivePinia(createPinia());
    useWorkspaceStore().selectedWorkspace = "ws1";
    const auth = useAuthStore();
    let resolveList;
    auth.apiFetch = vi.fn((url) => {
      if (String(url).includes("/files?path=")) {
        return new Promise((resolve) => { resolveList = resolve; });
      }
      return Promise.resolve(jsonResponse({}));
    });

    const wrapper = mount(FileBrowser, { attachTo: document.body });

    // ライブリージョンは常時マウントしておく必要がある。v-if で挿入と同時に
    // テキストを入れると、スクリーンリーダーが変化を検知できない場合があるため
    // （マウント直後は空のまま存在していることを確認する）。
    expect(wrapper.find('[role="status"]').exists()).toBe(true);
    expect(wrapper.find('[role="status"]').text()).toBe("");
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);

    wrapper.vm.navigateToPath("subdir");
    await nextTick();

    const loadingEl = wrapper.find('[role="status"]');
    expect(loadingEl.exists()).toBe(true);
    expect(loadingEl.attributes("aria-live")).toBe("polite");
    await expectNoA11yViolations(loadingEl.element);

    resolveList({ ok: false, json: async () => ({ detail: "boom" }) });
    await flushPromises();

    const errorEl = wrapper.find('[role="alert"]');
    expect(errorEl.exists()).toBe(true);
    await expectNoA11yViolations(errorEl.element);

    wrapper.unmount();
  });
});

describe("a11y: SessionSidebar", () => {
  it("セッションサイドバー（ブランチ・エージェント状態付き）に a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    const { useLayoutStore } = await import("../../../ui/stores/layout.ts");
    const { useTerminalStore } = await import("../../../ui/stores/terminal.ts");
    const { useAgentStateStore } = await import("../../../ui/stores/agent-state.ts");
    const layoutStore = useLayoutStore();
    const terminalStore = useTerminalStore();
    layoutStore.isSessionSidebarOpen = true;
    terminalStore.openTabs = [
      { id: 1, sessionId: "s1", workspace: "app", label: "app", wsIcon: null, icon: null },
      { id: 2, sessionId: "s2", workspace: null, label: "bare", wsIcon: null, icon: null },
    ];
    terminalStore.activeTabId = 1;
    useAgentStateStore().agentStates.s1 = "working";
    useAgentStateStore().agentStates.s2 = "blocked";
    useWorkspaceStore().allWorkspaces = [
      { name: "app", branch: "main", clean: false, ahead: 1, behind: 2, changed_files: 1, insertions: 2, deletions: 3 },
    ];
    const wrapper = mount(SessionSidebar, { attachTo: document.body });
    await nextTick();
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
    // isSessionSidebarOpenはlocalStorageへ永続化される（layout.js参照）ため、
    // 他ファイルの初期状態を汚さないよう戻しておく。
    layoutStore.isSessionSidebarOpen = false;
  });
});

describe("a11y: TabBar", () => {
  it("タブバーに tablist / tab / aria-selected がある", async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { useTerminalStore } = await import("../../../ui/stores/terminal.ts");
    const { useAgentStateStore } = await import("../../../ui/stores/agent-state.ts");
    const terminalStore = useTerminalStore();
    const tabs = [
      { id: 1, sessionId: "s1", workspace: null, label: "one", wsIcon: null, icon: null },
      { id: 2, sessionId: "s2", workspace: null, label: "two", wsIcon: null, icon: null },
    ];
    terminalStore.openTabs = tabs;
    terminalStore.activeTabId = 1;
    const cleanup = on("tab:select", ({ tab }) => {
      terminalStore.activeTabId = tab.id;
    });

    const wrapper = mount(TabBar, {
      props: { tabs },
      attachTo: document.body,
    });
    await nextTick();

    const tablist = wrapper.find('[role="tablist"]');
    expect(tablist.exists()).toBe(true);
    const tabsEls = wrapper.findAll('[role="tab"]');
    expect(tabsEls).toHaveLength(2);
    expect(tabsEls[0].attributes("aria-selected")).toBe("true");
    expect(tabsEls[0].attributes("tabindex")).toBe("0");
    expect(tabsEls[1].attributes("aria-selected")).toBe("false");
    expect(tabsEls[1].attributes("tabindex")).toBe("-1");
    await expectNoA11yViolations(wrapper.element);

    await tablist.trigger("keydown", { key: "ArrowRight" });
    await nextTick();
    const movedTabs = wrapper.findAll('[role="tab"]');
    expect(movedTabs[0].attributes("aria-selected")).toBe("false");
    expect(movedTabs[0].attributes("tabindex")).toBe("-1");
    expect(movedTabs[1].attributes("aria-selected")).toBe("true");
    expect(movedTabs[1].attributes("tabindex")).toBe("0");

    cleanup();
    wrapper.unmount();
  });
});

describe("a11y: DisplayConfig", () => {
  function jsonResponse(data) {
    return Promise.resolve({ ok: true, status: 200, json: async () => data });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("Narrow/Wideのタブ位置・Keyboard bar設定に a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    vi.stubGlobal("fetch", vi.fn(() => jsonResponse({})));

    const wrapper = mount(DisplayConfig, {
      global: { provide: { modalTitle: ref("") } },
      attachTo: document.body,
    });
    await nextTick();
    await expectNoA11yViolations(wrapper.element);

    // Info Pillsセクション（サーバ設定のload完了後）も検査する。
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);

    wrapper.unmount();
  });
});

describe("a11y: SessionOpenModal", () => {
  it("Open Sessionオーバーレイ（SessionOpenHome）に a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    const { default: SessionOpenModal } = await import("../../../ui/components/SessionOpenModal.vue");
    const { useSessionOpenNav } = await import("../../../ui/composables/useSessionOpenNav.ts");
    const wrapper = mount(SessionOpenModal, { attachTo: document.body });
    useSessionOpenNav().openView("SessionOpenHome");
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);
    useSessionOpenNav().closeNav();
    wrapper.unmount();
  });
});

describe("a11y: TerminalSettingsModal", () => {
  it("Settingsオーバーレイ（SettingsMenu）に a11y 違反が無い", async () => {
    setActivePinia(createPinia());
    const { default: TerminalSettingsModal } = await import("../../../ui/components/TerminalSettingsModal.vue");
    const { useSettingsNav } = await import("../../../ui/composables/useSettingsNav.ts");
    const wrapper = mount(TerminalSettingsModal, { attachTo: document.body });
    useSettingsNav().openView("SettingsMenu");
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);
    useSettingsNav().closeNav();
    wrapper.unmount();
  });
});

describe("a11y: 設定の編集一覧", () => {
  it.each(["WorkspaceEditList", "JobEditList"])("%s に a11y 違反が無い", async (name) => {
    setActivePinia(createPinia());
    const responses = {
      "/groups": [],
      "/workspaces": [{ name: "alpha", path: "/alpha" }],
      "/common/jobs": { deploy: { label: "Deploy", command: "echo" } },
      "/jobs/workspaces": { alpha: {} },
    };
    vi.stubGlobal("fetch", vi.fn(async (url) => ({ ok: true, status: 200, json: async () => responses[url] ?? [] })));
    const { default: component } = name === "WorkspaceEditList"
      ? await import("../../../ui/components/WorkspaceEditList.vue")
      : await import("../../../ui/components/JobEditList.vue");
    const wrapper = mount(component, { attachTo: document.body, global: { provide: { modalTitle: ref(""), pushView: vi.fn() } } });
    await flushPromises();
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

describe("a11y: DockerPane", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("稼働中と停止中のコンテナ一覧に違反がない", async () => {
    const row = { image: "nginx", ports: "", service: "web", workspace: "ws1" };
    const containers = [
      { ...row, id: "1", name: "web-1", state: "running", status: "Up 2 days", ports: "0.0.0.0:80->80/tcp" },
      { ...row, id: "2", name: "job-1", state: "exited", status: "Exited (1) 3 hours ago" },
    ];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(containers))));
    setActivePinia(createPinia());
    useWorkspaceStore().selectedWorkspace = "ws1";

    const wrapper = mount(DockerPane, { attachTo: document.body });
    await flushPromises();
    expect(wrapper.findAll(".docker-item")).toHaveLength(2);
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });
});

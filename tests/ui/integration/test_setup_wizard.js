// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: 初回設定（SetupWizard）の画面の進み方と、各画面が送る内容 */
import { computed, ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import TerminalSettingsModal from "../../../ui/components/TerminalSettingsModal.vue";
import SetupWizard from "../../../ui/components/SetupWizard.vue";
import { useSettingsNav } from "../../../ui/composables/useSettingsNav.ts";
import { useSetupAutoOpen } from "../../../ui/composables/useSetupAutoOpen.ts";
import { SETUP_STEPS } from "../../../ui/utils/setup-steps.ts";
import { emit, on } from "../../../ui/app-bridge.ts";
import { expectNoA11yViolations } from "../components/axe-helper.js";

const agent = (command, label, extra = {}) =>
  ({ command, label, detected: true, registered: false, default: false, ...extra });

function freshStatus(overrides = {}) {
  return {
    workspaces: { registered: 0 },
    agents: [agent("claude", "Claude Code"), agent("codex", "Codex"), agent("gemini", "Gemini CLI", { detected: false })],
    claude_hooks: { installed: false, settings_path: "/home/u/.claude/settings.json" },
    tailscale: { installed: true, hostname: "h.example.ts.net", serve_url: null, suggested_https_port: 443 },
    ...overrides,
  };
}

/** 指定した画面から始めるための、預けた続き。 */
const at = (step) => ({ setupDraft: { index: SETUP_STEPS.indexOf(step), selectedPaths: [] } });

const REPOSITORIES = {
  repositories: [
    { name: "blog", path: "/home/u/src/blog", registered: false },
    { name: "todo-app", path: "/home/u/src/todo-app", registered: true },
  ],
  skipped_folders: [],
};

describe("SetupWizard", () => {
  /** @type {Record<string, any>} */
  let responses;
  /** @type {{ url: string, body: any }[]} */
  let posts;
  let wrapper;
  let nav;

  beforeEach(() => {
    setActivePinia(createPinia());
    posts = [];
    responses = {
      "GET /setup/status": freshStatus(),
      "GET /setup/repositories": REPOSITORIES,
      "GET /settings/auth": { auth_required: true },
      "GET /workspaces": [],
      "POST /setup/workspaces": { added: ["blog"] },
      "POST /setup/agents": { added: [] },
      "POST /setup/claude-hooks": { changed: true },
      "POST /auth/pairing/start": { id: "pr_1", url: "https://h.example.ts.net/pair/pr_1?t=x", expires_in_sec: 90 },
    };
    vi.stubGlobal("fetch", vi.fn(async (url, opts = {}) => {
      const method = opts.method || "GET";
      if (method === "POST") posts.push({ url, body: JSON.parse(opts.body || "{}") });
      const found = responses[`${method} ${url}`];
      const error = found?.httpStatus;
      return {
        ok: found !== undefined && !error,
        status: error || (found === undefined ? 404 : 200),
        json: async () => (error ? found.body : found ?? { detail: "not found" }),
      };
    }));
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = undefined;
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  async function open(status, state = {}) {
    if (status) responses["GET /setup/status"] = status;
    nav = { modalTitle: ref(""), viewState: computed(() => state), pushView: vi.fn(), popView: vi.fn(), updateViewState: vi.fn() };
    wrapper = mount(SetupWizard, { attachTo: document.body, global: { provide: nav } });
    await flushPromises();
  }

  const footerButton = (label) => wrapper.findAll(".setup-footer button").find((b) => b.text() === label);
  const press = async (label) => {
    await footerButton(label).trigger("click");
    await flushPromises();
  };
  const title = () => wrapper.find(".setup-heading").text();

  it("選んだリポジトリだけを登録し、次の画面へ進む", async () => {
    await open();
    expect(nav.modalTitle.value).toBe("First-time setup");
    expect(title()).toBe("Choose workspaces");
    expect(footerButton("Next")).toBeTruthy();

    const boxes = wrapper.findAll('input[type="checkbox"]');
    expect(boxes[1].attributes("disabled")).toBeDefined();
    await boxes[0].setValue(true);
    await press("Save and continue");

    expect(posts).toEqual([{ url: "/setup/workspaces", body: { paths: ["/home/u/src/blog"] } }]);
    expect(title()).toBe("Choose an agent");
  });

  it("飛ばすと、何も送らずに進む", async () => {
    await open(undefined, at("agents"));
    expect(title()).toBe("Choose an agent");
    await press("Skip");
    expect(title()).toBe("Claude Code hooks");
    await press("Skip");
    expect(title()).toBe("Publish with Tailscale");
    expect(posts).toEqual([]);
  });

  it("claude が無ければ、フックの画面を飛ばす", async () => {
    await open(freshStatus({ agents: [agent("codex", "Codex")] }), at("agents"));
    expect(wrapper.find(".setup-progress").text()).toBe("2 / 4");
    await press("Skip");
    expect(title()).toBe("Publish with Tailscale");
  });

  it("見つかったエージェントを登録し、選んだものを既定にする", async () => {
    await open(undefined, at("agents"));
    expect(wrapper.text()).not.toContain("Gemini CLI");
    await wrapper.find('input[value="codex"]').setValue(true);
    const refreshed = vi.fn();
    const off = on("jobs:refresh", refreshed);
    await press("Save and continue");
    off();
    // 開いたままのサイドバーなどが、ジョブと既定を読み直せるようにする。
    expect(refreshed).toHaveBeenCalledTimes(1);
    expect(posts).toEqual([{ url: "/setup/agents", body: { commands: ["claude", "codex"], default: "codex" } }]);
  });

  it("保存に失敗したら、理由を出して同じ画面に留まる", async () => {
    await open(undefined, at("agents"));
    responses["POST /setup/agents"] = { httpStatus: 400, body: { detail: "Broken config" } };
    const refreshed = vi.fn();
    const off = on("jobs:refresh", refreshed);
    await press("Save and continue");
    off();
    expect(refreshed).not.toHaveBeenCalled();
    expect(title()).toBe("Choose an agent");
    expect(wrapper.find(".form-message.error").text()).toBe("Broken config");
    expect(footerButton("Save and continue").attributes("disabled")).toBeUndefined();
  });

  it("フックは、書き換えるファイルと控えの場所を先に見せる", async () => {
    await open(undefined, at("claudeHooks"));
    expect(wrapper.findAll(".setup-code").map((c) => c.text()))
      .toEqual(["/home/u/.claude/settings.json", "/home/u/.claude/settings.json.bak"]);
    await press("Save and continue");
    expect(posts).toEqual([{ url: "/setup/claude-hooks", body: {} }]);
  });

  describe("Tailscale", () => {
    const atTailscale = (tailscale) => open(freshStatus({
      tailscale: { installed: true, hostname: "h.example.ts.net", serve_url: null, suggested_https_port: 443, ...tailscale },
    }), at("tailscale"));
    const publish = async () => {
      await wrapper.find(".setup-publish").trigger("click");
      await flushPromises();
    };

    it("443 が空いていれば、443 で公開する", async () => {
      await atTailscale({});
      expect(wrapper.text()).not.toContain("used by another app");
      expect(wrapper.find(".setup-code").text()).toBe("https://h.example.ts.net");
      responses["POST /setup/tailscale-serve"] = { status: "published", url: "https://h.example.ts.net" };
      responses["GET /setup/status"].tailscale.serve_url = "https://h.example.ts.net";
      await publish();
      expect(posts).toEqual([{ url: "/setup/tailscale-serve", body: { https_port: 443 } }]);
      expect(wrapper.text()).toContain("any-console is published.");
    });

    it("443 が使用中なら、上書きしないことを伝えて 8443 で公開する", async () => {
      await atTailscale({ suggested_https_port: 8443 });
      expect(wrapper.text()).toContain("Port 443 is used by another app.");
      expect(wrapper.find(".setup-code").text()).toBe("https://h.example.ts.net:8443");
      responses["POST /setup/tailscale-serve"] = { status: "published", url: "https://h.example.ts.net:8443" };
      await publish();
      expect(posts[0].body).toEqual({ https_port: 8443 });
    });

    it.each([
      [{ installed: false }, "Tailscale was not found"],
      [{ hostname: null }, "Tailscale is not connected"],
      [{ suggested_https_port: null }, "Nothing will be replaced"],
    ])("公開できないときは、理由だけを出して進める: %o", async (tailscale, message) => {
      await atTailscale(tailscale);
      expect(wrapper.text()).toContain(message);
      expect(wrapper.find(".setup-publish").exists()).toBe(false);
      expect(footerButton("Next")).toBeTruthy();
    });

    it("HTTPS が未有効なら、有効にするページへのリンクを出す", async () => {
      await atTailscale({});
      responses["POST /setup/tailscale-serve"] = { status: "consent_required", consent_url: "https://login.tailscale.com/f/serve?node=n1" };
      await publish();
      expect(wrapper.find("a.setup-action").attributes("href")).toBe("https://login.tailscale.com/f/serve?node=n1");
      expect(wrapper.find(".setup-publish").exists()).toBe(true);
    });

    it("サーバのエラーを、翻訳した文で出す", async () => {
      await atTailscale({});
      responses["POST /setup/tailscale-serve"] = {
        httpStatus: 409, body: { code: "setup.servePortInUse", params: { port: 443 }, detail: "x" },
      };
      await publish();
      expect(wrapper.find('[role="alert"]').text()).toBe("Port 443 is already used by another Tailscale Serve entry.");
    });
  });

  it("最後の画面は、QR を出しても設定の画面を戻さず、完了で閉じる", async () => {
    await open(undefined, at("phone"));
    expect(title()).toBe("Connect your phone");
    expect(wrapper.find(".pair-qr svg").exists()).toBe(true);
    expect(nav.modalTitle.value).toBe("First-time setup");
    const closed = vi.fn();
    const off = on("modal:close", closed);
    await press("Done");
    off();
    expect(closed).toHaveBeenCalled();
  });

  it("パスの追加画面へ移るとき、選んだ内容を預け、戻ると復元する", async () => {
    await open();
    await wrapper.find('input[type="checkbox"]').setValue(true);
    await wrapper.findAll(".setup-actions button")[0].trigger("click");
    const draft = { index: 0, selectedPaths: ["/home/u/src/blog"] };
    expect(nav.updateViewState).toHaveBeenCalledWith({ setupDraft: draft });
    expect(nav.pushView).toHaveBeenCalledWith("WorkspaceAdd");
    wrapper.unmount();

    await open(freshStatus({ workspaces: { registered: 1 } }), { setupDraft: draft });
    expect(title()).toBe("Choose workspaces");
    expect(wrapper.find('input[type="checkbox"]').element.checked).toBe(true);
  });

  it("状態を読めなければ、再試行できる", async () => {
    responses["GET /setup/status"] = { httpStatus: 500, body: { detail: "x" } };
    await open();
    expect(wrapper.text()).toContain("Could not load the current state.");
    responses["GET /setup/status"] = freshStatus();
    await wrapper.find("button").trigger("click");
    await flushPromises();
    expect(title()).toBe("Choose workspaces");
  });

  it.each(SETUP_STEPS)("画面 %s に a11y の違反が無い", async (step) => {
    await open(undefined, at(step));
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
    await open(undefined, { onlyStep: step });
    await expectNoA11yViolations(wrapper.element);
  });

  describe("スタート画面の一覧から、1画面だけ開いたとき", () => {
    const labels = () => wrapper.findAll(".setup-footer button").map((b) => b.text());

    it("その画面だけを出し、保存すると閉じる", async () => {
      await open(undefined, { onlyStep: "agents" });
      expect(nav.modalTitle.value).toBe("Choose an agent");
      expect(wrapper.find(".setup-head").exists()).toBe(false);
      expect(labels()).toEqual(["Save"]);
      const closed = vi.fn();
      const off = on("modal:close", closed);
      responses["POST /setup/agents"] = { httpStatus: 400, body: { detail: "Broken config" } };
      await press("Save");
      expect(closed).not.toHaveBeenCalled();
      responses["POST /setup/agents"] = { added: [] };
      await press("Save");
      off();
      expect(posts.map((p) => p.url)).toEqual(["/setup/agents", "/setup/agents"]);
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it("保存するものが無ければ、閉じるだけを出す", async () => {
      await open(undefined, { onlyStep: "phone" });
      expect(wrapper.find(".pair-qr svg").exists()).toBe(true);
      expect(labels()).toEqual(["Close"]);
    });

    it("パスの追加画面から戻っても、1画面だけのままにする", async () => {
      await open(undefined, { onlyStep: "workspaces" });
      await wrapper.find('input[type="checkbox"]').setValue(true);
      await wrapper.findAll(".setup-actions button")[0].trigger("click");
      expect(nav.updateViewState).toHaveBeenCalledWith({
        onlyStep: "workspaces", setupDraft: { index: 0, selectedPaths: ["/home/u/src/blog"] },
      });
    });
  });

  describe("ヘッダーの「戻る」", () => {
    const header = () => wrapper.find(".modal-title-wrap");
    const hasBack = () => header().classes().includes("is-clickable");
    const back = async () => {
      await header().trigger("click");
      await flushPromises();
    };

    async function openInSettings(state) {
      wrapper = mount(TerminalSettingsModal, { attachTo: document.body });
      emit("settings:open", { view: "SetupWizard", state });
      await flushPromises();
    }
    afterEach(() => useSettingsNav().closeNav());

    it("1つ前の画面へ戻り、最初の画面では出ない", async () => {
      await openInSettings();
      expect(title()).toBe("Choose workspaces");
      expect(hasBack()).toBe(false);
      await press("Next");
      await press("Skip");
      expect(title()).toBe("Claude Code hooks");
      expect(footerButton("Back")).toBeUndefined();

      expect(hasBack()).toBe(true);
      await back();
      expect(title()).toBe("Choose an agent");
      await back();
      expect(title()).toBe("Choose workspaces");
      expect(hasBack()).toBe(false);
      expect(useSettingsNav().currentView.value).toBe("SetupWizard");
    });

    it("1画面だけ開いたときは出さない", async () => {
      await openInSettings({ onlyStep: "claudeHooks" });
      expect(header().text()).toContain("Claude Code hooks");
      expect(hasBack()).toBe(false);
    });

    it("パスの追加画面からは、同じ画面と選択に戻る", async () => {
      await openInSettings();
      await wrapper.find('input[type="checkbox"]').setValue(true);
      await wrapper.findAll(".setup-actions button")[0].trigger("click");
      await flushPromises();
      expect(useSettingsNav().currentView.value).toBe("WorkspaceAdd");
      expect(hasBack()).toBe(true);
      await back();
      expect(title()).toBe("Choose workspaces");
      expect(wrapper.find('input[type="checkbox"]').element.checked).toBe(true);
      expect(hasBack()).toBe(false);
    });

    it("ほかの設定画面は、今までどおり設定メニューへ戻る", async () => {
      wrapper = mount(TerminalSettingsModal, { attachTo: document.body });
      emit("settings:open", { view: "DisplayConfig" });
      await flushPromises();
      expect(hasBack()).toBe(true);
      await back();
      expect(useSettingsNav().currentView.value).toBe("SettingsMenu");
      expect(hasBack()).toBe(false);
    });
  });

  describe("useSetupAutoOpen", () => {
    let opened;
    let off;
    beforeEach(() => {
      opened = vi.fn();
      off = on("settings:open", opened);
    });
    afterEach(() => {
      off();
      history.replaceState({}, "", "/");
    });

    it("サインイン用リンクから来て、まだ登録が無ければ開く", async () => {
      history.replaceState({}, "", "/?setup=1");
      await useSetupAutoOpen().openIfRequested();
      expect(opened).toHaveBeenCalledWith({ view: "SetupWizard" });
      expect(location.search).toBe("");
    });

    it("すでに使っている人と、普通に開いた人には出さない", async () => {
      await useSetupAutoOpen().openIfRequested();
      responses["GET /setup/status"] = freshStatus({ workspaces: { registered: 2 } });
      history.replaceState({}, "", "/?setup=1");
      await useSetupAutoOpen().openIfRequested();
      expect(opened).not.toHaveBeenCalled();
    });
  });
});

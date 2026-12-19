// @vitest-environment happy-dom
/**
 * WorkspaceAddInline: グループが存在する場合のみGroupセレクトを表示し、
 * 選択したgroup_idを登録リクエストに含めることを確認する。
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { computed, ref } from "vue";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import WorkspaceAddInline from "../../../ui/components/WorkspaceAddInline.vue";
import { useWorkspaceStore } from "../../../ui/stores/workspace.ts";
import { on } from "../../../ui/app-bridge.ts";
import { LS_KEY_LOCALE } from "../../../ui/utils/constants.ts";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";

function jsonResponse(data) {
  return Promise.resolve({ ok: true, status: 200, json: async () => data });
}

// useModalView() が inject するキー一式。実行時は provideModalView() が提供するが、ユニットテストでは最小限を手動 provide する。
function mountOptions() {
  return {
    global: {
      provide: {
        modalTitle: ref(""),
        modalBranch: ref(""),
        viewState: computed(() => ({})),
        pushView: () => {},
        popView: () => {},
        updateViewState: () => {},
      },
    },
  };
}

describe("WorkspaceAddInline", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("IME 変換確定の Enter では登録せず、通常の Enter で登録する", async () => {
    setActivePinia(createPinia());
    const fetchMock = vi.fn((url, opts = {}) => {
      if (opts.method === "POST") return jsonResponse({ status: "ok", name: "myproj" });
      return jsonResponse({ base: "", entries: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const posts = () => fetchMock.mock.calls.filter(([, opts]) => opts?.method === "POST");

    const wrapper = mount(WorkspaceAddInline, mountOptions());
    await flushPromises();
    const input = wrapper.find("input");
    await input.setValue("/tmp/日本語");
    await input.trigger("keydown", { key: "Enter", keyCode: 229 });
    await input.trigger("keydown", { key: "Enter", isComposing: true });
    await flushPromises();
    expect(posts()).toHaveLength(0);

    await input.trigger("keydown", { key: "Enter" });
    await flushPromises();
    expect(posts()).toHaveLength(1);
    wrapper.unmount();
  });

  it("存在しないディレクトリを作れるよう create_directory を送り、作ったらトーストを出す", async () => {
    setActivePinia(createPinia());
    let created = true;
    const bodies = [];
    const fetchMock = vi.fn((url, opts = {}) => {
      if (opts.method === "POST") {
        bodies.push(JSON.parse(opts.body));
        return jsonResponse({ status: "ok", name: "boss", directory_created: created });
      }
      return jsonResponse({ base: "", entries: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const toasts = [];
    const off = on("toast:show", (payload) => toasts.push(payload));

    const wrapper = mount(WorkspaceAddInline, { ...mountOptions(), props: { initialPath: "~/orchestrators/boss" } });
    await flushPromises();
    await wrapper.find("button.ws-add-submit-btn").trigger("click");
    await flushPromises();
    expect(bodies[0].path).toBe("~/orchestrators/boss");
    expect(bodies[0].create_directory).toBe(true);
    // ディレクトリを作ったときだけ、トーストで知らせる。
    expect(toasts.map((t) => t.message)).toEqual(["Created directory ~/orchestrators/boss"]);

    created = false;
    await wrapper.setProps({ initialPath: "~/existing" });
    await wrapper.find(".ws-add-input").setValue("~/existing");
    await wrapper.find("button.ws-add-submit-btn").trigger("click");
    await flushPromises();
    expect(toasts).toHaveLength(1);
    off();
    wrapper.unmount();
  });

  it("日本語を選ぶと、見出し・ボタン・入力エラーが日本語になる", async () => {
    setActivePinia(createPinia());
    vi.stubGlobal("fetch", vi.fn(() => jsonResponse({ base: "", entries: [] })));
    setLocalePreference("ja");
    try {
      const wrapper = mount(WorkspaceAddInline, mountOptions());
      await flushPromises();
      expect(wrapper.text()).toContain("ワークスペースの追加");
      expect(wrapper.find("button.ws-add-submit-btn").text()).toBe("ワークスペースを追加");
      await wrapper.find("button.ws-add-submit-btn").trigger("click");
      await flushPromises();
      expect(wrapper.find(".form-message.error").text()).toBe("パスを入力してください");
      wrapper.unmount();
    } finally {
      setLocalePreference("en");
      localStorage.removeItem(LS_KEY_LOCALE);
    }
  });

  it("グループが無ければGroupセレクトを表示しない", () => {
    setActivePinia(createPinia());
    vi.stubGlobal("fetch", vi.fn(() => jsonResponse({ base: "", entries: [] })));

    const wrapper = mount(WorkspaceAddInline, mountOptions());
    expect(wrapper.find("select").exists()).toBe(false);
    wrapper.unmount();
  });

  it("グループがあればGroupセレクトを表示し、選択したgroup_idを送信する", async () => {
    setActivePinia(createPinia());
    const ws = useWorkspaceStore();
    ws.groups = [{ id: "grp_1", name: "Team A" }];
    const fetchMock = vi.fn((url, opts = {}) => {
      if (opts.method === "POST") {
        return jsonResponse({ status: "ok", name: "myproj" });
      }
      return jsonResponse({ base: "", entries: [] });
    });
    vi.stubGlobal("fetch", fetchMock);

    const wrapper = mount(WorkspaceAddInline, mountOptions());
    const select = wrapper.find("select");
    expect(select.exists()).toBe(true);
    await select.setValue("grp_1");
    await wrapper.find("input.ws-add-input").setValue("/tmp/myproj");
    await wrapper.find(".ws-add-submit-btn").trigger("click");
    await flushPromises();

    const postCall = fetchMock.mock.calls.find(([, opts]) => opts?.method === "POST");
    expect(postCall).toBeTruthy();
    const body = JSON.parse(postCall[1].body);
    expect(body.group_id).toBe("grp_1");
    wrapper.unmount();
  });

  it("グループを選ぶとEdit groupボタンが出て、Add groupボタンは常に出る", async () => {
    setActivePinia(createPinia());
    const ws = useWorkspaceStore();
    ws.groups = [{ id: "grp_1", name: "Team A" }];
    vi.stubGlobal("fetch", vi.fn(() => jsonResponse({ base: "", entries: [] })));

    const wrapper = mount(WorkspaceAddInline, mountOptions());
    expect(wrapper.find('[aria-label="Add group"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="Edit group"]').exists()).toBe(false);

    await wrapper.find("select").setValue("grp_1");
    expect(wrapper.find('[aria-label="Edit group"]').exists()).toBe(true);

    ws.groups = [];
    await flushPromises();
    expect(wrapper.find('[aria-label="Edit group"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

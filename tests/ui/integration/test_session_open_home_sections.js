// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { ref } from "vue";

async function mountSessionOpenHome() {
  vi.resetModules();
  setActivePinia(createPinia());
  const { useWorkspaceStore } = await import("../../../ui/stores/workspace.ts");
  const store = useWorkspaceStore();
  await Promise.all([store.fetchGroups(), store.fetchWorkspaces()]);
  const { default: SessionOpenHome } = await import("../../../ui/components/SessionOpenHome.vue");
  const wrapper = mount(SessionOpenHome, { global: { provide: { modalTitle: ref(""), pushView: vi.fn() } } });
  await flushPromises();
  return wrapper;
}


const sectionTitles = (wrapper) => wrapper.findAll(".open-session-content > .settings-category-head .settings-category-title").map((t) => t.text());

describe("SessionOpenHome: タブ無しのカテゴリセクション", () => {
  beforeEach(() => {
    const responses = {
      "/groups": [],
      "/workspaces": [{ name: "alpha", path: "/alpha" }, { name: "empty", path: "/empty" }],
      "/common/jobs": { deploy: { label: "Deploy", command: "echo deploy", default: true } },
      "/jobs/workspaces": {
        alpha: {
          build: { label: "Build", command: "make" },
          shared: { label: "Shared", command: "echo", common: true },
        },
      },
    };
    vi.stubGlobal("fetch", vi.fn(async (url) => ({ ok: true, status: 200, json: async () => responses[url] ?? [] })));
    localStorage.clear();
  });

  it("タブは無く、Sessions / Workspace のセクションを順に1つのリストへ並べる", async () => {
    const wrapper = await mountSessionOpenHome();
    expect(wrapper.findAll("[role=tab]")).toHaveLength(0);
    expect(sectionTitles(wrapper)).toEqual(["Sessions", "Workspace"]);
  });

  it("Workspace セクションは一覧だけを出し、追加・編集のボタンは置かない", async () => {
    const wrapper = await mountSessionOpenHome();
    expect(wrapper.find(".terminal-ws-list").exists()).toBe(true);
    expect(wrapper.find('[aria-label="Add workspace"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="Add group"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="Edit workspace"]').exists()).toBe(false);
  });

  it("Sessions セクションに New terminal ボタンを出す", async () => {
    const wrapper = await mountSessionOpenHome();
    expect(wrapper.findAll('[aria-label="New terminal"]')).toHaveLength(1);
    expect(wrapper.text()).toContain("No detached sessions");
  });

  it("セクション見出しをタップすると中身を開閉し、状態を localStorage に保存する", async () => {
    const wrapper = await mountSessionOpenHome();
    const head = wrapper.findAll(".open-session-section-toggle").find((h) => h.text() === "Workspace");
    const body = () => wrapper.find(".terminal-ws-list").element.parentElement;
    expect(head.attributes("aria-expanded")).toBe("true");
    expect(body().style.display).not.toBe("none");

    await head.trigger("click");
    expect(head.attributes("aria-expanded")).toBe("false");
    expect(body().style.display).toBe("none");
    expect(JSON.parse(localStorage.getItem("any_console_collapsed_workspace_groups"))).toContain("section:workspace");

    await head.trigger("click");
    expect(head.attributes("aria-expanded")).toBe("true");
    expect(body().style.display).not.toBe("none");
  });

  it("ワークスペースが無いときだけ Add workspace ボタンを出し、追加画面を開く", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })));
    vi.resetModules();
    setActivePinia(createPinia());
    const { default: SessionOpenHome } = await import("../../../ui/components/SessionOpenHome.vue");
    const pushView = vi.fn();
    const wrapper = mount(SessionOpenHome, { global: { provide: { modalTitle: ref(""), pushView } } });
    await flushPromises();

    await wrapper.findAll("button").find((b) => b.text() === "Add workspace").trigger("click");
    expect(pushView).toHaveBeenCalledWith("WorkspaceAdd");
  });

  it("ワークスペースがあれば Add workspace ボタンを出さない", async () => {
    const wrapper = await mountSessionOpenHome();
    expect(wrapper.findAll("button").filter((b) => b.text() === "Add workspace")).toHaveLength(0);
  });
});

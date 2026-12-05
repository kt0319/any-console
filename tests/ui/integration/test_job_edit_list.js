// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { ref } from "vue";

async function mountJobEditList(commonJobs) {
  vi.resetModules();
  setActivePinia(createPinia());
  const responses = {
    "/groups": [],
    "/workspaces": [{ name: "alpha", path: "/alpha" }, { name: "empty", path: "/empty" }],
    "/common/jobs": commonJobs,
    "/jobs/workspaces": {
      alpha: {
        build: { label: "Build", command: "make" },
        shared: { label: "Shared", command: "echo", common: true },
      },
    },
  };
  vi.stubGlobal("fetch", vi.fn(async (url) => ({ ok: true, status: 200, json: async () => responses[url] ?? [] })));
  const { useWorkspaceStore } = await import("../../../ui/stores/workspace.ts");
  await useWorkspaceStore().fetchWorkspaces();
  const { default: JobEditList } = await import("../../../ui/components/JobEditList.vue");
  const pushView = vi.fn();
  const modalTitle = ref("");
  const wrapper = mount(JobEditList, { global: { provide: { modalTitle, pushView } } });
  await flushPromises();
  return { wrapper, pushView, modalTitle };
}

const badges = (wrapper) => wrapper.findAll(".job-item-row")
  .filter((r) => r.find(".job-default-badge").exists())
  .map((r) => r.find(".job-item-label").text());

describe("JobEditList", () => {
  beforeEach(() => localStorage.clear());

  it("Global・ワークスペース固有のジョブを並べ、実行ボタンも編集ボタンも出さない", async () => {
    const { wrapper, modalTitle } = await mountJobEditList({ deploy: { label: "Deploy", command: "echo deploy", default: true } });
    expect(modalTitle.value).toBe("Edit Jobs");
    expect(wrapper.findAll(".ws-group-title").map((h) => h.text())).toEqual(["Global", "alpha"]);
    expect(wrapper.find(".ws-group-header .mdi-earth").exists()).toBe(true);
    expect(wrapper.findAll(".job-item-label").map((l) => l.text())).toEqual(["Terminal", "Deploy", "Build"]);
    expect(wrapper.findAll('[aria-label="Edit"]')).toHaveLength(0);
    expect(wrapper.findAll('[aria-label^="Run "]')).toHaveLength(0);
  });

  it("ジョブの行を押すと編集画面を開き、組み込みの Terminal は開かない", async () => {
    const { wrapper, pushView } = await mountJobEditList({});
    const item = (label) => wrapper.findAll(".job-item").find((i) => i.text().includes(label));
    await item("Terminal").trigger("click");
    expect(pushView).not.toHaveBeenCalled();
    await item("Build").trigger("click");
    expect(pushView).toHaveBeenCalledWith("JobConfig", expect.objectContaining({ workspaceName: "alpha", jobEntry: expect.objectContaining({ name: "build" }) }));
  });

  it("Add job で共通ジョブの追加画面を開く", async () => {
    const { wrapper, pushView } = await mountJobEditList({});
    await wrapper.findAll("button").find((b) => b.text() === "Add job").trigger("click");
    expect(pushView).toHaveBeenCalledWith("JobConfig", expect.objectContaining({ isCommon: true, jobEntry: null }));
  });

  it("デフォルトジョブが無いときだけ Terminal に default バッジを付ける", async () => {
    const none = await mountJobEditList({ deploy: { label: "Deploy", command: "echo deploy" } });
    expect(badges(none.wrapper)).toEqual(["Terminal"]);
    const some = await mountJobEditList({ deploy: { label: "Deploy", command: "echo deploy", default: true } });
    expect(badges(some.wrapper)).toEqual(["Deploy"]);
  });

  it("ワークスペース見出しをタップすると、そのジョブ行を開閉して状態を保存する", async () => {
    const { wrapper } = await mountJobEditList({});
    const toggle = wrapper.findAll(".ws-group-toggle").find((t) => t.text() === "alpha");
    const buildRow = () => wrapper.findAll(".job-item-row").find((r) => r.text().includes("Build"));
    expect(buildRow().element.style.display).not.toBe("none");

    await toggle.trigger("click");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(buildRow().element.style.display).toBe("none");
    expect(JSON.parse(localStorage.getItem("any_console_collapsed_workspace_groups"))).toContain("job:alpha");
  });
});

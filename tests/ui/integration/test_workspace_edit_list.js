// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { ref } from "vue";

describe("WorkspaceEditList", () => {
  beforeEach(() => {
    const responses = {
      "/groups": [{ id: "g1", name: "Group One" }],
      "/workspaces": [{ name: "solo", path: "/solo" }, { name: "member", path: "/member", group_id: "g1" }],
    };
    vi.stubGlobal("fetch", vi.fn(async (url) => ({ ok: true, status: 200, json: async () => responses[url] ?? [] })));
    localStorage.setItem("any_console_collapsed_workspace_groups", JSON.stringify(["g1"]));
    setActivePinia(createPinia());
  });

  it("グループ外・グループ内を折りたたみ状態に関係なく並べ、タップで編集画面を開く", async () => {
    const { default: WorkspaceEditList } = await import("../../../ui/components/WorkspaceEditList.vue");
    const pushView = vi.fn();
    const modalTitle = ref("");
    const wrapper = mount(WorkspaceEditList, { global: { provide: { modalTitle, pushView } } });
    await flushPromises();

    expect(modalTitle.value).toBe("Edit Workspaces");
    expect(wrapper.findAll(".ws-group-title").map((h) => h.text())).toEqual(["Group One"]);
    expect(wrapper.findAll(".edit-workspace-name").map((n) => n.text())).toEqual(["solo", "member"]);

    await wrapper.findAll("button").find((b) => b.text() === "Add workspace").trigger("click");
    expect(pushView).toHaveBeenCalledWith("WorkspaceAdd");

    await wrapper.findAll(".edit-workspace-row")[1].trigger("click");
    expect(pushView).toHaveBeenCalledWith("WorkspaceEdit", { workspace: expect.objectContaining({ name: "member" }) });
  });
});

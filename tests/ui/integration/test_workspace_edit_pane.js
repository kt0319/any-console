// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: WorkspaceEditPane（Save 後に前の画面へ戻りトーストを出す） */
import { ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

const toastSuccess = vi.fn();
vi.mock("../../../ui/composables/useToast.ts", () => ({
  useToast: () => ({ success: toastSuccess, info: vi.fn(), error: vi.fn() }),
}));

import WorkspaceEditPane from "../../../ui/components/WorkspaceEditPane.vue";

describe("WorkspaceEditPane: Save", () => {
  const workspace = { id: "w1", name: "ws1", path: "/tmp/ws1", icon: "", icon_color: "", group_id: null };
  const popView = vi.fn();

  function stubFetch(putStatus) {
    vi.stubGlobal("fetch", vi.fn((url, opts = {}) => {
      const method = opts.method || "GET";
      const status = method === "PUT" ? putStatus : 200;
      const body = method === "PUT" && putStatus >= 400 ? { detail: "save failed" } : (url.includes("workspaces") ? { workspaces: [workspace] } : {});
      return Promise.resolve({ ok: status < 400, status, json: async () => body });
    }));
  }

  function mountPane() {
    return mount(WorkspaceEditPane, {
      attachTo: document.body,
      global: {
        stubs: { WorkspaceGroupField: true },
        provide: {
          modalTitle: ref(""),
          modalBranch: ref(""),
          viewState: ref({ workspace: { ...workspace } }),
          pushView: () => {},
          popView,
          updateViewState: () => {},
        },
      },
    });
  }

  beforeEach(() => {
    setActivePinia(createPinia());
    popView.mockClear();
    toastSuccess.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("保存に成功すると前の画面へ戻り、トーストを出す", async () => {
    stubFetch(200);
    const wrapper = mountPane();
    await wrapper.find("input[type=text]").setValue("renamed");
    await wrapper.find("button.primary").trigger("click");
    await flushPromises();
    expect(popView).toHaveBeenCalledTimes(1);
    expect(toastSuccess).toHaveBeenCalledWith('Saved "renamed"');
  });

  it("保存に失敗すると画面に残り、トーストを出さない", async () => {
    stubFetch(400);
    const wrapper = mountPane();
    await wrapper.find("input[type=text]").setValue("renamed");
    await wrapper.find("button.primary").trigger("click");
    await flushPromises();
    expect(popView).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("save failed");
  });

  it("「動いたらサイドバーに出す」は、既定でチェックされ、外すとその場で sidebar_hidden を保存する", async () => {
    stubFetch(200);
    const wrapper = mountPane();
    const box = wrapper.find('input[type="checkbox"]');
    expect(box.element.checked).toBe(true);
    await box.setValue(false);
    await flushPromises();
    const put = vi.mocked(fetch).mock.calls.find(([, opts]) => opts?.method === "PUT");
    expect(JSON.parse(put[1].body).sidebar_hidden).toBe(true);
    expect(wrapper.find('input[type="checkbox"]').element.checked).toBe(false);
    expect(popView).not.toHaveBeenCalled();
  });

  it("保存済みで「出さない」のワークスペースは、チェックが外れて開く", async () => {
    stubFetch(200);
    const wrapper = mount(WorkspaceEditPane, {
      attachTo: document.body,
      global: {
        stubs: { WorkspaceGroupField: true },
        provide: {
          modalTitle: ref(""), modalBranch: ref(""),
          viewState: ref({ workspace: { ...workspace, sidebar_hidden: true } }),
          pushView: () => {}, popView, updateViewState: () => {},
        },
      },
    });
    expect(wrapper.find('input[type="checkbox"]').element.checked).toBe(false);
  });
});

// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: JobConfig（Save 後に前の画面へ戻りトーストを出す） */
import { ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";

const toastSuccess = vi.fn();
vi.mock("../../../ui/composables/useToast.ts", () => ({
  useToast: () => ({ success: toastSuccess, info: vi.fn(), error: vi.fn() }),
}));

import JobConfig from "../../../ui/components/JobConfig.vue";

describe("JobConfig: Save", () => {
  const popView = vi.fn();

  function stubFetch(status) {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: status < 400,
      status,
      json: async () => (status >= 400 ? { detail: "save failed" } : {}),
    })));
  }

  function mountConfig() {
    return mount(JobConfig, {
      attachTo: document.body,
      global: {
        provide: {
          modalTitle: ref(""),
          modalBranch: ref(""),
          viewState: ref({ isCommon: true }),
          pushView: () => {},
          popView,
          updateViewState: () => {},
        },
      },
    });
  }

  async function fillAndSave(wrapper) {
    await wrapper.find("input[placeholder='Display name']").setValue("Deploy");
    await wrapper.find("textarea.job-command-input").setValue("echo deploy");
    await wrapper.find("button.primary").trigger("click");
    await flushPromises();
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

  it("保存に成功すると前の画面へ戻り、ジョブ名つきのトーストを出す", async () => {
    stubFetch(200);
    await fillAndSave(mountConfig());
    expect(popView).toHaveBeenCalledWith(true);
    expect(toastSuccess).toHaveBeenCalledWith('Saved "Deploy"');
  });

  it("保存に失敗すると画面に残り、トーストを出さない", async () => {
    stubFetch(400);
    const wrapper = mountConfig();
    await fillAndSave(wrapper);
    expect(popView).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain("save failed");
  });
});

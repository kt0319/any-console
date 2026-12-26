// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { useWorkspaceStore } from "../../../ui/stores/workspace.ts";
import FileBrowser from "../../../ui/components/FileBrowser.vue";

const apiGet = vi.fn(async () => ({ ok: true, data: { entries: [] } }));
vi.mock("../../../ui/composables/useApi.ts", () => ({
  useApi: () => ({ apiGet, apiPost: vi.fn(), apiPut: vi.fn(), apiDelete: vi.fn() }),
}));

const parentRow = (wrapper) => wrapper.findAll(".file-browser-item").find((row) => row.find(".file-browser-item-name").text() === "..");

describe("FileBrowser の親ディレクトリ行", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useWorkspaceStore().selectedWorkspace = "ws";
    apiGet.mockClear();
  });

  it("ルートでは出さない", async () => {
    const wrapper = mount(FileBrowser);
    await wrapper.vm.load();
    await flushPromises();
    expect(parentRow(wrapper)).toBeUndefined();
    wrapper.unmount();
  });

  it("サブフォルダでは空でも出し、押すと1つ上へ移る", async () => {
    const wrapper = mount(FileBrowser);
    await wrapper.vm.navigateToPath("a/b");
    await flushPromises();

    await parentRow(wrapper).trigger("click");
    await flushPromises();
    expect(apiGet.mock.calls.at(-1)[0]).toContain("path=a");
    expect(apiGet.mock.calls.at(-1)[0]).not.toContain("b");

    await parentRow(wrapper).trigger("click");
    await flushPromises();
    expect(parentRow(wrapper)).toBeUndefined();
    wrapper.unmount();
  });
});

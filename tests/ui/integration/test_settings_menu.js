// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: SettingsMenu の Preview Server の On / Off は「Enable preview server」の設定に従う */
import { ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import SettingsMenu from "../../../ui/components/SettingsMenu.vue";
import { EP_SETTINGS_PREVIEW } from "../../../ui/utils/endpoints.ts";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";

describe("SettingsMenu: Preview Server のバッジ", () => {
  function stubFetch(preview) {
    vi.stubGlobal("fetch", vi.fn(async (url) => ({
      ok: true,
      status: 200,
      json: async () => (url === EP_SETTINGS_PREVIEW ? preview : {}),
    })));
  }

  async function previewBadge() {
    const wrapper = mount(SettingsMenu, {
      attachTo: document.body,
      global: { provide: { modalTitle: ref(""), modalBranch: ref(""), pushView: () => {}, popView: () => {}, updateViewState: () => {} } },
    });
    await flushPromises();
    const item = wrapper.findAll("button").find((b) => /Preview Server|プレビューサーバ/.test(b.text()));
    const badge = item.find(".settings-state-dot");
    const result = { text: badge.attributes("aria-label"), on: badge.classes().includes("settings-state-dot-on") };
    wrapper.unmount();
    return result;
  }

  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("有効なら On", async () => {
    stubFetch({ enabled: true, https: false });
    expect(await previewBadge()).toEqual({ text: "On", on: true });
  });

  it("無効なら、HTTPS が有効でも Off", async () => {
    stubFetch({ enabled: false, https: true });
    expect(await previewBadge()).toEqual({ text: "Off", on: false });
  });

  it("日本語では、読み上げ用のラベルが「有効」「無効」になる", async () => {
    setLocalePreference("ja");
    try {
      stubFetch({ enabled: true, https: false });
      expect(await previewBadge()).toEqual({ text: "有効", on: true });
    } finally {
      setLocalePreference("en");
    }
  });
});

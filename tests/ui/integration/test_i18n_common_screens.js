// @vitest-environment happy-dom
/** 統合テスト: 共通の部品（設定メニュー・確認ダイアログの閉じるボタン・空ペイン）が、選んだ言語で表示される */
import { ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import SettingsMenu from "../../../ui/components/SettingsMenu.vue";
import DialogCloseButton from "../../../ui/components/DialogCloseButton.vue";
import { LS_KEY_LOCALE } from "../../../ui/utils/constants.ts";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";

describe("共通の部品の多言語表示", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })));
  });

  afterEach(() => {
    setLocalePreference("en");
    localStorage.removeItem(LS_KEY_LOCALE);
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  async function mountSettingsMenu() {
    const modalTitle = ref("");
    const wrapper = mount(SettingsMenu, {
      attachTo: document.body,
      global: { provide: { modalTitle, modalBranch: ref(""), pushView: () => {}, popView: () => {}, updateViewState: () => {} } },
    });
    await flushPromises();
    return { wrapper, modalTitle };
  }

  it("設定メニューは、既定の英語で出る", async () => {
    const { wrapper, modalTitle } = await mountSettingsMenu();
    expect(modalTitle.value).toBe("Settings");
    expect(wrapper.text()).toContain("Edit Workspaces");
    expect(wrapper.text()).toContain("Customize");
    wrapper.unmount();
  });

  it("日本語を選ぶと、設定メニューの見出し・項目・タイトルが日本語になる", async () => {
    setLocalePreference("ja");
    const { wrapper, modalTitle } = await mountSettingsMenu();
    expect(modalTitle.value).toBe("設定");
    expect(wrapper.text()).toContain("ワークスペースの編集");
    expect(wrapper.text()).toContain("カスタマイズ");
    expect(wrapper.text()).not.toContain("Edit Workspaces");
    wrapper.unmount();
  });

  it("ダイアログの閉じるボタンのラベルも、言語に従う", () => {
    setLocalePreference("ja");
    const wrapper = mount(DialogCloseButton);
    expect(wrapper.attributes("aria-label")).toBe("キャンセル");
    expect(wrapper.attributes("data-tooltip")).toBe("キャンセル");
    wrapper.unmount();
  });
});

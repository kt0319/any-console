// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: AuthConfig（認証の設定の保存） */
import { ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import AuthConfig from "../../../ui/components/AuthConfig.vue";
import { expectNoA11yViolations } from "../components/axe-helper.js";
import { useConfirm } from "../../../ui/composables/useConfirm.ts";
import { EP_SETTINGS_AUTH } from "../../../ui/utils/endpoints.ts";

describe("AuthConfig", () => {
  function jsonResponse(data, status = 200) {
    return Promise.resolve({ ok: status < 400, status, json: async () => data });
  }

  function stubFetch(putResponse) {
    vi.stubGlobal("fetch", vi.fn((url, opts = {}) => {
      if (url === EP_SETTINGS_AUTH && opts.method === "PUT") return putResponse();
      if (url === EP_SETTINGS_AUTH) return jsonResponse({ auth_required: true });
      return jsonResponse([]);
    }));
  }

  const notSaved = () => jsonResponse({
    detail: "Nothing was changed: data/auth.json could not be updated (disk full)",
    code: "auth.fileNotSaved",
    params: { reason: "disk full" },
  }, 500);

  async function mountConfig() {
    const wrapper = mount(AuthConfig, { attachTo: document.body, global: { provide: { modalTitle: ref(""), pushView: () => {} } } });
    await flushPromises();
    return wrapper;
  }

  async function save(wrapper) {
    await wrapper.find(".auth-save-btn").trigger("click");
    await flushPromises();
    useConfirm().onOk();
    await flushPromises();
  }

  const requireAuth = (wrapper) => /** @type {HTMLInputElement} */ (wrapper.find("input[type=checkbox]").element);

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("トークンを保存できなければ、成功と出さずに理由を出し、入力を残す", async () => {
    stubFetch(notSaved);
    const wrapper = await mountConfig();
    await wrapper.find(".security-token-input").setValue("new-token");
    await save(wrapper);
    const message = wrapper.find(".form-message");
    expect(message.classes()).toContain("error");
    expect(message.text()).toContain("Nothing was changed");
    expect(message.text()).toContain("disk full");
    expect(/** @type {HTMLInputElement} */ (wrapper.find(".security-token-input").element).value).toBe("new-token");
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });

  it("a11y: 認証の設定の画面に違反がない", async () => {
    stubFetch(notSaved);
    const wrapper = await mountConfig();
    await expectNoA11yViolations(wrapper.element);
    wrapper.unmount();
  });

  it("認証を無効にできなければ、チェックを有効に戻す", async () => {
    stubFetch(notSaved);
    const wrapper = await mountConfig();
    await wrapper.find("input[type=checkbox]").setValue(false);
    await save(wrapper);
    expect(requireAuth(wrapper).checked).toBe(true);
    expect(wrapper.find(".form-message").classes()).toContain("error");
    wrapper.unmount();
  });

  it("保存できれば、成功と出す", async () => {
    stubFetch(() => jsonResponse({ auth_required: false }));
    const wrapper = await mountConfig();
    await wrapper.find("input[type=checkbox]").setValue(false);
    await save(wrapper);
    expect(requireAuth(wrapper).checked).toBe(false);
    expect(wrapper.find(".form-message").classes()).toContain("success");
    wrapper.unmount();
  });
});

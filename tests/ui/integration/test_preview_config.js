// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: PreviewConfig（プレビュー proxy の HTTP / HTTPS 選択） */
import { ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import PreviewConfig from "../../../ui/components/PreviewConfig.vue";
import { EP_SETTINGS_PREVIEW, EP_SYSTEM_INFO } from "../../../ui/utils/endpoints.ts";

describe("PreviewConfig", () => {
  /** @type {import("vitest").Mock} */
  let fetchMock;

  function jsonResponse(data, status = 200) {
    return Promise.resolve({ ok: status < 400, status, json: async () => data });
  }

  function stubFetch({ https, certificate, enabled = true, putStatus = 200, cert = null }) {
    fetchMock = vi.fn((url, opts = {}) => {
      const method = opts.method || "GET";
      if (url === EP_SETTINGS_PREVIEW && method === "GET") return jsonResponse({ enabled, https });
      if (url === EP_SETTINGS_PREVIEW && method === "PUT") return jsonResponse({ status: "ok" }, putStatus);
      if (url === EP_SYSTEM_INFO) return jsonResponse({ preview_https: certificate, preview_cert: cert });
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
  }

  function mountConfig() {
    return mount(PreviewConfig, {
      attachTo: document.body,
      global: { provide: { modalTitle: ref(""), modalBranch: ref(""), pushView: () => {}, popView: () => {} } },
    });
  }

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  const radio = (wrapper, value) => wrapper.find(`input[type=radio][value=${value}]`);

  const enableBox = (wrapper) => wrapper.find("input[type=checkbox]");

  it("先頭の Enable preview server に保存済みの状態を反映する", async () => {
    stubFetch({ https: true, certificate: true, enabled: false });
    const wrapper = mountConfig();
    await flushPromises();
    expect(wrapper.find(".settings-item-label").text()).toBe("Enable preview server");
    expect(enableBox(wrapper).element.checked).toBe(false);
    wrapper.unmount();
  });

  it("無効の間は HTTP / HTTPS を選べない", async () => {
    stubFetch({ https: true, certificate: true, enabled: false });
    const wrapper = mountConfig();
    await flushPromises();
    expect(radio(wrapper, "http").element.disabled).toBe(true);
    expect(radio(wrapper, "https").element.disabled).toBe(true);
    wrapper.unmount();
  });

  it("Enable を切り替えると enabled だけを PUT し、失敗したら戻す", async () => {
    stubFetch({ https: true, certificate: true });
    const wrapper = mountConfig();
    await flushPromises();
    enableBox(wrapper).element.checked = false;
    await enableBox(wrapper).trigger("change");
    await flushPromises();
    const put = fetchMock.mock.calls.find(([, opts]) => opts?.method === "PUT");
    expect(JSON.parse(put[1].body)).toEqual({ enabled: false });
    expect(radio(wrapper, "http").element.disabled).toBe(true);
    wrapper.unmount();

    stubFetch({ https: true, certificate: true, putStatus: 500 });
    const failing = mountConfig();
    await flushPromises();
    enableBox(failing).element.checked = false;
    await enableBox(failing).trigger("change");
    await flushPromises();
    expect(enableBox(failing).element.checked).toBe(true);
    failing.unmount();
  });

  it("証明書のホスト名と有効期限を表示する", async () => {
    const expiresAt = Date.UTC(2099, 5, 15, 12) / 1000;
    stubFetch({ https: true, certificate: true, cert: { hostname: "mini.example.ts.net", expires_at: expiresAt, restart_required: false } });
    const wrapper = mountConfig();
    await flushPromises();
    expect(wrapper.find(".preview-cert").text()).toBe("Certificate: mini.example.ts.net · expires 2099-06-15");
    expect(wrapper.find(".preview-cert-restart").exists()).toBe(false);
    wrapper.unmount();
  });

  it("期限切れの証明書は expired と表示する", async () => {
    stubFetch({ https: true, certificate: true, cert: { hostname: "mini.example.ts.net", expires_at: Date.UTC(2020, 0, 2, 12) / 1000, restart_required: false } });
    const wrapper = mountConfig();
    await flushPromises();
    expect(wrapper.find(".preview-cert").text()).toContain("expired 2020-01-02");
    wrapper.unmount();
  });

  it("サーバが未読み込みの証明書がある時は再起動を促す", async () => {
    stubFetch({ https: true, certificate: true, cert: { hostname: "mini.example.ts.net", expires_at: Date.UTC(2099, 0, 1, 12) / 1000, restart_required: true } });
    const wrapper = mountConfig();
    await flushPromises();
    expect(wrapper.find(".preview-cert-restart").text()).toContain("Restart");
    wrapper.unmount();
  });

  it("証明書が無い時は証明書の行を出さない", async () => {
    stubFetch({ https: true, certificate: false });
    const wrapper = mountConfig();
    await flushPromises();
    expect(wrapper.find(".preview-cert").exists()).toBe(false);
    wrapper.unmount();
  });

  it("保存済みの設定をラジオに反映する", async () => {
    stubFetch({ https: false, certificate: true });
    const wrapper = mountConfig();
    await flushPromises();
    expect(radio(wrapper, "http").element.checked).toBe(true);
    expect(radio(wrapper, "https").element.checked).toBe(false);
    wrapper.unmount();

    stubFetch({ https: true, certificate: true });
    const https = mountConfig();
    await flushPromises();
    expect(radio(https, "https").element.checked).toBe(true);
    https.unmount();
  });

  it("証明書が無いと HTTPS を無効にし、HTTPS 設定でも HTTP を選択済みにして案内を出す", async () => {
    stubFetch({ https: true, certificate: false });
    const wrapper = mountConfig();
    await flushPromises();
    expect(radio(wrapper, "https").element.disabled).toBe(true);
    expect(radio(wrapper, "http").element.disabled).toBe(false);
    expect(radio(wrapper, "http").element.checked).toBe(true);
    expect(wrapper.text()).toContain("./any-console https-setup");
    wrapper.unmount();
  });

  it("証明書があれば HTTPS を選べ、案内は出さない", async () => {
    stubFetch({ https: false, certificate: true });
    const wrapper = mountConfig();
    await flushPromises();
    expect(radio(wrapper, "https").element.disabled).toBe(false);
    expect(wrapper.text()).not.toContain("./any-console https-setup");
    wrapper.unmount();
  });

  it("選択を切り替えると PUT で保存する", async () => {
    stubFetch({ https: true, certificate: true });
    const wrapper = mountConfig();
    await flushPromises();
    await radio(wrapper, "http").setValue();
    await flushPromises();
    const put = fetchMock.mock.calls.find(([, opts]) => opts?.method === "PUT");
    expect(JSON.parse(put[1].body)).toEqual({ https: false });
    expect(radio(wrapper, "http").element.checked).toBe(true);
    wrapper.unmount();
  });

  it("保存に失敗したら選択を元に戻す", async () => {
    stubFetch({ https: true, certificate: true, putStatus: 500 });
    const wrapper = mountConfig();
    await flushPromises();
    await radio(wrapper, "http").setValue();
    await flushPromises();
    expect(radio(wrapper, "https").element.checked).toBe(true);
    expect(radio(wrapper, "http").element.checked).toBe(false);
    wrapper.unmount();
  });
});

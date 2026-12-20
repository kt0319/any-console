// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: ApiTokensConfig（API トークン） */
import { ref } from "vue";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { useConfirm } from "../../../ui/composables/useConfirm.ts";
import ApiTokensConfig from "../../../ui/components/ApiTokensConfig.vue";
import { EP_API_TOKENS, EP_SETTINGS_AUTH } from "../../../ui/utils/endpoints.ts";
import { setLocalePreference } from "../../../ui/utils/i18n.ts";


describe("ApiTokensConfig", () => {
  const pickWorkspaces = async (wrapper, indexes) => {
    await wrapper.find(".api-token-workspaces-btn").trigger("click");
    const boxes = wrapper.findAll('.token-workspaces-dialog input[type="checkbox"]');
    for (const i of indexes) await boxes[i].setValue(true);
    await wrapper.find(".token-workspaces-dialog .dialog-btn-ok").trigger("click");
  };
  const openPurpose = async (wrapper, scope) => {
    await wrapper.find(`.api-token-purpose[data-scope="${scope}"] input`).setValue(true);
  };

  /** @type {import("vitest").Mock} */
  let fetchMock;

  function jsonResponse(data, status = 200) {
    return Promise.resolve({ ok: status < 400, status, json: async () => data });
  }

  function stubFetch(handlers) {
    fetchMock = vi.fn((url, opts = {}) => {
      const method = opts.method || "GET";
      for (const [matchUrl, matchMethod, respond] of handlers) {
        if (url === matchUrl && method === matchMethod) return respond();
      }
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
  }

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    setLocalePreference("en");
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("日本語では、用途・見出し・一覧の補足が日本語で表示される", async () => {
    setLocalePreference("ja");
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([
        { id: "tok_1", name: "github-actions", scope: "dispatch", last_used: null },
      ])],
    ]);

    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();

    expect(wrapper.text()).toContain("新しいトークン");
    expect(wrapper.text()).toContain("現在のトークン");
    expect(wrapper.find(".api-token-purpose[data-scope=\"dispatch\"]").text()).toContain("実行前に確認する");
    expect(wrapper.text()).toContain("最終使用: なし");
    expect(wrapper.find(".device-tag").text()).toBe("実行前に確認する");
    wrapper.unmount();
  });

  it("既存トークンを一覧表示する（scope チップ・Last used 込み）", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([
        { id: "tok_1", name: "github-actions", scope: "dispatch", last_used: null },
      ])],
    ]);

    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();

    expect(wrapper.text()).toContain("github-actions");
    expect(wrapper.text()).toContain("Ask me before running");
    expect(wrapper.text()).toContain("Never");
    wrapper.unmount();
  });

  it("作成すると raw トークンを一度だけ表示し、一覧を再読込する", async () => {
    let listCallCount = 0;
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => {
        listCallCount += 1;
        const data = listCallCount === 1 ? [] : [{ id: "tok_2", name: "ci", scope: "dispatch", last_used: null }];
        return jsonResponse(data);
      }],
      [EP_API_TOKENS, "POST", () => jsonResponse({
        id: "tok_2", name: "ci", scope: "dispatch", last_used: null, token: "raw-secret-value",
      })],
    ]);

    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();

    await openPurpose(wrapper, "dispatch");

    await wrapper.find('input.api-token-name').setValue("ci");
    const createBtn = wrapper.findAll("button").find((b) => b.text() === "Create");
    await createBtn.trigger("click");
    await flushPromises();

    expect(wrapper.text()).toContain("Copy this token now");
    expect(wrapper.find(".security-token-row input[readonly]").element.value).toBe("raw-secret-value");
    expect(wrapper.text()).toContain("ci");
    expect(listCallCount).toBe(2);
    wrapper.unmount();
  });

  it("Copy ボタンでクリップボードへコピーする", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const origClipboard = navigator.clipboard;
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "POST", () => jsonResponse({
        id: "tok_3", name: "ci", scope: "dispatch", last_used: null, token: "copy-me-token",
      })],
    ]);

    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    await openPurpose(wrapper, "dispatch");
    await wrapper.find('input.api-token-name').setValue("ci");
    await wrapper.findAll("button").find((b) => b.text() === "Create").trigger("click");
    await flushPromises();

    const copyBtn = wrapper.find('button[aria-label="Copy token"]');
    await copyBtn.trigger("click");
    await flushPromises();

    expect(writeText).toHaveBeenCalledWith("copy-me-token");
    Object.defineProperty(navigator, "clipboard", { value: origClipboard, configurable: true });
    wrapper.unmount();
  });

  it("Revoke は useConfirm 経由で確認してから削除する", async () => {
    let deleteCalled = false;
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse(
        deleteCalled ? [] : [{ id: "tok_4", name: "ci", scope: "dispatch", last_used: null }],
      )],
      ["/api-tokens/tok_4", "DELETE", () => {
        deleteCalled = true;
        return jsonResponse({ ok: true });
      }],
    ]);

    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    expect(wrapper.text()).toContain("ci");

    const confirmState = useConfirm();
    const revokeBtn = wrapper.find('button[aria-label="Revoke API token"]');
    const clickPromise = revokeBtn.trigger("click");
    await Promise.resolve();
    await flushPromises();
    confirmState.onOk();
    await clickPromise;
    await flushPromises();

    expect(deleteCalled).toBe(true);
    expect(wrapper.text()).not.toContain("ci");
    wrapper.unmount();
  });

  it("先頭の用途が選択済みで、全ての入力を出したまま、用途に効かないものだけ非活性になる", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([])],
      ["/workspaces", "GET", () => jsonResponse([{ name: "proj" }, { name: "other" }])],
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();

    const purposes = wrapper.findAll(".api-token-purpose");
    expect(purposes.map((b) => b.attributes("data-scope"))).toEqual(["dispatch", "direct", "manager"]);
    expect(purposes.map((b) => b.text())).toEqual([
      expect.stringContaining("Ask me before running"),
      expect.stringContaining("Run automatically"),
      expect.stringContaining("Manage workspaces"),
    ]);
    // 最初は先頭の用途が選ばれ、そのフォームが開いている。
    expect(purposes.map((b) => b.find("input").element.checked)).toEqual([true, false, false]);
    expect(wrapper.find('input.api-token-name').exists()).toBe(true);
    // その用途で効かない入力は出さない。
    const enabled = () => ({
      expires: wrapper.find('input[type="datetime-local"]').exists(),
      max: wrapper.find('input[type="number"]').exists(),
      workspaces: wrapper.find(".api-token-workspaces-btn").exists(),
    });
    expect(enabled()).toEqual({ expires: true, max: false, workspaces: false });

    await openPurpose(wrapper, "direct");
    expect(enabled()).toEqual({ expires: true, max: true, workspaces: true });
    expect(wrapper.find(".api-token-workspaces-summary").text()).toBe("All workspaces");
    await wrapper.find(".api-token-workspaces-btn").trigger("click");
    const boxes = wrapper.findAll('.token-workspaces-dialog input[type="checkbox"]');
    expect(boxes.map((b) => b.element.value)).toEqual(["proj", "other"]);
    expect(boxes.some((b) => b.element.checked)).toBe(false);
    await wrapper.find(".token-workspaces-dialog .dialog-btn-ok").trigger("click");
    expect(wrapper.find(".token-workspaces-dialog").exists()).toBe(false);

    const submitLabel = () => wrapper.find(".api-token-create").text();
    expect(submitLabel()).toBe("Create");

    // manager は回数の上限と期限を持たない（ワークスペースの範囲だけ選べる）。ボタンも Set up になる。
    await wrapper.find('input.api-token-name').setValue("keep-me");
    await openPurpose(wrapper, "manager");
    expect(wrapper.find('input.api-token-name').element.value).toBe("keep-me");
    expect(submitLabel()).toBe("Add managed workspace");
    expect(enabled()).toEqual({ expires: false, max: false, workspaces: true });
    wrapper.unmount();
  });

  it("作成フォームと発行済み一覧を別のセクションに分ける", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([])],
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    expect(wrapper.findAll(".settings-category-title").map((t) => t.text())).toEqual(["New token", "Current tokens"]);
    wrapper.unmount();
  });

  it("dispatch スコープの作成は制限を送らない", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "POST", () => jsonResponse({ id: "tok_5", name: "ci", scope: "dispatch", token: "t" })],
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    await openPurpose(wrapper, "dispatch");
    await wrapper.find('input.api-token-name').setValue("ci");
    await wrapper.findAll("button").find((b) => b.text() === "Create").trigger("click");
    await flushPromises();

    const post = fetchMock.mock.calls.find(([url, opts]) => url === EP_API_TOKENS && opts?.method === "POST");
    expect(JSON.parse(post[1].body)).toEqual({ name: "ci", scope: "dispatch" });
    wrapper.unmount();
  });

  it("direct スコープの作成は max_per_day・allowed_workspaces・expires_at を送る", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([])],
      ["/workspaces", "GET", () => jsonResponse([{ name: "proj" }, { name: "other" }])],
      [EP_API_TOKENS, "POST", () => jsonResponse({ id: "tok_6", name: "cron", scope: "direct", token: "t" })],
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    await openPurpose(wrapper, "direct");
    await wrapper.find('input.api-token-name').setValue("cron");
    await wrapper.find('input[type="number"]').setValue(3);
    await wrapper.find('input[type="datetime-local"]').setValue("2099-01-02T03:04");
    await pickWorkspaces(wrapper, [0]);
    await wrapper.findAll("button").find((b) => b.text() === "Create").trigger("click");
    await flushPromises();

    const post = fetchMock.mock.calls.find(([url, opts]) => url === EP_API_TOKENS && opts?.method === "POST");
    expect(JSON.parse(post[1].body)).toEqual({
      name: "cron",
      scope: "direct",
      max_per_day: 3,
      allowed_workspaces: ["proj"],
      expires_at: Math.floor(new Date("2099-01-02T03:04").getTime() / 1000),
    });
    wrapper.unmount();
  });

  it("direct でワークスペースを選ばなければ allowed_workspaces を送らない", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([])],
      ["/workspaces", "GET", () => jsonResponse([{ name: "proj" }])],
      [EP_API_TOKENS, "POST", () => jsonResponse({ id: "tok_10", name: "cron", scope: "direct", token: "t" })],
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    await openPurpose(wrapper, "direct");
    await wrapper.find('input.api-token-name').setValue("cron");
    await wrapper.findAll("button").find((b) => b.text() === "Create").trigger("click");
    await flushPromises();

    const post = fetchMock.mock.calls.find(([url, opts]) => url === EP_API_TOKENS && opts?.method === "POST");
    expect(JSON.parse(post[1].body)).toEqual({ name: "cron", scope: "direct", max_per_day: 10 });
    wrapper.unmount();
  });

  it("dispatch スコープでも有効期限を送り、過去の期限なら Create を無効にする", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "POST", () => jsonResponse({ id: "tok_11", name: "ci", scope: "dispatch", token: "t" })],
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    await openPurpose(wrapper, "dispatch");
    await wrapper.find('input.api-token-name').setValue("ci");
    const createBtn = () => wrapper.findAll("button").find((b) => b.text() === "Create");

    await wrapper.find('input[type="datetime-local"]').setValue("2000-01-01T00:00");
    expect(createBtn().element.disabled).toBe(true);
    await wrapper.find('input[type="datetime-local"]').setValue("2099-01-02T03:04");
    expect(createBtn().element.disabled).toBe(false);
    await createBtn().trigger("click");
    await flushPromises();

    const post = fetchMock.mock.calls.find(([url, opts]) => url === EP_API_TOKENS && opts?.method === "POST");
    expect(JSON.parse(post[1].body)).toEqual({
      name: "ci",
      scope: "dispatch",
      expires_at: Math.floor(new Date("2099-01-02T03:04").getTime() / 1000),
    });
    wrapper.unmount();
  });

  it("direct の max_per_day が負数、または有効期限が過去なら Create を無効にする", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([])],
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    await openPurpose(wrapper, "direct");
    await wrapper.find('input.api-token-name').setValue("cron");
    const createBtn = () => wrapper.findAll("button").find((b) => b.text() === "Create");
    expect(createBtn().element.disabled).toBe(false);

    await wrapper.find('input[type="number"]').setValue(-1);
    expect(createBtn().element.disabled).toBe(true);
    await wrapper.find('input[type="number"]').setValue(0);
    expect(createBtn().element.disabled).toBe(false);
    expect(createBtn().element.disabled).toBe(false);

    await wrapper.find('input[type="datetime-local"]').setValue("2000-01-01T00:00");
    expect(createBtn().element.disabled).toBe(true);
    wrapper.unmount();
  });

  it("一覧は direct トークンの制限と最終使用日時を表示し、dispatch には出さない", async () => {
    stubFetch([
      [EP_SETTINGS_AUTH, "GET", () => jsonResponse({ auth_required: true })],
      ["/devices", "GET", () => jsonResponse([])],
      [EP_API_TOKENS, "GET", () => jsonResponse([
        { id: "tok_7", name: "cron", scope: "direct", max_per_day: 5, allowed_workspaces: ["proj", "other"], expires_at: 4102444800, last_used: null },
        { id: "tok_8", name: "old", scope: "direct", max_per_day: 10, expires_at: 946684800, last_used: null },
        { id: "tok_9", name: "ci", scope: "dispatch", last_used: null },
        { id: "tok_10", name: "ci2", scope: "dispatch", expires_at: 4102444800, last_used: null },
        { id: "tok_11", name: "free", scope: "direct", max_per_day: 0, last_used: null },
      ])],
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();

    const rows = wrapper.findAll(".device-row");
    expect(rows[0].find(".device-tag").text()).toBe("Run automatically");
    expect(rows[0].text()).toContain("Max 5/day");
    expect(rows[0].text()).toContain("Workspaces: proj, other");
    expect(rows[0].text()).toContain("Expires");
    expect(rows[0].text()).toContain("Last used: Never");
    expect(rows[1].text()).toContain("Workspaces: all");
    expect(rows[1].text()).toContain("Expired");
    expect(rows[4].text()).toContain("Unlimited runs");
    expect(rows[4].text()).not.toContain("Max");
    expect(rows[2].find(".device-tag").text()).toBe("Ask me before running");
    expect(rows[2].text()).not.toContain("Max");
    expect(rows[2].text()).not.toContain("Expire");
    expect(rows[3].find(".device-tag").text()).toBe("Ask me before running");
    expect(rows[3].text()).toContain("Expires");
    expect(rows[3].text()).not.toContain("Max");
    wrapper.unmount();
  });
});

describe("ApiTokensConfig: 複数のワークスペース", () => {
  const pickWorkspaces = async (wrapper, indexes) => {
    await wrapper.find(".api-token-workspaces-btn").trigger("click");
    const boxes = wrapper.findAll('.token-workspaces-dialog input[type="checkbox"]');
    for (const i of indexes) await boxes[i].setValue(true);
    await wrapper.find(".token-workspaces-dialog .dialog-btn-ok").trigger("click");
  };
  const openPurpose = async (wrapper, scope) => {
    await wrapper.find(`.api-token-purpose[data-scope="${scope}"] input`).setValue(true);
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("複数のワークスペースを allowed_workspaces に送る", async () => {
    setActivePinia(createPinia());
    const fetchMock = vi.fn((url, opts = {}) => {
      const method = opts.method || "GET";
      const json = (data) => Promise.resolve({ ok: true, status: 200, json: async () => data });
      if (url === EP_API_TOKENS && method === "POST") return json({ id: "tok_9", name: "boss", scope: "direct", token: "t" });
      if (url === EP_API_TOKENS) return json([]);
      if (url === "/workspaces") return json([{ name: "proj" }, { name: "other" }, { name: "third" }]);
      return json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    await openPurpose(wrapper, "direct");
    await wrapper.find('input.api-token-name').setValue("boss");
    await pickWorkspaces(wrapper, [0, 2]);
    expect(wrapper.find(".api-token-workspaces-summary").text()).toBe("proj, third");
    await wrapper.findAll("button").find((b) => b.text() === "Create").trigger("click");
    await flushPromises();

    const post = fetchMock.mock.calls.find(([url, opts]) => url === EP_API_TOKENS && opts?.method === "POST");
    expect(JSON.parse(post[1].body)).toMatchObject({ name: "boss", scope: "direct", allowed_workspaces: ["proj", "third"] });
    wrapper.unmount();
  });
});

describe("ApiTokensConfig: 発行済みトークンのワークスペース編集", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  function setup(tokens) {
    setActivePinia(createPinia());
    const json = (data) => Promise.resolve({ ok: true, status: 200, json: async () => data });
    const fetchMock = vi.fn((url, opts = {}) => {
      const method = opts.method || "GET";
      if (url === EP_API_TOKENS && method === "GET") return json(tokens);
      if (url.startsWith(`${EP_API_TOKENS}/`) && method === "PATCH") return json({});
      if (url === "/workspaces") return json([{ name: "proj" }, { name: "other" }]);
      return json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const patchCalls = (fetchMock) => fetchMock.mock.calls.filter(([, opts]) => opts?.method === "PATCH");

  it("direct / manager の行だけに編集ボタンがあり、閉じると変更を PATCH する", async () => {
    const fetchMock = setup([
      { id: "tok_o", name: "boss", scope: "manager", allowed_workspaces: ["proj"], last_used: null },
      { id: "tok_d", name: "cron", scope: "direct", max_per_day: 3, last_used: null },
      { id: "tok_p", name: "ci", scope: "dispatch", last_used: null },
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();
    const edits = wrapper.findAll('[aria-label="Edit workspaces"]');
    expect(edits).toHaveLength(2);

    await edits[0].trigger("click");
    const boxes = wrapper.findAll('.token-workspaces-dialog input[type="checkbox"]');
    expect(boxes.map((b) => b.element.checked)).toEqual([true, false]);
    await boxes[1].setValue(true);
    await wrapper.find(".token-workspaces-dialog .dialog-btn-ok").trigger("click");
    await flushPromises();

    const calls = patchCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(`${EP_API_TOKENS}/tok_o`);
    expect(JSON.parse(calls[0][1].body)).toEqual({ allowed_workspaces: ["proj", "other"] });
    wrapper.unmount();
  });

  it("変更が無ければ PATCH せず、全て外すと null（全ワークスペース）を送る", async () => {
    const fetchMock = setup([
      { id: "tok_o", name: "boss", scope: "manager", allowed_workspaces: ["proj"], last_used: null },
    ]);
    const wrapper = mount(ApiTokensConfig, { global: { provide: { modalTitle: ref("") } } });
    await flushPromises();

    await wrapper.find('[aria-label="Edit workspaces"]').trigger("click");
    await wrapper.find(".token-workspaces-dialog .dialog-btn-ok").trigger("click");
    await flushPromises();
    expect(patchCalls(fetchMock)).toHaveLength(0);

    await wrapper.find('[aria-label="Edit workspaces"]').trigger("click");
    await wrapper.find(".token-workspaces-dialog .dialog-btn:not(.dialog-btn-ok)").trigger("click");
    await wrapper.find(".token-workspaces-dialog .dialog-btn-ok").trigger("click");
    await flushPromises();
    const calls = patchCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0][1].body)).toEqual({ allowed_workspaces: null });
    wrapper.unmount();
  });
});

describe("ApiTokensConfig: 管理ワークスペースの追加", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  const openPurpose = async (wrapper, scope) => {
    await wrapper.find(`.api-token-purpose[data-scope="${scope}"] input`).setValue(true);
  };

  function setup({ tokenOk = true } = {}) {
    setActivePinia(createPinia());
    const pushView = vi.fn();
    const json = (data, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => data });
    const fetchMock = vi.fn((url, opts = {}) => {
      const method = opts.method || "GET";
      if (url === EP_API_TOKENS && method === "POST") {
        return tokenOk ? json({ id: "tok_1", name: "boss", scope: "manager", env_file: "~/work/boss/.env" }) : json({ detail: "boom" }, 500);
      }
      if (url === EP_API_TOKENS) return json([]);
      if (url.startsWith("/workspaces/") && method === "DELETE") return json({ status: "ok" });
      if (url === "/workspaces") return json([{ name: "proj" }, { name: "other" }, { name: "third" }]);
      return json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const mountIt = () => mount(ApiTokensConfig, { global: { provide: { modalTitle: ref(""), pushView } } });
    return { fetchMock, pushView, mountIt };
  }

  const chooseWorkspaces = async (wrapper, indexes = [0]) => {
    await wrapper.find(".api-token-workspaces-btn").trigger("click");
    const boxes = wrapper.findAll('.token-workspaces-dialog input[type="checkbox"]');
    for (const i of indexes) await boxes[i].setValue(true);
    await wrapper.find(".token-workspaces-dialog .dialog-btn-ok").trigger("click");
  };

  const calls = (fetchMock, method, url) => fetchMock.mock.calls.filter(([u, o]) => u === url && (o?.method || "GET") === method);
  const setupButton = (wrapper) => wrapper.findAll("button").find((b) => b.text() === "Add managed workspace");

  it("トークン名がディレクトリ名になることを示し、パスになる名前では押せない", async () => {
    const { mountIt } = setup();
    const wrapper = mountIt();
    await flushPromises();
    await openPurpose(wrapper, "manager");
    const name = () => wrapper.find('input.api-token-name');
    await name().setValue("boss");
    expect(wrapper.text()).toContain("~/work/boss");
    expect(setupButton(wrapper).element.disabled).toBe(true);
    await chooseWorkspaces(wrapper);
    expect(setupButton(wrapper).element.disabled).toBe(false);
    for (const bad of ["a/b", "..", ".", "~x", "a\\b"]) {
      await name().setValue(bad);
      expect(setupButton(wrapper).element.disabled, bad).toBe(true);
    }
    wrapper.unmount();
  });

  it("Set up は Add Workspace を開き、登録して戻るまでトークンを発行しない", async () => {
    const { fetchMock, pushView, mountIt } = setup();
    const wrapper = mountIt();
    await flushPromises();
    await openPurpose(wrapper, "manager");
    await wrapper.find('input.api-token-name').setValue("boss");
    await chooseWorkspaces(wrapper);
    await setupButton(wrapper).trigger("click");
    await flushPromises();

    expect(pushView).toHaveBeenCalledTimes(1);
    const [view, state] = pushView.mock.calls[0];
    expect(view).toBe("WorkspaceAdd");
    expect(state.initialPath).toBe("~/work/boss");
    expect(calls(fetchMock, "POST", EP_API_TOKENS)).toHaveLength(0);

    await state.onReturn("boss");
    await flushPromises();
    const posts = calls(fetchMock, "POST", EP_API_TOKENS);
    expect(posts).toHaveLength(1);
    // トークンはサーバが .env へ書く。画面には出さない。
    expect(JSON.parse(posts[0][1].body)).toEqual({ name: "boss", scope: "manager", allowed_workspaces: ["proj"], env_workspace: "boss" });
    expect(wrapper.text()).toContain('Workspace "boss" was registered');
    expect(wrapper.text()).toContain("~/work/boss/.env");
    expect(wrapper.find('input[aria-label="New API token"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("範囲を選ぶまで、管理ワークスペースの追加は押せない（全ワークスペースにはしない）", async () => {
    const { mountIt } = setup();
    const wrapper = mountIt();
    await flushPromises();
    await openPurpose(wrapper, "manager");
    await wrapper.find('input.api-token-name').setValue("boss");
    expect(wrapper.find(".api-token-workspaces-summary").text()).toBe("Select workspaces");
    expect(setupButton(wrapper).element.disabled).toBe(true);
    wrapper.unmount();
  });

  it("選んだワークスペースの範囲を、トークンの発行に含める", async () => {
    const { fetchMock, pushView, mountIt } = setup();
    const wrapper = mountIt();
    await flushPromises();
    await openPurpose(wrapper, "manager");
    await wrapper.find('input.api-token-name').setValue("boss");
    await wrapper.find(".api-token-workspaces-btn").trigger("click");
    const boxes = wrapper.findAll('.token-workspaces-dialog input[type="checkbox"]');
    await boxes[0].setValue(true);
    await boxes[2].setValue(true);
    await wrapper.find(".token-workspaces-dialog .dialog-btn-ok").trigger("click");
    await setupButton(wrapper).trigger("click");
    await pushView.mock.calls[0][1].onReturn("boss");
    await flushPromises();
    const posts = calls(fetchMock, "POST", EP_API_TOKENS);
    expect(JSON.parse(posts[0][1].body)).toEqual({ name: "boss", scope: "manager", allowed_workspaces: ["proj", "third"], env_workspace: "boss" });
    wrapper.unmount();
  });

  it("トークンの発行に失敗したら、登録したワークスペースを取り消す", async () => {
    const { fetchMock, pushView, mountIt } = setup({ tokenOk: false });
    const wrapper = mountIt();
    await flushPromises();
    await openPurpose(wrapper, "manager");
    await wrapper.find('input.api-token-name').setValue("boss");
    await chooseWorkspaces(wrapper);
    await setupButton(wrapper).trigger("click");
    await pushView.mock.calls[0][1].onReturn("boss");
    await flushPromises();
    expect(calls(fetchMock, "DELETE", "/workspaces/boss")).toHaveLength(1);
    expect(wrapper.text()).not.toContain("was registered");
    wrapper.unmount();
  });

  it("追加されたワークスペースが分からなければ、トークンを発行しない", async () => {
    const { fetchMock, pushView, mountIt } = setup();
    const wrapper = mountIt();
    await flushPromises();
    await openPurpose(wrapper, "manager");
    await wrapper.find('input.api-token-name').setValue("boss");
    await chooseWorkspaces(wrapper);
    await setupButton(wrapper).trigger("click");
    await pushView.mock.calls[0][1].onReturn(true);
    await flushPromises();
    expect(calls(fetchMock, "POST", EP_API_TOKENS)).toHaveLength(0);
    wrapper.unmount();
  });

  it("manager 以外の用途は、従来どおりその場でトークンを発行する", async () => {
    const { fetchMock, pushView, mountIt } = setup();
    const wrapper = mountIt();
    await flushPromises();
    await wrapper.find('input.api-token-name').setValue("ci");
    await wrapper.findAll("button").find((b) => b.text() === "Create").trigger("click");
    await flushPromises();
    expect(pushView).not.toHaveBeenCalled();
    expect(calls(fetchMock, "POST", EP_API_TOKENS)).toHaveLength(1);
    wrapper.unmount();
  });
});

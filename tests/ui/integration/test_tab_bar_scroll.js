// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: タブバーの横スクロール位置の保存と、読み直し後の復元 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import TabBar from "../../../ui/components/TabBar.vue";
import { LS_KEY_TAB_BAR_SCROLL } from "../../../ui/utils/constants.ts";

describe("TabBar: スクロール位置", () => {
  /** @type {import('@vue/test-utils').VueWrapper|null} */
  let wrapper = null;

  const tabs = /** @type {any} */ ([{ id: 1, sessionId: "s1", workspace: null, label: "one", wsIcon: null, icon: null }]);

  function mountTabBar() {
    const pinia = createPinia();
    setActivePinia(pinia);
    wrapper = mount(TabBar, { props: { tabs: [] }, attachTo: document.body, global: { plugins: [pinia] } });
    return wrapper;
  }

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ recent_jobs: [] }) })));
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("スクロールした位置を保存する", async () => {
    const bar = mountTabBar().find(".tab-bar");
    await flushPromises();
    bar.element.scrollLeft = 120;
    await bar.trigger("scroll");
    expect(localStorage.getItem(LS_KEY_TAB_BAR_SCROLL)).toBe("120");
  });

  it("保存した位置は、タブが並んだ時点で復元する", async () => {
    localStorage.setItem(LS_KEY_TAB_BAR_SCROLL, "120");
    const mounted = mountTabBar();
    expect(mounted.find(".tab-bar").element.scrollLeft).toBe(0);
    await mounted.setProps({ tabs });
    await flushPromises();
    expect(mounted.find(".tab-bar").element.scrollLeft).toBe(120);
  });

  it("幅が変わって切り詰められた位置は保存せず、復帰時に戻す", async () => {
    const mounted = mountTabBar();
    await mounted.setProps({ tabs });
    await flushPromises();
    const bar = mounted.find(".tab-bar");
    bar.element.scrollLeft = 120;
    await bar.trigger("scroll");

    Object.defineProperty(bar.element, "clientWidth", { configurable: true, get: () => 900 });
    bar.element.scrollLeft = 0;
    await bar.trigger("scroll");
    expect(localStorage.getItem(LS_KEY_TAB_BAR_SCROLL)).toBe("120");

    document.dispatchEvent(new Event("visibilitychange"));
    expect(bar.element.scrollLeft).toBe(120);
  });
});

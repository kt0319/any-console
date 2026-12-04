// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: AppToast の表示位置 */
import { describe, it, expect, afterEach } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import AppToast from "../../../ui/components/AppToast.vue";
import { TOAST_TOP_GAP_PX } from "../../../ui/utils/constants.ts";

describe("AppToast: 表示位置", () => {
  /** @type {import('@vue/test-utils').VueWrapper|null} */
  let wrapper = null;

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    document.body.innerHTML = "";
  });

  async function showToast() {
    wrapper = mount(AppToast, { attachTo: document.body, global: { stubs: { teleport: true } } });
    /** @type {any} */ (wrapper.vm).show("saved", "success", 0, null, "position");
    await flushPromises();
    const top = /** @type {HTMLElement} */ (wrapper.find(".toast").element).style.top;
    /** @type {any} */ (wrapper.vm).dismissByKey("position");
    return top;
  }

  it("ターミナル領域の上端から余白を空けて出す", async () => {
    const contentArea = document.createElement("div");
    contentArea.className = "content-area";
    contentArea.getBoundingClientRect = () => /** @type {DOMRect} */ ({ top: 76 });
    document.body.appendChild(contentArea);
    expect(await showToast()).toBe(`${76 + TOAST_TOP_GAP_PX}px`);
  });

  it("ターミナル領域が無い画面では画面上端から余白を空けて出す", async () => {
    expect(await showToast()).toBe(`${TOAST_TOP_GAP_PX}px`);
  });
});

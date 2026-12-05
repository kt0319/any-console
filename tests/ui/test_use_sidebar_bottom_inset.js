// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, defineComponent, h, nextTick, ref } from "vue";
import { useSidebarBottomInset } from "../../ui/composables/useSidebarBottomInset.ts";

function element(rect) {
  const el = document.createElement("div");
  el.getBoundingClientRect = () => rect;
  return el;
}

function setup(...barRects) {
  const isEnabled = ref(true);
  let inset;
  mount(defineComponent({
    setup() {
      const bars = barRects.map(element);
      inset = useSidebarBottomInset({
        panelRef: ref(element({ bottom: 700 })),
        observedRefs: () => [],
        fullWidthBars: () => bars,
        enabled: computed(() => isEnabled.value),
        layoutKey: () => "",
      });
      return () => h("div");
    },
  }));
  return { inset: () => inset.value, isEnabled };
}

describe("useSidebarBottomInset", () => {
  it("一番上にある全幅バーの上端からパネル下端までを返し、対象外になったら 0 に戻す", async () => {
    const { inset, isEnabled } = setup({ top: 500, height: 150 }, { top: 660, height: 40 });
    expect(inset()).toBe(200);
    isEnabled.value = false;
    await nextTick();
    await nextTick();
    expect(inset()).toBe(0);
  });

  it("非表示のバーは数えない", () => {
    expect(setup({ top: 0, height: 0 }, { top: 660, height: 40 }).inset()).toBe(40);
    expect(setup({ top: 0, height: 0 }).inset()).toBe(0);
  });
});

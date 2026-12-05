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

function setup(keyboardRect) {
  const isEnabled = ref(true);
  let inset;
  mount(defineComponent({
    setup() {
      const keyboard = element(keyboardRect);
      inset = useSidebarBottomInset({
        panelRef: ref(element({ bottom: 700 })),
        contentRef: ref(null),
        keyboardRef: () => keyboard,
        enabled: computed(() => isEnabled.value),
        layoutKey: () => "",
      });
      return () => h("div");
    },
  }));
  return { inset: () => inset.value, isEnabled };
}

describe("useSidebarBottomInset", () => {
  it("キーボードバー上端からパネル下端までを返し、対象外になったら 0 に戻す", async () => {
    const { inset, isEnabled } = setup({ top: 500, height: 150 });
    expect(inset()).toBe(200);
    isEnabled.value = false;
    await nextTick();
    await nextTick();
    expect(inset()).toBe(0);
  });

  it("キーボードバーが非表示なら 0", () => {
    expect(setup({ top: 0, height: 0 }).inset()).toBe(0);
  });
});

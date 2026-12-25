// @vitest-environment happy-dom
import { describe, it, expect, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, nextTick, ref } from "vue";
import IconPicker from "../../../ui/components/IconPicker.vue";

async function mountPicker(currentIcon = "", currentColor = "") {
  const popView = vi.fn();
  const viewState = computed(() => ({ currentIcon, currentColor, letterName: "any-console" }));
  const wrapper = mount(IconPicker, { global: { provide: { modalTitle: ref(""), viewState, popView } } });
  await nextTick();
  return { wrapper, popView, select: () => wrapper.find(".icon-picker-select-btn").trigger("click") };
}

describe("IconPicker の文字", () => {
  it("何も変えずに選択したら、名前に追従する指定なしのままにする", async () => {
    const { popView, select } = await mountPicker();
    await select();
    expect(popView).toHaveBeenCalledWith({ icon: "", color: "" });
  });

  it("文字を変えたら固定の値にする", async () => {
    const { wrapper, popView, select } = await mountPicker();
    await wrapper.find("input.form-input").setValue("Zz");
    await select();
    expect(popView.mock.calls[0][0].icon).toBe("text:Zz");
  });

  it("固定の値は、変えずに選択しても保つ", async () => {
    const { popView, select } = await mountPicker("text:Zz", "#1e88e5");
    await select();
    expect(popView).toHaveBeenCalledWith({ icon: "text:Zz", color: "#1e88e5" });
  });

  it("欄を空にして選ぶと頭文字に戻り、色は指定したまま残る", async () => {
    const { wrapper, popView, select } = await mountPicker("text:Zz", "#1e88e5");
    await wrapper.find("input.form-input").setValue("");
    await select();
    expect(popView).toHaveBeenCalledWith({ icon: "", color: "#1e88e5" });
  });

  it("頭文字は薄い文字で示し、クリアは出さない", async () => {
    const { wrapper } = await mountPicker();
    expect(wrapper.find("input.form-input").attributes("placeholder")).toBe("ac");
    expect(wrapper.find(".icon-picker-clear-btn").exists()).toBe(false);
  });
});

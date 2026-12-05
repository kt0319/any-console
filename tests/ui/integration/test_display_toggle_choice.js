// @vitest-environment happy-dom
// @ts-check
/** 統合テスト: 表示設定のオン・オフと表示方法の選択 */
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import DisplayToggleChoice from "../../../ui/components/DisplayToggleChoice.vue";

const POSITION = [{ name: "position", options: [{ value: "top", label: "Top" }, { value: "bottom", label: "Bottom" }] }];
const STYLE_AND_POSITION = [{ name: "style", checkbox: { label: "Float", checked: "float", unchecked: "bar" } }, ...POSITION];

function mountChoice(modelValue, groups = POSITION) {
  const wrapper = mount(DisplayToggleChoice, {
    props: {
      modelValue,
      "onUpdate:modelValue": (value) => wrapper.setProps({ modelValue: value }),
      label: "Title bar",
      groups,
      defaultOn: "top",
    },
  });
  const checkbox = wrapper.find('input[type="checkbox"]');
  const radios = () => wrapper.findAll('input[type="radio"]').map((r) => /** @type {HTMLInputElement} */ (r.element));
  return { wrapper, checkbox, radios };
}

describe("DisplayToggleChoice", () => {
  it("オフの時はラジオを無効にし、オンにすると既定の値になる", async () => {
    const { wrapper, checkbox, radios } = mountChoice("off");
    expect(radios().every((r) => r.disabled && !r.checked)).toBe(true);
    await checkbox.setValue(true);
    await nextTick();
    expect(wrapper.props("modelValue")).toBe("top");
    expect(radios().map((r) => [r.disabled, r.checked])).toEqual([[false, true], [false, false]]);
  });

  it("オフにして戻すと直前に選んでいた値になる", async () => {
    const { wrapper, checkbox } = mountChoice("bottom");
    await checkbox.setValue(false);
    expect(wrapper.props("modelValue")).toBe("off");
    await checkbox.setValue(true);
    expect(wrapper.props("modelValue")).toBe("bottom");
  });

  it("チェックボックスとラジオのグループを連結した値にする", async () => {
    const { wrapper, radios } = mountChoice("float-bottom", STYLE_AND_POSITION);
    const float = wrapper.findAll('input[type="checkbox"]')[1];
    expect(/** @type {HTMLInputElement} */ (float.element).checked).toBe(true);
    expect(radios().map((r) => r.checked)).toEqual([false, true]);
    await float.setValue(false);
    expect(wrapper.props("modelValue")).toBe("bar-bottom");
    await wrapper.find('input[value="top"]').trigger("change");
    expect(wrapper.props("modelValue")).toBe("bar-top");
  });
});

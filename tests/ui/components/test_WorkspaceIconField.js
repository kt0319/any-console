// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import WorkspaceIconField from "../../../ui/components/WorkspaceIconField.vue";

const mountField = (props) => mount(WorkspaceIconField, { props: { name: "any-console", ...props } });
const radio = (wrapper, value) => wrapper.find(`input[value="${value}"]`);

describe("WorkspaceIconField", () => {
  it("「文字」を選んでいるか未設定なら文字、ほかは「アイコン」を選んだ状態にする", () => {
    expect(radio(mountField({ icon: "" }), "letters").element.checked).toBe(true);
    expect(radio(mountField({ icon: "mdi-api", letters: true }), "letters").element.checked).toBe(true);
    expect(radio(mountField({ icon: "mdi-api" }), "icon").element.checked).toBe(true);
  });

  it("切り替えは選んだ方だけを伝え、保存済みの値は変えない", async () => {
    const wrapper = mountField({ icon: "mdi-api", text: "Zz" });
    await radio(wrapper, "letters").setValue(true);
    expect(wrapper.html()).not.toContain(">Zz</span>");
    await wrapper.setProps({ letters: true });
    expect(wrapper.html()).toContain(">Zz</span>");
    await radio(wrapper, "icon").setValue(true);
    expect(wrapper.emitted("change")).toEqual([[true], [false]]);
  });

  it("保存済みのアイコンが無ければ、「アイコン」を選ぶとピッカーを開く", async () => {
    const wrapper = mountField({ icon: "" });
    await radio(wrapper, "icon").setValue(true);
    expect(wrapper.emitted("pick")).toEqual([["icon"]]);
  });
});

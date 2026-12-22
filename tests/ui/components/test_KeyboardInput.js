// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { on } from "../../../ui/app-bridge.ts";
import { uploadImageToTerminal } from "../../../ui/utils/upload-image-to-terminal.ts";
import KeyboardInput from "../../../ui/components/KeyboardInput.vue";

vi.mock("../../../ui/utils/upload-image-to-terminal.ts", () => ({
  uploadImageToTerminal: vi.fn(async () => true),
}));

function mountInput() {
  return mount(KeyboardInput, {
    attachTo: document.body,
    props: { historyPrev: () => {}, historyNext: () => {} },
  });
}

function setVisibility(state) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("KeyboardInput の中断された IME 変換状態", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => {
    setVisibility("visible");
    document.body.innerHTML = "";
  });

  async function startComposition(wrapper) {
    const textarea = wrapper.find("textarea");
    await textarea.trigger("compositionstart");
    return textarea;
  }

  it("変換中は Enter を送信として扱わない（通常動作）", async () => {
    const wrapper = mountInput();
    const textarea = await startComposition(wrapper);
    await textarea.setValue("にほん");
    await textarea.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("submitted")).toBeUndefined();
    wrapper.unmount();
  });

  it("compositionend が届かないまま blur しても、次の Enter は送信できる", async () => {
    const wrapper = mountInput();
    const textarea = await startComposition(wrapper);
    await textarea.setValue("にほん");
    await textarea.trigger("blur");
    await textarea.setValue("ls");
    await textarea.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("submitted")).toHaveLength(1);
    expect(textarea.element.composing).toBe(false);
    wrapper.unmount();
  });

  it("compositionend が届かないまま PWA が前面復帰（visibilitychange）しても、Enter で送信できる", async () => {
    const wrapper = mountInput();
    const textarea = await startComposition(wrapper);
    await textarea.setValue("にほん");
    setVisibility("hidden");
    expect(wrapper.vm).toBeTruthy();
    await textarea.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("submitted")).toBeUndefined();
    setVisibility("visible");
    await flushPromises();
    const resumed = wrapper.find("textarea");
    await resumed.setValue("ls");
    await resumed.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("submitted")).toHaveLength(1);
    wrapper.unmount();
  });

  it("前面復帰時、フォーカスしていなければ textarea を作り直し、入力途中の draft は保持する", async () => {
    const wrapper = mountInput();
    const oldEl = wrapper.find("textarea").element;
    await wrapper.find("textarea").setValue("git st");
    setVisibility("hidden");
    setVisibility("visible");
    await flushPromises();
    const newEl = wrapper.find("textarea").element;
    expect(newEl).not.toBe(oldEl);
    expect(newEl.value).toBe("git st");
    wrapper.unmount();
  });

  it("前面復帰時、フォーカス中の textarea は作り直さない", async () => {
    const wrapper = mountInput();
    const el = wrapper.find("textarea").element;
    el.focus();
    setVisibility("visible");
    await flushPromises();
    expect(wrapper.find("textarea").element).toBe(el);
    wrapper.unmount();
  });

  it("pageshow（bfcache 復帰）でも変換状態を戻す", async () => {
    const wrapper = mountInput();
    const textarea = await startComposition(wrapper);
    window.dispatchEvent(new Event("pageshow"));
    await flushPromises();
    const resumed = wrapper.find("textarea");
    await resumed.setValue("ls");
    await resumed.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("submitted")).toHaveLength(1);
    wrapper.unmount();
  });

  it("送信後は textarea を作り直し、新しい要素は空で、古い要素の value には触れない", async () => {
    const wrapper = mountInput();
    const oldEl = wrapper.find("textarea").element;
    await wrapper.find("textarea").setValue("ls");
    wrapper.vm.submit();
    await flushPromises();
    expect(wrapper.emitted("submitted")).toHaveLength(1);
    const newEl = wrapper.find("textarea").element;
    expect(newEl).not.toBe(oldEl);
    expect(newEl.value).toBe("");
    expect(oldEl.value).toBe("ls");
    wrapper.unmount();
  });

  it("blur 時に変換が確定して input が飛んできても、送信後の draft は空になる", async () => {
    const wrapper = mountInput();
    const textarea = wrapper.find("textarea");
    await textarea.setValue("にほん");
    await textarea.trigger("compositionstart");
    const el = textarea.element;
    expect(el.composing).toBe(true);
    // iOS は blur() の中で未確定文字列を確定し、blur イベントより前に compositionend を同期で発火する
    const nativeBlur = el.blur.bind(el);
    el.blur = () => {
      el.value = "にほんご";
      el.dispatchEvent(new Event("compositionend"));
      nativeBlur();
    };
    wrapper.vm.submit();
    await flushPromises();
    const updates = wrapper.emitted("update:draft") || [];
    expect(updates[updates.length - 1]).toEqual([""]);
    expect(wrapper.find("textarea").element.value).toBe("");

    await wrapper.find("textarea").setValue("ls");
    await wrapper.find("textarea").trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("submitted")).toHaveLength(2);
    wrapper.unmount();
  });
});

describe("KeyboardInput の貼り付け / クリアボタン", () => {
  beforeEach(() => setActivePinia(createPinia()));
  afterEach(() => {
    delete navigator.clipboard;
    document.body.innerHTML = "";
  });

  function textItem(text) {
    return { types: ["text/plain"], getType: async () => new Blob([text], { type: "text/plain" }) };
  }

  function stubClipboard(readText) {
    const read = async () => {
      const text = await readText();
      return text ? [textItem(text)] : [];
    };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read } });
  }

  it("フォーカスしていなくても出る", () => {
    const wrapper = mountInput();
    expect(wrapper.find(".keyboard-input-paste").exists()).toBe(true);
    wrapper.unmount();
  });

  it("空のときは貼り付けで、押すとクリップボードの文字列を入れる（送信しない）", async () => {
    stubClipboard(async () => "XY");
    const wrapper = mountInput();
    await wrapper.find(".keyboard-input-paste").trigger("click");
    await flushPromises();
    expect(wrapper.find("textarea").element.value).toBe("XY");
    expect(wrapper.emitted("submitted")).toBeUndefined();
    wrapper.unmount();
  });

  it("クリップボードが画像なら、入力欄には入れず、ターミナルへ画像として送る", async () => {
    const png = new Blob(["png"], { type: "image/png" });
    const imageItem = { types: ["text/html", "image/png"], getType: async () => png };
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read: async () => [imageItem] } });
    uploadImageToTerminal.mockClear();
    const wrapper = mountInput();
    await wrapper.find(".keyboard-input-paste").trigger("click");
    await flushPromises();
    expect(uploadImageToTerminal).toHaveBeenCalledTimes(1);
    const { file } = uploadImageToTerminal.mock.calls[0][0];
    expect(file.type).toBe("image/png");
    expect(file.name).toBe("paste.png");
    expect(wrapper.find("textarea").element.value).toBe("");
    expect(wrapper.emitted("submitted")).toHaveLength(1);
    wrapper.unmount();
  });

  it("画像の送信に失敗したときは、閉じない", async () => {
    const png = new Blob(["png"], { type: "image/png" });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { read: async () => [{ types: ["image/png"], getType: async () => png }] } });
    uploadImageToTerminal.mockResolvedValueOnce(false);
    const wrapper = mountInput();
    await wrapper.find(".keyboard-input-paste").trigger("click");
    await flushPromises();
    expect(wrapper.emitted("submitted")).toBeUndefined();
    wrapper.unmount();
  });

  it("文字列だけなら、画像としては送らない", async () => {
    stubClipboard(async () => "XY");
    uploadImageToTerminal.mockClear();
    const wrapper = mountInput();
    await wrapper.find(".keyboard-input-paste").trigger("click");
    await flushPromises();
    expect(uploadImageToTerminal).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("クリップボードが空なら何も入れない", async () => {
    stubClipboard(async () => "");
    const wrapper = mountInput();
    await wrapper.find(".keyboard-input-paste").trigger("click");
    await flushPromises();
    expect(wrapper.find("textarea").element.value).toBe("");
    wrapper.unmount();
  });

  it("読み取りに失敗したら何も入れない", async () => {
    stubClipboard(async () => { throw new Error("denied"); });
    const wrapper = mountInput();
    await wrapper.find(".keyboard-input-paste").trigger("click");
    await flushPromises();
    expect(wrapper.find("textarea").element.value).toBe("");
    wrapper.unmount();
  });

  it("読み取りの拒否（吹き出しの外タップ）ではエラー表示を出さず、他の失敗では出す", async () => {
    const toasts = [];
    const off = on("toast:show", (d) => toasts.push(d.message));
    const wrapper = mountInput();
    const button = wrapper.find(".keyboard-input-paste");

    stubClipboard(async () => { throw new DOMException("denied", "NotAllowedError"); });
    await button.trigger("click");
    await flushPromises();
    expect(toasts).toEqual([]);

    stubClipboard(async () => { throw new Error("boom"); });
    await button.trigger("click");
    await flushPromises();
    expect(toasts).toHaveLength(1);

    off();
    wrapper.unmount();
  });

  it("文字があるときは×になり、押すと入力を空にする（送信しない）", async () => {
    const wrapper = mountInput();
    const textarea = wrapper.find("textarea");
    const button = wrapper.find(".keyboard-input-paste");
    expect(button.find(".mdi-content-paste").exists()).toBe(true);
    await textarea.setValue("abc");
    expect(button.find(".mdi-close").exists()).toBe(true);
    await button.trigger("click");
    expect(textarea.element.value).toBe("");
    expect(button.find(".mdi-content-paste").exists()).toBe(true);
    expect(wrapper.emitted("submitted")).toBeUndefined();
    wrapper.unmount();
  });
});

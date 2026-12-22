// @vitest-environment happy-dom
// @ts-nocheck
import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useCircleKeypadConfigStore } from "../../ui/stores/circle-keypad-config.ts";
import { useAuthStore } from "../../ui/stores/auth.ts";
import { defaultKeyDefs, defaultShiftKeyDefs, defaultSpecialDefs } from "../../ui/utils/circle-keypad-presets.ts";

const okRes = (body) => ({ ok: true, json: async () => body });
const failRes = { ok: false, json: async () => ({}) };

function customKeys() {
  return defaultKeyDefs().map((k, i) => ({ ...k, label: `custom${i}` }));
}

describe("circle-keypad-config store: load 堅牢化", () => {
  let store;
  let auth;
  beforeEach(() => {
    setActivePinia(createPinia());
    store = useCircleKeypadConfigStore();
    auth = useAuthStore();
  });

  it("成功時はサーバ設定を反映し loaded=true", async () => {
    const keys = customKeys();
    auth.apiFetch = vi.fn().mockResolvedValue(okRes({ keys, specials: [], enabled: true }));
    await store.load();
    expect(auth.apiFetch).toHaveBeenCalledTimes(1);
    expect(store.loaded).toBe(true);
    expect(store.keys[0].label).toBe("custom0");
  });

  it("初回失敗 → リトライ成功で反映（リセットに見えない）", async () => {
    const keys = customKeys();
    auth.apiFetch = vi.fn()
      .mockResolvedValueOnce(failRes)
      .mockResolvedValueOnce(okRes({ keys, specials: [], enabled: true }));
    await store.load();
    expect(auth.apiFetch).toHaveBeenCalledTimes(2);
    expect(store.loaded).toBe(true);
    expect(store.keys[0].label).toBe("custom0");
  });

  it("2回とも失敗なら loaded を立てない（defaults を確定させない）", async () => {
    auth.apiFetch = vi.fn().mockRejectedValue(new Error("network"));
    await store.load();
    expect(auth.apiFetch).toHaveBeenCalledTimes(2);
    expect(store.loaded).toBe(false);
  });

  it("res.ok かつ空配列（未保存）は defaults を採用し loaded=true・リトライしない", async () => {
    auth.apiFetch = vi.fn().mockResolvedValue(okRes({ keys: [], specials: [], enabled: true }));
    await store.load();
    expect(auth.apiFetch).toHaveBeenCalledTimes(1);
    expect(store.loaded).toBe(true);
    expect(store.keys).toEqual(defaultKeyDefs());
    expect(store.specials).toEqual(defaultSpecialDefs());
  });

  it("廃止済みの corner action は読み込み時に None へ落とす", async () => {
    auth.apiFetch = vi.fn().mockResolvedValue(okRes({
      keys: customKeys(),
      specials: [
        { label: "To Top", action: "terminal:scrollToTop", payload: null },
        { label: "To Bottom", action: "terminal:scrollToBottom", payload: null },
        { label: "Wheel Up", action: "terminal:wheelUp", payload: null },
        { label: "Jobs", action: "git:openFileModal", payload: { pane: "jobs" } },
      ],
      enabled: true,
    }));

    await store.load();

    expect(store.specials).toEqual([
      { label: "", action: "", payload: null },
      { label: "", action: "", payload: null },
      { label: "Wheel Up", action: "terminal:wheelUp", payload: null },
      { label: "Files", action: "git:openFileModal", payload: { pane: "files" } },
    ]);
  });
});

describe("circle-keypad-config store: shiftKeys", () => {
  let store;
  let auth;
  beforeEach(() => {
    setActivePinia(createPinia());
    store = useCircleKeypadConfigStore();
    auth = useAuthStore();
  });

  it("shiftKeys が無い設定では、Shift 層の既定値になる", async () => {
    auth.apiFetch = vi.fn().mockResolvedValue(okRes({ keys: customKeys(), specials: [], enabled: true }));
    await store.load();
    expect(store.shiftKeys).toEqual(defaultShiftKeyDefs());
    expect(store.shiftKeys.map((k) => k.label)).toEqual(["B", "C", "Del", "3", "2", "1", "BS", "A"]);
  });

  it("保存された shiftKeys を反映する", async () => {
    const shiftKeys = customKeys();
    auth.apiFetch = vi.fn().mockResolvedValue(okRes({ keys: customKeys(), shiftKeys, specials: [], enabled: true }));
    await store.load();
    expect(store.shiftKeys[0].label).toBe("custom0");
  });

  it("resetToDefaults で shiftKeys も Shift 層の既定に戻る", () => {
    store.shiftKeys = customKeys();
    store.resetToDefaults();
    expect(store.shiftKeys).toEqual(defaultShiftKeyDefs());
  });
});

describe("circle-keypad-config store: repeat", () => {
  let store;
  let auth;
  beforeEach(() => {
    setActivePinia(createPinia());
    store = useCircleKeypadConfigStore();
    auth = useAuthStore();
  });

  it("repeat が無い既存の設定は、すべて OFF として読む", async () => {
    const keys = customKeys().map(({ repeat, ...rest }) => rest);
    auth.apiFetch = vi.fn().mockResolvedValue(okRes({ keys, specials: [], enabled: true }));
    await store.load();
    expect(store.keys.every((k) => k.repeat === false)).toBe(true);
  });

  it("保存された repeat を、通常の層と Shift 層で、それぞれ反映する", async () => {
    const keys = customKeys().map((k) => ({ ...k, repeat: false }));
    keys[2].repeat = true;
    const shiftKeys = customKeys().map((k) => ({ ...k, repeat: false }));
    shiftKeys[5].repeat = true;
    auth.apiFetch = vi.fn().mockResolvedValue(okRes({ keys, shiftKeys, specials: [], enabled: true }));
    await store.load();
    expect(store.keys.map((k) => k.repeat)).toEqual([false, false, true, false, false, false, false, false]);
    expect(store.shiftKeys.map((k) => k.repeat)).toEqual([false, false, false, false, false, true, false, false]);
  });

  it("既定で repeat が ON なのは、PgUp・PgDn（通常の層）と Del・BS（Shift 層）だけ", () => {
    const on = (defs) => defs.filter((k) => k.repeat).map((k) => k.key);
    expect(on(defaultKeyDefs())).toEqual(["PageUp", "PageDown"]);
    expect(on(defaultShiftKeyDefs())).toEqual(["Delete", "Backspace"]);
  });
});

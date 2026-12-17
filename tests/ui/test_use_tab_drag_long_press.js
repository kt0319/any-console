// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createApp, defineComponent, h, ref } from "vue";
import { TAB_LONG_PRESS_CLOSE_MS } from "../../ui/utils/constants.ts";

vi.mock("../../ui/stores/layout.ts", () => ({
  useLayoutStore: () => ({ isTouchDevice: true, dragOverTabId: null, dragOverSide: "" }),
}));
vi.mock("../../ui/stores/terminal.ts", () => ({
  useTerminalStore: () => ({ openTabs: [{ id: 1 }], moveTab: vi.fn() }),
}));
vi.mock("../../ui/composables/useSplitDropDrag.ts", () => ({
  useSplitDropDrag: () => ({
    beginDrag: vi.fn(), startTrackingDrag: vi.fn(), updateHover: vi.fn(), finishSplitDrop: vi.fn(), cancelDrag: vi.fn(),
  }),
}));

const onLongPress = vi.fn();

async function mountDrag() {
  const { useTabDrag } = await import("../../ui/composables/useTabDrag.ts");
  /** @type {ReturnType<typeof useTabDrag>} */
  let api;
  const pillEl = ref(null);
  const Comp = defineComponent({
    setup() {
      api = useTabDrag({ tabId: () => 1, pillEl, isClosePending: () => false, onLongPress });
      return () => h("button", { ref: pillEl, onTouchstart: api.onTouchStart });
    },
  });
  const root = document.createElement("div");
  document.body.appendChild(root);
  createApp(Comp).mount(root);
  const el = /** @type {HTMLElement} */ (root.querySelector("button"));
  return { api: /** @type {any} */ (api), el };
}

function touch(el, type, x, y) {
  const t = { clientX: x, clientY: y };
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(ev, { touches: type === "touchend" ? [] : [t], changedTouches: [t] });
  el.dispatchEvent(ev);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  onLongPress.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("useTabDrag: 長押し", () => {
  it("押している間だけ isLongPressing が true で、発火・移動・離すと false に戻る", async () => {
    const { api, el } = await mountDrag();
    touch(el, "touchstart", 10, 10);
    expect(api.isLongPressing.value).toBe(true);
    touch(el, "touchmove", 60, 12);
    expect(api.isLongPressing.value).toBe(false);
    touch(el, "touchstart", 10, 10);
    vi.advanceTimersByTime(TAB_LONG_PRESS_CLOSE_MS);
    expect(api.isLongPressing.value).toBe(false);
    touch(el, "touchstart", 10, 10);
    touch(el, "touchend", 10, 10);
    expect(api.isLongPressing.value).toBe(false);
  });

  it("TAB_LONG_PRESS_CLOSE_MS 押し続けると onLongPress が呼ばれ、直後の click は無視される", async () => {
    const { api, el } = await mountDrag();
    touch(el, "touchstart", 10, 10);
    vi.advanceTimersByTime(TAB_LONG_PRESS_CLOSE_MS);
    expect(onLongPress).toHaveBeenCalledTimes(1);
    touch(el, "touchend", 10, 10);
    expect(api.consumeLongPressFired()).toBe(true);
    expect(api.consumeLongPressFired()).toBe(false);
  });

  it("閾値未満で離すと発火しない", async () => {
    const { api, el } = await mountDrag();
    touch(el, "touchstart", 10, 10);
    vi.advanceTimersByTime(TAB_LONG_PRESS_CLOSE_MS - 1);
    touch(el, "touchend", 10, 10);
    vi.advanceTimersByTime(TAB_LONG_PRESS_CLOSE_MS);
    expect(onLongPress).not.toHaveBeenCalled();
    expect(api.consumeLongPressFired()).toBe(false);
  });

  it("指が閾値以上動いたら（スクロール・ドラッグ）発火しない", async () => {
    const { el } = await mountDrag();
    touch(el, "touchstart", 10, 10);
    touch(el, "touchmove", 60, 12);
    vi.advanceTimersByTime(TAB_LONG_PRESS_CLOSE_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("touchcancel で発火しない", async () => {
    const { el } = await mountDrag();
    touch(el, "touchstart", 10, 10);
    touch(el, "touchcancel", 10, 10);
    vi.advanceTimersByTime(TAB_LONG_PRESS_CLOSE_MS * 2);
    expect(onLongPress).not.toHaveBeenCalled();
  });
});

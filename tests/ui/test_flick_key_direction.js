// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { attachFlickKey } from "../../ui/composables/useFlickKey.ts";

function touch(el, type, x, y) {
  const ev = new Event(type, { cancelable: true });
  const point = { clientX: x, clientY: y };
  ev.touches = [point];
  ev.changedTouches = [point];
  el.dispatchEvent(ev);
}

describe("attachFlickKey の方向クラス", () => {
  const setup = () => {
    const el = document.createElement("div");
    const resolveKey = (dx, dy, th) => (Math.hypot(dx, dy) >= th ? { key: "k" } : null);
    attachFlickKey(el, resolveKey, () => {});
    return el;
  };

  it("フリック中は方向クラスを付け、離すと外す", () => {
    const el = setup();
    touch(el, "touchstart", 100, 100);
    touch(el, "touchmove", 100, 40);
    expect(el.classList.contains("flick-dir-up")).toBe(true);
    touch(el, "touchmove", 160, 100);
    expect(el.classList.contains("flick-dir-up")).toBe(false);
    expect(el.classList.contains("flick-dir-right")).toBe(true);
    touch(el, "touchend", 160, 100);
    expect(el.className).not.toMatch(/flick-dir/);
  });

  it("しきい値未満では付けない", () => {
    const el = setup();
    touch(el, "touchstart", 100, 100);
    touch(el, "touchmove", 105, 100);
    expect(el.className).not.toMatch(/flick-dir/);
  });
});

describe("flick-direction", () => {
  it("resolveFlickDirection は離したときと同じ判定で向きを返す", async () => {
    const { resolveFlickDirection, dominantFlickDirection } = await import("../../ui/utils/flick-direction.ts");
    expect(resolveFlickDirection(0, -50, 40)).toBe("up");
    expect(resolveFlickDirection(0, 50, 40)).toBe("down");
    expect(resolveFlickDirection(-50, 10, 40)).toBe("left");
    expect(resolveFlickDirection(50, -10, 40)).toBe("right");
    expect(resolveFlickDirection(10, 10, 40)).toBeNull();
    expect(resolveFlickDirection(50, 50, 40)).toBeNull();
    expect(dominantFlickDirection(5, 5)).toBe("down");
  });

  it("フリック中は flicking クラスが付き、タップに戻ると外れる", async () => {
    const { showFlickDirection } = await import("../../ui/utils/flick-direction.ts");
    const el = document.createElement("div");
    showFlickDirection(el, "left");
    expect(el.classList.contains("flicking")).toBe(true);
    expect(el.classList.contains("flick-dir-left")).toBe(true);
    showFlickDirection(el, null);
    expect(el.className).toBe("");
  });
});

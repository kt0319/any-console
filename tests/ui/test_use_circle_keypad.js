// @vitest-environment happy-dom
// @ts-nocheck
import { describe, it, expect, beforeEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useCircleKeypad } from "../../ui/composables/useCircleKeypad.ts";
import { useCircleKeypadConfigStore } from "../../ui/stores/circle-keypad-config.ts";
import { SPECIAL_POSITIONS } from "../../ui/utils/circle-keypad-geometry.ts";

describe("useCircleKeypad: コーナーアクション None", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("action が空のコーナーはヒット領域内でも activeId にならない", () => {
    const config = useCircleKeypadConfigStore();
    config.specials = [
      { label: "", action: "", payload: null },
      { label: "Jobs", action: "git:openFileModal", payload: { pane: "jobs" } },
      { label: "", action: "", payload: null },
      { label: "", action: "", payload: null },
    ];

    const pad = useCircleKeypad();
    pad.open(0, 0);

    // 左上（specials[0], action なし）: ヒット領域内でも activeId は立たない
    const topLeft = SPECIAL_POSITIONS[0];
    pad.update(topLeft.offsetX, topLeft.offsetY);
    expect(pad.state.activeId).toBeNull();

    // 右上（specials[1], action あり）: 通常通りヒットする
    const topRight = SPECIAL_POSITIONS[1];
    pad.update(topRight.offsetX, topRight.offsetY);
    expect(pad.state.activeId).toBe("special:1");
  });

  it("computed specials は action 空でもエントリ自体は保持する（位置インデックス整合のため）", () => {
    const config = useCircleKeypadConfigStore();
    config.specials = [
      { label: "", action: "", payload: null },
      { label: "Jobs", action: "git:openFileModal", payload: { pane: "jobs" } },
      { label: "", action: "", payload: null },
      { label: "", action: "", payload: null },
    ];

    const pad = useCircleKeypad();
    expect(pad.specials.value).toHaveLength(4);
    expect(pad.specials.value[0].action).toBe("");
    expect(pad.specials.value[1].action).toBe("git:openFileModal");
  });

  it("PageUp / PageDown を ANSI シーケンスとしてターミナルへ送る", () => {
    const config = useCircleKeypadConfigStore();
    config.keys = [
      { key: "PageUp", ctrl: false, shift: false, alt: false, label: "PgUp" },
      { key: "PageDown", ctrl: false, shift: false, alt: false, label: "PgDn" },
      { key: "", ctrl: false, shift: false, alt: false, label: "" },
      { key: "", ctrl: false, shift: false, alt: false, label: "" },
      { key: "", ctrl: false, shift: false, alt: false, label: "" },
      { key: "", ctrl: false, shift: false, alt: false, label: "" },
      { key: "", ctrl: false, shift: false, alt: false, label: "" },
      { key: "", ctrl: false, shift: false, alt: false, label: "" },
    ];
    const sent = [];
    const tab = {
      ws: {
        readyState: WebSocket.OPEN,
        send: vi.fn((bytes) => sent.push(new TextDecoder().decode(bytes))),
      },
    };

    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.state.activeId = "key:0";
    pad.commitAndClose(tab);
    pad.open(0, 0);
    pad.state.activeId = "key:1";
    pad.commitAndClose(tab);

    expect(sent).toEqual(["\x1b[5~", "\x1b[6~"]);
  });

  it("Wheel / Scroll の特殊操作は別経路で xterm scrollback を動かす", () => {
    const config = useCircleKeypadConfigStore();
    config.specials = [
      { label: "Wheel Up", action: "terminal:wheelUp", payload: null },
      { label: "Wheel Down", action: "terminal:wheelDown", payload: null },
      { label: "Scroll Up", action: "terminal:scrollUp", payload: null },
      { label: "Scroll Down", action: "terminal:scrollDown", payload: null },
    ];
    const scrollLines = vi.fn();
    const wheelEvents = [];
    const element = document.createElement("div");
    element.addEventListener("wheel", (event) => {
      wheelEvents.push({
        deltaMode: event.deltaMode,
        deltaY: event.deltaY,
      });
    });
    const tab = { term: { element, scrollLines } };

    const pad = useCircleKeypad();
    for (const idx of [0, 1, 2, 3]) {
      pad.open(0, 0);
      pad.state.activeId = `special:${idx}`;
      pad.commitAndClose(tab);
    }

    expect(wheelEvents).toEqual([
      { deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: -80 },
      { deltaMode: WheelEvent.DOM_DELTA_LINE, deltaY: 80 },
    ]);
    expect(scrollLines.mock.calls).toEqual([[-20], [20]]);
  });
});

describe("useCircleKeypad: Shift 層", () => {
  const blank = { key: "", ctrl: false, shift: false, alt: false, label: "" };
  const key = (name) => ({ key: name, ctrl: false, shift: false, alt: false, label: name });

  beforeEach(() => {
    setActivePinia(createPinia());
    const config = useCircleKeypadConfigStore();
    config.keys = [key("a"), ...Array(7).fill(blank)];
    config.shiftKeys = [key("b"), ...Array(7).fill(blank)];
  });

  it("通常は keys、Shift 層では shiftKeys のラベルを返す", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    expect(pad.keys.value[0].label).toBe("a");
    pad.toggleShiftLayer();
    expect(pad.keys.value[0].label).toBe("b");
    pad.toggleShiftLayer();
    expect(pad.keys.value[0].label).toBe("a");
  });

  it("Shift 層で確定すると、通常ではなく shiftKeys のキーを送る", () => {
    const config = useCircleKeypadConfigStore();
    config.keys = [key("a"), ...Array(7).fill(blank)];
    config.shiftKeys = [key("b"), ...Array(7).fill(blank)];
    const sent = [];
    const tab = { ws: { readyState: WebSocket.OPEN, send: vi.fn((bytes) => sent.push(new TextDecoder().decode(bytes))) } };

    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.toggleShiftLayer();
    pad.state.activeId = "key:0";
    pad.commitAndClose(tab);

    expect(sent).toEqual(["b"]);
  });

  it("Shift 層に割り当てがひとつもなければ、切り替えない", () => {
    const config = useCircleKeypadConfigStore();
    config.shiftKeys = Array(8).fill(blank);
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.toggleShiftLayer();
    expect(pad.state.shiftLayer).toBe(false);
    expect(pad.keys.value[0].label).toBe("a");
  });

  it("キーパッドが出ていなければ Shift 層にしない", () => {
    const pad = useCircleKeypad();
    pad.toggleShiftLayer();
    expect(pad.state.shiftLayer).toBe(false);
  });

  it("確定・キャンセル・開き直しで通常に戻る", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.toggleShiftLayer();
    pad.commitAndClose(null);
    expect(pad.state.shiftLayer).toBe(false);

    pad.open(0, 0);
    pad.toggleShiftLayer();
    pad.cancel();
    expect(pad.state.shiftLayer).toBe(false);

    pad.open(0, 0);
    pad.toggleShiftLayer();
    pad.open(0, 0);
    expect(pad.state.shiftLayer).toBe(false);
  });
});


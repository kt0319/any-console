// @vitest-environment happy-dom
// @ts-nocheck
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useCircleKeypad } from "../../ui/composables/useCircleKeypad.ts";
import { useCircleKeypadConfigStore } from "../../ui/stores/circle-keypad-config.ts";
import { SPECIAL_POSITIONS } from "../../ui/utils/circle-keypad-geometry.ts";
import { REPEAT_DELAY, REPEAT_INTERVAL, MIN_REPEAT_INTERVAL, REPEAT_ACCELERATION, CIRCLE_KEYPAD_SHIFT_RELEASE_GRACE_MS } from "../../ui/utils/constants.ts";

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
    pad.setShiftLayer(true);
    expect(pad.keys.value[0].label).toBe("b");
    pad.setShiftLayer(false);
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
    pad.setShiftLayer(true);
    pad.state.activeId = "key:0";
    pad.commitAndClose(tab);

    expect(sent).toEqual(["b"]);
  });

  it("Shift 層に割り当てがひとつもなければ、Shift 層にしない", () => {
    const config = useCircleKeypadConfigStore();
    config.shiftKeys = Array(8).fill(blank);
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.setShiftLayer(true);
    expect(pad.state.shiftLayer).toBe(false);
    expect(pad.keys.value[0].label).toBe("a");
  });

  it("キーパッドが出ていなければ Shift 層にしない", () => {
    const pad = useCircleKeypad();
    pad.setShiftLayer(true);
    expect(pad.state.shiftLayer).toBe(false);
  });

  describe("両方の指を離すとき、Shift の指が先に離れた", () => {
    let sent;
    let tab;

    beforeEach(() => {
      vi.useFakeTimers();
      sent = [];
      tab = { ws: { readyState: WebSocket.OPEN, send: vi.fn((bytes) => sent.push(new TextDecoder().decode(bytes))) } };
    });

    afterEach(() => vi.useRealTimers());

    function releaseShiftThenCommit(delayMs) {
      const pad = useCircleKeypad();
      pad.open(0, 0);
      pad.setShiftLayer(true);
      pad.state.activeId = "key:0";
      pad.setShiftLayer(false);
      expect(pad.keys.value[0].label).toBe("a");
      vi.advanceTimersByTime(delayMs);
      pad.commitAndClose(tab);
      return pad;
    }

    it("直後にもう一方も離せば、Shift のキーを送る", () => {
      releaseShiftThenCommit(CIRCLE_KEYPAD_SHIFT_RELEASE_GRACE_MS);
      expect(sent).toEqual(["b"]);
    });

    it("時間をおいて離せば、通常のキーを送る", () => {
      releaseShiftThenCommit(CIRCLE_KEYPAD_SHIFT_RELEASE_GRACE_MS + 1);
      expect(sent).toEqual(["a"]);
    });

    it("次に開いたキーパッドには持ち越さない", () => {
      const pad = releaseShiftThenCommit(0);
      pad.open(0, 0);
      pad.state.activeId = "key:0";
      pad.commitAndClose(tab);
      expect(sent).toEqual(["b", "a"]);
    });
  });

  it("確定・キャンセル・開き直しで通常に戻る", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.setShiftLayer(true);
    pad.commitAndClose(null);
    expect(pad.state.shiftLayer).toBe(false);

    pad.open(0, 0);
    pad.setShiftLayer(true);
    pad.cancel();
    expect(pad.state.shiftLayer).toBe(false);

    pad.open(0, 0);
    pad.setShiftLayer(true);
    pad.open(0, 0);
    expect(pad.state.shiftLayer).toBe(false);
  });
});

describe("useCircleKeypad: キーのリピート", () => {
  const blank = { key: "", ctrl: false, shift: false, alt: false, label: "", repeat: false };
  const key = (name, repeat) => ({ key: name, ctrl: false, shift: false, alt: false, label: name, repeat });
  let sent;
  let tab;

  beforeEach(() => {
    vi.useFakeTimers();
    setActivePinia(createPinia());
    const config = useCircleKeypadConfigStore();
    config.keys = [key("a", true), key("b", false), ...Array(6).fill(blank)];
    config.shiftKeys = [key("c", true), ...Array(7).fill(blank)];
    sent = [];
    tab = { ws: { readyState: WebSocket.OPEN, send: vi.fn((bytes) => sent.push(new TextDecoder().decode(bytes))) } };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // 北（key:0）は真上、北東（key:1）は右上。
  const north = [0, -60];
  const northEast = [42, -42];

  it("repeat が ON の方向で指を止めると、遅延のあとに 1 回送り、その後は加速しながら送り続ける", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.update(...north, tab);
    expect(sent).toEqual([]);

    vi.advanceTimersByTime(REPEAT_DELAY);
    expect(sent).toEqual(["a"]);

    vi.advanceTimersByTime(REPEAT_INTERVAL);
    expect(sent).toHaveLength(2);
    vi.advanceTimersByTime(REPEAT_INTERVAL - REPEAT_ACCELERATION);
    expect(sent).toHaveLength(3);
    vi.advanceTimersByTime(REPEAT_INTERVAL - REPEAT_ACCELERATION * 2);
    expect(sent).toHaveLength(4);
  });

  it("間隔は最短まで縮み、それより短くならない", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.update(...north, tab);
    vi.advanceTimersByTime(REPEAT_DELAY + 10_000);
    const before = sent.length;
    vi.advanceTimersByTime(MIN_REPEAT_INTERVAL * 10);
    expect(sent.length - before).toBe(10);
  });

  it("リピートが始まっていたら、指を離したときに追加で送らず、止める", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.update(...north, tab);
    vi.advanceTimersByTime(REPEAT_DELAY);
    pad.commitAndClose(tab);
    expect(sent).toEqual(["a"]);

    vi.advanceTimersByTime(REPEAT_INTERVAL * 5);
    expect(sent).toEqual(["a"]);
  });

  it("リピートが始まる前に離したら、これまでどおり 1 回だけ送る", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.update(...north, tab);
    vi.advanceTimersByTime(REPEAT_DELAY - 1);
    pad.commitAndClose(tab);
    expect(sent).toEqual(["a"]);

    vi.advanceTimersByTime(REPEAT_DELAY * 2);
    expect(sent).toEqual(["a"]);
  });

  it("repeat が OFF の方向では、止めていても繰り返さず、離したときに 1 回だけ送る", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.update(...northEast, tab);
    vi.advanceTimersByTime(REPEAT_DELAY * 3);
    expect(sent).toEqual([]);
    pad.commitAndClose(tab);
    expect(sent).toEqual(["b"]);
  });

  it("別の方向へ動かしたらリピートを止める", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.update(...north, tab);
    vi.advanceTimersByTime(REPEAT_DELAY);
    pad.update(...northEast, tab);
    vi.advanceTimersByTime(REPEAT_INTERVAL * 5);
    expect(sent).toEqual(["a"]);
  });

  it("キャンセルでリピートを止める", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.update(...north, tab);
    vi.advanceTimersByTime(REPEAT_DELAY);
    pad.cancel();
    vi.advanceTimersByTime(REPEAT_INTERVAL * 5);
    expect(sent).toEqual(["a"]);
  });

  it("Shift 層に切り替えたら、その層のキーで、リピートを数え直す", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.update(...north, tab);
    vi.advanceTimersByTime(REPEAT_DELAY - 1);
    pad.setShiftLayer(true);
    vi.advanceTimersByTime(REPEAT_DELAY - 1);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(["c"]);
  });

  it("Shift 層でリピートした後、Shift の指が先に離れても、離したときには何も送らない", () => {
    const pad = useCircleKeypad();
    pad.open(0, 0);
    pad.setShiftLayer(true);
    pad.update(...north, tab);
    vi.advanceTimersByTime(REPEAT_DELAY);
    pad.setShiftLayer(false);
    pad.commitAndClose(tab);
    expect(sent).toEqual(["c"]);
  });
});


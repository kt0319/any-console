// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ref } from "vue";
import { setActivePinia, createPinia } from "pinia";
import { useTerminalPaneGestures } from "../../ui/composables/useTerminalPaneGestures.ts";
import { useLayoutStore } from "../../ui/stores/layout.ts";

function makeTouchStart(x, y) {
  return { touches: [{ clientX: x, clientY: y }], target: document.createElement("div") };
}

function makeTouchMove(x, y) {
  return { touches: [{ clientX: x, clientY: y }], target: document.createElement("div") };
}

function makeGestures({ isActive }) {
  const circleKeypad = { enabled: true, state: { visible: false }, open: vi.fn(), update: vi.fn() };
  const onSelectPane = vi.fn();
  const gestures = useTerminalPaneGestures({
    tab: ref({ id: 1, term: null }),
    pillEl: ref(null),
    circleKeypad,
    isActive: ref(isActive),
    paneIndex: ref(2),
    onSelectPane,
  });
  return { gestures, circleKeypad, onSelectPane };
}

beforeEach(() => {
  setActivePinia(createPinia());
});

describe("useTerminalPaneGestures: 分割中の非アクティブペインでのサークルキーパッド", () => {
  it("非アクティブペインでのスワイプはそのペインをアクティブにしてからサークルキーパッドを開く", () => {
    const layoutStore = useLayoutStore();
    layoutStore.isSplitMode = true;
    const { gestures, circleKeypad, onSelectPane } = makeGestures({ isActive: false });

    gestures.onTouchStart(makeTouchStart(100, 100));
    gestures.onTouchMove(makeTouchMove(100, 150)); // 50px上下移動 > CIRCLE_KEYPAD_TRIGGER_PX(36)

    expect(onSelectPane).toHaveBeenCalledWith(2);
    expect(circleKeypad.open).toHaveBeenCalledWith(100, 100);
  });

  it("アクティブペインでのスワイプはペイン切替えを呼ばずサークルキーパッドを開く", () => {
    const layoutStore = useLayoutStore();
    layoutStore.isSplitMode = true;
    const { gestures, circleKeypad, onSelectPane } = makeGestures({ isActive: true });

    gestures.onTouchStart(makeTouchStart(100, 100));
    gestures.onTouchMove(makeTouchMove(100, 150));

    expect(onSelectPane).not.toHaveBeenCalled();
    expect(circleKeypad.open).toHaveBeenCalledWith(100, 100);
  });

  it("分割中でなければペイン切替えは呼ばずサークルキーパッドを開く", () => {
    const layoutStore = useLayoutStore();
    layoutStore.isSplitMode = false;
    const { gestures, circleKeypad, onSelectPane } = makeGestures({ isActive: false });

    gestures.onTouchStart(makeTouchStart(100, 100));
    gestures.onTouchMove(makeTouchMove(100, 150));

    expect(onSelectPane).not.toHaveBeenCalled();
    expect(circleKeypad.open).toHaveBeenCalledWith(100, 100);
  });
});

describe("useTerminalPaneGestures: 右クリックドラッグでのサークルキーパッド", () => {
  function fireDocument(type, init) {
    document.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }));
  }

  it("右クリック以外のボタンではドラッグを開始しない", () => {
    const { gestures, circleKeypad } = makeGestures({ isActive: true });
    gestures.onMouseDown({ button: 0, target: document.createElement("div") });
    fireDocument("mousemove", { clientX: 150, clientY: 150 });
    expect(circleKeypad.open).not.toHaveBeenCalled();
  });

  it("右クリック+ドラッグでサークルキーパッドを開き、mouseupでcommitAndCloseする", () => {
    const layoutStore = useLayoutStore();
    layoutStore.isSplitMode = false;
    const circleKeypad = { enabled: true, state: { visible: false }, open: vi.fn(), update: vi.fn(), commitAndClose: vi.fn() };
    const tab = ref({ id: 1, term: null });
    const gestures = useTerminalPaneGestures({
      tab, pillEl: ref(null), circleKeypad, isActive: ref(true), paneIndex: ref(0), onSelectPane: vi.fn(),
    });

    gestures.onMouseDown({ button: 2, clientX: 100, clientY: 100, target: document.createElement("div") });
    circleKeypad.state.visible = false;
    fireDocument("mousemove", { clientX: 100, clientY: 150 }); // 50px > CIRCLE_KEYPAD_TRIGGER_PX(36)
    expect(circleKeypad.open).toHaveBeenCalledWith(100, 100);

    circleKeypad.state.visible = true;
    fireDocument("mousemove", { clientX: 100, clientY: 160 });
    expect(circleKeypad.update).toHaveBeenCalledWith(100, 160, expect.anything());

    fireDocument("mouseup", {});
    expect(circleKeypad.commitAndClose).toHaveBeenCalledWith(tab.value);
  });

  it("分割中の非アクティブペインでは右クリックドラッグでもそのペインをアクティブにする", () => {
    const layoutStore = useLayoutStore();
    layoutStore.isSplitMode = true;
    const { gestures, circleKeypad, onSelectPane } = makeGestures({ isActive: false });

    gestures.onMouseDown({ button: 2, clientX: 100, clientY: 100, target: document.createElement("div") });
    fireDocument("mousemove", { clientX: 100, clientY: 150 });

    expect(onSelectPane).toHaveBeenCalledWith(2);
    expect(circleKeypad.open).toHaveBeenCalledWith(100, 100);
  });

  it("onContextMenuはデフォルトのコンテキストメニューを抑止する", () => {
    const { gestures } = makeGestures({ isActive: true });
    const preventDefault = vi.fn();
    gestures.onContextMenu({ target: document.createElement("div"), preventDefault });
    expect(preventDefault).toHaveBeenCalled();
  });
});

describe("useTerminalPaneGestures: 2本目の指での Shift 層", () => {
  const target = () => document.createElement("div");
  const finger = (id, x, y) => ({ identifier: id, clientX: x, clientY: y });

  function makeKeypadGestures() {
    const circleKeypad = {
      enabled: true,
      state: { visible: false },
      open: vi.fn(function open() { this.state.visible = true; }),
      update: vi.fn(),
      toggleShiftLayer: vi.fn(),
      commitAndClose: vi.fn(function commit() { this.state.visible = false; }),
      cancel: vi.fn(),
    };
    const gestures = useTerminalPaneGestures({
      tab: ref({ id: 1, term: null }),
      pillEl: ref(null),
      circleKeypad,
      isActive: ref(true),
      paneIndex: ref(0),
      onSelectPane: vi.fn(),
    });
    return { gestures, circleKeypad };
  }

  function openKeypad(gestures) {
    gestures.onTouchStart({ touches: [finger(1, 100, 100)], target: target() });
    gestures.onTouchMove({ touches: [finger(1, 100, 150)], target: target() });
  }

  it("キーパッドが出ている間に2本目の指を置くたびに切り替え、離しても戻さない", () => {
    const { gestures, circleKeypad } = makeKeypadGestures();
    openKeypad(gestures);

    gestures.onTouchStart({ touches: [finger(1, 100, 150), finger(2, 200, 200)], target: target() });
    expect(circleKeypad.toggleShiftLayer).toHaveBeenCalledTimes(1);

    gestures.onTouchEnd({ touches: [finger(1, 100, 150)], changedTouches: [finger(2, 200, 200)] });
    expect(circleKeypad.toggleShiftLayer).toHaveBeenCalledTimes(1);
    expect(circleKeypad.commitAndClose).not.toHaveBeenCalled();

    gestures.onTouchStart({ touches: [finger(1, 100, 150), finger(3, 220, 220)], target: target() });
    expect(circleKeypad.toggleShiftLayer).toHaveBeenCalledTimes(2);
  });

  it("2本目の指を置いても、1本目の動きが起点やキーパッドの位置を変えない", () => {
    const { gestures, circleKeypad } = makeKeypadGestures();
    openKeypad(gestures);
    circleKeypad.open.mockClear();

    gestures.onTouchStart({ touches: [finger(1, 100, 150), finger(2, 200, 200)], target: target() });
    gestures.onTouchMove({ touches: [finger(1, 120, 160), finger(2, 210, 210)], target: target() });

    expect(circleKeypad.open).not.toHaveBeenCalled();
    expect(circleKeypad.update).toHaveBeenLastCalledWith(120, 160, expect.anything());
  });

  it("1本目の指を離したら確定して閉じ、残った指でキーパッドを開き直さない", () => {
    const { gestures, circleKeypad } = makeKeypadGestures();
    openKeypad(gestures);
    gestures.onTouchStart({ touches: [finger(1, 100, 150), finger(2, 200, 200)], target: target() });

    gestures.onTouchEnd({ touches: [finger(2, 200, 200)], changedTouches: [finger(1, 100, 150)] });
    expect(circleKeypad.commitAndClose).toHaveBeenCalledTimes(1);

    circleKeypad.open.mockClear();
    gestures.onTouchMove({ touches: [finger(2, 300, 300)], target: target() });
    expect(circleKeypad.open).not.toHaveBeenCalled();
  });

  it("2本指を置いたまま出したら、開くと同時に Shift 層へ切り替える", () => {
    const { gestures, circleKeypad } = makeKeypadGestures();
    gestures.onTouchStart({ touches: [finger(1, 100, 100)], changedTouches: [finger(1, 100, 100)], target: target() });
    gestures.onTouchStart({ touches: [finger(1, 100, 100), finger(2, 200, 200)], changedTouches: [finger(2, 200, 200)], target: target() });
    circleKeypad.toggleShiftLayer.mockClear();

    gestures.onTouchMove({ touches: [finger(1, 100, 150), finger(2, 200, 200)], target: target() });
    gestures.onTouchMove({ touches: [finger(1, 100, 160), finger(2, 200, 200)], target: target() });
    expect(circleKeypad.open).toHaveBeenCalledWith(100, 100);
    expect(circleKeypad.toggleShiftLayer).toHaveBeenCalledTimes(1);
  });

  it("2本目を離してから動かしたら、通常の層で開く", () => {
    const { gestures, circleKeypad } = makeKeypadGestures();
    gestures.onTouchStart({ touches: [finger(1, 100, 100)], changedTouches: [finger(1, 100, 100)], target: target() });
    gestures.onTouchStart({ touches: [finger(1, 100, 100), finger(2, 200, 200)], changedTouches: [finger(2, 200, 200)], target: target() });
    gestures.onTouchEnd({ touches: [finger(1, 100, 100)], changedTouches: [finger(2, 200, 200)] });
    circleKeypad.toggleShiftLayer.mockClear();

    gestures.onTouchMove({ touches: [finger(1, 100, 150)], target: target() });
    expect(circleKeypad.open).toHaveBeenCalledWith(100, 100);
    expect(circleKeypad.toggleShiftLayer).not.toHaveBeenCalled();
  });

  it("2本が同時に触れても、1本目の位置を起点にして Shift 層で開く", () => {
    const { gestures, circleKeypad } = makeKeypadGestures();
    const both = [finger(1, 100, 100), finger(2, 200, 200)];
    gestures.onTouchStart({ touches: both, changedTouches: both, target: target() });
    gestures.onTouchMove({ touches: [finger(1, 100, 150), finger(2, 200, 200)], target: target() });
    expect(circleKeypad.open).toHaveBeenCalledWith(100, 100);
    expect(circleKeypad.toggleShiftLayer).toHaveBeenCalledTimes(1);
  });

  it("1本目を押さえたまま2本目をスワイプしたら、2本目の位置を起点に Shift 層で開いて操作する", () => {
    const { gestures, circleKeypad } = makeKeypadGestures();
    gestures.onTouchStart({ touches: [finger(1, 100, 100)], changedTouches: [finger(1, 100, 100)], target: target() });
    gestures.onTouchStart({ touches: [finger(1, 100, 100), finger(2, 200, 200)], changedTouches: [finger(2, 200, 200)], target: target() });
    circleKeypad.toggleShiftLayer.mockClear();

    gestures.onTouchMove({ touches: [finger(1, 101, 101), finger(2, 200, 260)], target: target() });
    expect(circleKeypad.open).toHaveBeenCalledWith(200, 200);
    expect(circleKeypad.toggleShiftLayer).toHaveBeenCalledTimes(1);
    expect(circleKeypad.update).toHaveBeenLastCalledWith(200, 260, expect.anything());

    gestures.onTouchEnd({ touches: [finger(1, 101, 101)], changedTouches: [finger(2, 200, 260)] });
    expect(circleKeypad.commitAndClose).toHaveBeenCalledTimes(1);
    gestures.onTouchEnd({ touches: [], changedTouches: [finger(1, 101, 101)] });
    expect(circleKeypad.commitAndClose).toHaveBeenCalledTimes(1);
  });
});

import { describe, it, expect } from "vitest";
import { layoutPreviewModel, previewRowOrder, previewSidebarRowCount } from "../../ui/utils/layout-preview.ts";
import { DEFAULT_LAYOUT_PREFS } from "../../ui/utils/layout-prefs.ts";

describe("layoutPreviewModel", () => {
  it("広い画面は、広い画面用の設定から作る", () => {
    const model = layoutPreviewModel({
      ...DEFAULT_LAYOUT_PREFS,
      wideTabPosition: "bottom",
      wideTitleBarPosition: "top",
      wideKeyboardBarMode: "sidebar",
      wideInfoPillMode: "bar-bottom",
    }, "wide");
    expect(model).toEqual({
      screen: "wide",
      tabAtBottom: true,
      titleBar: "top",
      keyboardBar: "sidebar",
      pill: { kind: "bar", position: "bottom" },
    });
  });

  it("狭い画面は、狭い画面用の設定から作り、キーボードバーは出すなら全幅", () => {
    const on = layoutPreviewModel({ ...DEFAULT_LAYOUT_PREFS, narrowKeyboardBar: true, narrowInfoPillMode: "float-top" }, "narrow");
    expect(on).toMatchObject({ screen: "narrow", keyboardBar: "full", pill: { kind: "float", position: "top" } });
    expect(layoutPreviewModel({ ...DEFAULT_LAYOUT_PREFS, narrowKeyboardBar: false }, "narrow").keyboardBar).toBe("off");
  });

  it("ピルが off のときは、図にピルを描かない", () => {
    expect(layoutPreviewModel({ ...DEFAULT_LAYOUT_PREFS, wideInfoPillMode: "off" }, "wide").pill).toEqual({ kind: "off" });
  });
});

describe("previewRowOrder", () => {
  const model = (overrides) => ({ screen: "wide", tabAtBottom: false, titleBar: "off", keyboardBar: "off", pill: { kind: "off" }, ...overrides });

  it("キーボードバーは、タブバーが上でも下でも、ターミナルのすぐ下", () => {
    expect(previewRowOrder(model({ tabAtBottom: false, keyboardBar: "sidebar" }))).toEqual(["tabs", "content", "keys"]);
    expect(previewRowOrder(model({ tabAtBottom: true, keyboardBar: "sidebar" }))).toEqual(["content", "keys", "tabs"]);
  });

  it("タイトルバーは、上なら最上段、下なら最下段", () => {
    expect(previewRowOrder(model({ titleBar: "top", tabAtBottom: true }))).toEqual(["title", "content", "tabs"]);
    expect(previewRowOrder(model({ titleBar: "bottom", tabAtBottom: true, keyboardBar: "full" }))).toEqual(["content", "keys", "tabs", "title"]);
  });
});

describe("previewSidebarRowCount", () => {
  const rows = ["tabs", "content", "keys", "title"];

  it("全幅のキーボードバーの手前まで。それ以外は全行。狭い画面には無い", () => {
    expect(previewSidebarRowCount({ screen: "wide", keyboardBar: "full" }, rows)).toBe(2);
    expect(previewSidebarRowCount({ screen: "wide", keyboardBar: "sidebar" }, rows)).toBe(4);
    expect(previewSidebarRowCount({ screen: "narrow", keyboardBar: "full" }, rows)).toBe(0);
  });
});

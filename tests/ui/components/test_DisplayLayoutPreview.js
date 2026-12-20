// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import DisplayLayoutPreview from "../../../ui/components/DisplayLayoutPreview.vue";
import { DEFAULT_LAYOUT_PREFS } from "../../../ui/utils/layout-prefs.ts";

const render = (screen, overrides) => mount(DisplayLayoutPreview, { props: { screen, prefs: { ...DEFAULT_LAYOUT_PREFS, ...overrides } } });
const rowKinds = (wrapper) => wrapper.findAll(".layout-preview-cell").map((cell) => ["title", "tabs", "keys", "content"].find((kind) => cell.classes(`layout-preview-${kind}`)));

describe("DisplayLayoutPreview", () => {
  it("広い画面は、サイドバーを描き、設定の位置にタブバーを置く", () => {
    const top = render("wide", { wideTabPosition: "top" });
    expect(top.find(".layout-preview-sidebar").exists()).toBe(true);
    expect(rowKinds(top)[0]).toBe("tabs");
    expect(rowKinds(render("wide", { wideTabPosition: "bottom" })).at(-1)).toBe("tabs");
  });

  it("狭い画面にはサイドバーが無い", () => {
    expect(render("narrow", {}).find(".layout-preview-sidebar").exists()).toBe(false);
  });

  it("キーボードバーは、タブバーが下でも、ターミナルのすぐ下（タブバーより上）に出る", () => {
    const bottomTabs = render("narrow", { narrowTabPosition: "bottom", narrowTitleBarPosition: "bottom", narrowKeyboardBar: true });
    expect(rowKinds(bottomTabs)).toEqual(["content", "keys", "tabs", "title"]);
    const topTabs = render("narrow", { narrowTabPosition: "top", narrowTitleBarPosition: "off", narrowKeyboardBar: true });
    expect(rowKinds(topTabs)).toEqual(["tabs", "content", "keys"]);
    expect(rowKinds(render("narrow", { narrowKeyboardBar: false }))).not.toContain("keys");
  });

  it("広い画面のキーボードバーは、全幅ならサイドバーの下にも広がり、サイドバー下ならサイドバーを避ける", () => {
    const full = render("wide", { wideTabPosition: "top", wideKeyboardBarMode: "full" });
    const keysFull = full.find(".layout-preview-keys").attributes("style");
    expect(keysFull).toContain("grid-column: 1 / -1");
    expect(full.find(".layout-preview-sidebar").attributes("style")).toContain("grid-row: 1 / 3");

    const beside = render("wide", { wideTabPosition: "top", wideKeyboardBarMode: "sidebar" });
    expect(beside.find(".layout-preview-keys").attributes("style")).toContain("grid-column: 2");
    expect(beside.find(".layout-preview-sidebar").attributes("style")).toContain("grid-row: 1 / 4");
    expect(render("wide", { wideKeyboardBarMode: "off" }).find(".layout-preview-keys").exists()).toBe(false);
  });

  it("ピルは、フロートなら浮かせ、バーなら帯で描く", () => {
    expect(render("wide", { wideInfoPillMode: "float-top" }).find(".layout-preview-pill-float-top").exists()).toBe(true);
    expect(render("wide", { wideInfoPillMode: "bar-bottom" }).find(".layout-preview-pill-bar-bottom").exists()).toBe(true);
    const off = render("wide", { wideInfoPillMode: "off" });
    expect(off.find(".layout-preview-pill-float").exists() || off.find(".layout-preview-pill-bar").exists()).toBe(false);
  });
});

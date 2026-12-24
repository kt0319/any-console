import { describe, it, expect } from "vitest";
import { initialsForName, sanitizeLetters, letterBackground, letterForeground } from "../../ui/utils/letter-icon.ts";
import { renderIconStr } from "../../ui/utils/render-icon.ts";

describe("initialsForName", () => {
  it.each([
    ["any-console", "AC"],
    ["home_dash", "HD"],
    ["contexts", "CO"],
    ["メモ帳", "メ"],
    ["--", ""],
  ])("%s は %s", (name, expected) => {
    expect(initialsForName(name)).toBe(expected);
  });
});

describe("sanitizeLetters", () => {
  it("文字と数字だけを2文字まで残す", () => {
    expect(sanitizeLetters("<b>x")).toBe("bx");
    expect(sanitizeLetters("abc")).toBe("ab");
  });
});

describe("letterForeground", () => {
  it("明るい背景では黒、暗い背景では白にする", () => {
    expect(letterForeground("#ffffff")).toBe("#000000");
    expect(letterForeground("#333")).toBe("#ffffff");
  });
});

describe("文字のアイコン", () => {
  it("auto は名前の頭文字を、名前で決まる色で描く", () => {
    const html = renderIconStr("auto:any-console", "", 18);
    expect(html).toContain(">AC</span>");
    expect(html).toContain(`background:${letterBackground("any-console")}`);
  });

  it("text は指定の文字と色で描く", () => {
    const html = renderIconStr("text:Xy", "#1e88e5", 18);
    expect(html).toContain(">Xy</span>");
    expect(html).toContain("background:#1e88e5");
  });

  it("タグは出力に混ざらず、描ける文字が無ければ空", () => {
    expect(renderIconStr('text:"><img', "")).toContain(">im</span>");
    expect(renderIconStr("auto:<>", "")).toBe("");
  });
});

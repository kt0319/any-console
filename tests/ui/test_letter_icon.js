import { describe, it, expect } from "vitest";
import { initialsForName, sanitizeLetters, letterBackground, letterForeground } from "../../ui/utils/letter-icon.ts";
import { renderIconStr } from "../../ui/utils/render-icon.ts";

describe("initialsForName", () => {
  it.each([
    ["any-console", "ac"],
    ["home_dash", "hd"],
    ["contexts", "co"],
    ["Contexts", "Co"],
    ["MyApp", "MA"],
    ["webUI", "wU"],
    ["APIServer", "AS"],
    ["home2Dash", "hD"],
    ["API", "AP"],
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
    expect(html).toContain(">ac</span>");
    expect(html).toContain(`background:${letterBackground("any-console")}`);
  });

  it("text は指定の文字と色で描く", () => {
    const html = renderIconStr("text:Xy", "#1e88e5", 18);
    expect(html).toContain(">Xy</span>");
    expect(html).toContain("background:#1e88e5");
  });

  it("ジョブは塗らない丸で描き、色の指定が無ければ文字色に合わせる", () => {
    const html = renderIconStr("job-auto:claude", "", 18);
    expect(html).toContain(">cl</span>");
    expect(html).toContain("letter-icon-job");
    const paint = `color-mix(in srgb, ${letterBackground("claude")} 65%, var(--text-primary))`;
    expect(html).toContain(`border:1.5px solid ${paint}`);
    expect(html).toContain(`color:${paint}`);
    expect(html).not.toContain("background:");
    expect(renderIconStr("job-text:Zz:claude", "#1e88e5", 18)).toContain("color:#1e88e5");
  });

  it("タグは出力に混ざらず、描ける文字が無ければ空", () => {
    expect(renderIconStr('text:"><img', "")).toContain(">im</span>");
    expect(renderIconStr("auto:<>", "")).toBe("");
  });
});

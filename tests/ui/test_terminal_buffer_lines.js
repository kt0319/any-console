import { describe, it, expect } from "vitest";
import { getFullBufferLines } from "../../ui/utils/terminal-buffer-text.ts";

function fakeTerm(cols, rows) {
  const lines = rows.map((text) => ({
    length: cols,
    translateToString: () => text.padEnd(cols, " "),
    getCell: (x) => {
      const ch = x < text.length ? text[x] : "";
      return { getChars: () => ch, getWidth: () => 1 };
    },
  }));
  return { cols, buffer: { active: { length: lines.length, getLine: (i) => lines[i] } } };
}

describe("getFullBufferLines", () => {
  it("末尾の空白と空行を落とし、画面幅いっぱいの行を filled にする", () => {
    const term = fakeTerm(8, ["abcdefgh", "ij   ", "", ""]);
    expect(getFullBufferLines(term)).toEqual([
      { text: "abcdefgh", filled: true },
      { text: "ij", filled: false },
    ]);
  });

  it("term が無ければ空配列", () => {
    expect(getFullBufferLines(null)).toEqual([]);
  });
});

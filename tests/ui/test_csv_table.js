import { describe, expect, it } from "vitest";
import { delimiterOfFileName, numericColumns, parseDelimited } from "../../ui/utils/csv-table.ts";

describe("delimiterOfFileName", () => {
  it("csv と tsv だけを表として扱う", () => {
    expect(delimiterOfFileName("/a/b.CSV")).toBe(",");
    expect(delimiterOfFileName("x.tsv")).toBe("\t");
    expect(delimiterOfFileName("x.txt")).toBeNull();
    expect(delimiterOfFileName("csv")).toBe(",");
  });
});

describe("parseDelimited", () => {
  it("基本の行と列に分ける（末尾の改行で空行を作らない）", () => {
    expect(parseDelimited("a,b\n1,2\n", ",", 100).rows).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("引用符内の区切り・改行・二重引用符を保つ", () => {
    const { rows } = parseDelimited('name,note\n"a,b","x\ny ""z"""\n', ",", 100);
    expect(rows[1]).toEqual(["a,b", 'x\ny "z"']);
  });

  it("CRLF と BOM を処理する", () => {
    expect(parseDelimited("﻿a,b\r\n1,2\r\n", ",", 100).rows).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("列数が揃わない行は空セルで埋める", () => {
    expect(parseDelimited("a,b,c\n1\n", ",", 100).rows).toEqual([["a", "b", "c"], ["1", "", ""]]);
  });

  it("TSV を読める", () => {
    expect(parseDelimited("a\tb\n1\t2", "\t", 100).rows).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("最大行数を超えたら打ち切って truncated を立てる", () => {
    const text = ["h", "1", "2", "3"].join("\n");
    const result = parseDelimited(text, ",", 2);
    expect(result.rows).toEqual([["h"], ["1"]]);
    expect(result.truncated).toBe(true);
  });

  it("ちょうど最大行数なら打ち切りにしない", () => {
    const result = parseDelimited("h\n1\n", ",", 2);
    expect(result.rows).toHaveLength(2);
    expect(result.truncated).toBe(false);
  });

  it("空文字は行なし", () => {
    expect(parseDelimited("", ",", 10).rows).toEqual([]);
  });
});

describe("numericColumns", () => {
  it("見出しを除く非空セルが全て数値の列だけ true", () => {
    const rows = [["id", "name", "price"], ["1", "a", "1.5"], ["2", "b", ""], ["-3", "c", "10"]];
    expect(numericColumns(rows)).toEqual([true, false, true]);
  });

  it("データ行が無い列は false", () => {
    expect(numericColumns([["a", "b"]])).toEqual([false, false]);
  });
});

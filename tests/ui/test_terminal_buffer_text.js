// @ts-check
import { describe, it, expect } from "vitest";
import {
  TERMINAL_URL_REGEX,
  findUrlInBuffer,
  findPathInBuffer,
  collectLinksInViewport,
  normalizeTerminalPath,
} from "../../ui/utils/terminal-buffer-text.ts";

function makeTerm({ lines, viewportY = 0, cols = 80, rows = 24, element = null }) {
  const lineObjects = lines.map((text) => ({
    length: text.length,
    getCell: (i) => ({ getChars: () => text[i] || " ", getWidth: () => 1 }),
    translateToString: () => text,
  }));
  return {
    cols,
    rows,
    element,
    buffer: {
      active: {
        viewportY,
        length: lineObjects.length,
        getLine: (i) => lineObjects[i] || null,
      },
    },
  };
}

describe("TERMINAL_URL_REGEX", () => {
  it("matches https URL", () => {
    const m = "open https://example.com/path here".match(TERMINAL_URL_REGEX);
    expect(m?.[0]).toBe("https://example.com/path");
  });

  it("matches www URL", () => {
    const m = "see www.example.com today".match(TERMINAL_URL_REGEX);
    expect(m?.[0]).toBe("www.example.com");
  });

  it("does not include trailing closing brackets", () => {
    const m = "(https://example.com/x)".match(TERMINAL_URL_REGEX);
    expect(m?.[0]).toBe("https://example.com/x");
  });

  it("stops at full-width parenthesis and CJK text", () => {
    // 日本語はスペースが無く、全角カッコは ASCII の ) ではないため、
    // 非ASCII終端が無いと後続テキストまで URL に飲み込まれる。
    const m = "は http://100.109.44.17:3900（Tailscale直）で稼働中".match(TERMINAL_URL_REGEX);
    expect(m?.[0]).toBe("http://100.109.44.17:3900");
  });
});

function makeTermWithRect({ lines, cols = 80, rows = 24, rect = { left: 0, top: 0, width: 800, height: 240 } }) {
  const lineObjects = lines.map((text) => ({
    length: text.length,
    isWrapped: false,
    getCell: (i) => ({ getChars: () => text[i] || " ", getWidth: () => 1 }),
    translateToString: () => text,
  }));
  const element = {
    querySelector: () => ({ getBoundingClientRect: () => rect }),
    getBoundingClientRect: () => rect,
  };
  return {
    cols,
    rows,
    element,
    buffer: {
      active: {
        viewportY: 0,
        length: lineObjects.length,
        getLine: (i) => lineObjects[i] || null,
      },
    },
  };
}

describe("findUrlInBuffer", () => {
  it("returns null when term has no element", () => {
    expect(findUrlInBuffer(null, 0, 0)).toBeNull();
    expect(findUrlInBuffer({ element: null }, 0, 0)).toBeNull();
  });

  it("次の行頭の箇条書きハイフンをURL末尾に含めない", () => {
    const lines = ["  https://example.com/pullRequests/285", "- FE (frontend) PR #1517"];
    const term = makeTermWithRect({ lines, cols: 60, rows: 2, rect: { left: 0, top: 0, width: 600, height: 40 } });
    expect(findUrlInBuffer(term, 10 * 10 + 5, 5)).toBe("https://example.com/pullRequests/285");
  });

  it("折り返したURLの続き行頭の-は箇条書きとみなさず連結する", () => {
    const lines = ["  https://example.com/dw-joy", "  -src-api/pullRequests/285", "- FE (frontend)"];
    const term = makeTermWithRect({ lines, cols: 60, rows: 3, rect: { left: 0, top: 0, width: 600, height: 60 } });
    expect(findUrlInBuffer(term, 10 * 10 + 5, 5)).toBe("https://example.com/dw-joy-src-api/pullRequests/285");
  });

  it("returns null when click is far outside element bounds", () => {
    const term = makeTermWithRect({ lines: ["see https://example.com/"] });
    expect(findUrlInBuffer(term, -10, 0)).toBeNull();
    expect(findUrlInBuffer(term, 0, -10)).toBeNull();
    expect(findUrlInBuffer(term, 10000, 10000)).toBeNull();
  });

  it("矩形の下端をわずかにはみ出た座標でもクランプして検出する（長押し確定時のレイアウトずれ対策）", () => {
    const line = "see https://example.com/path here";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: { left: 0, top: 0, width: line.length * 10, height: 20 } });
    // URL の直上（x = 4*10+5）だが Y がわずかに矩形の下端をはみ出している。
    const url = findUrlInBuffer(term, 4 * 10 + 5, 25);
    expect(url).toBe("https://example.com/path");
  });

  it("矩形の左上をわずかにはみ出た座標でもクランプして検出する", () => {
    const line = "https://example.com/path here";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: { left: 0, top: 0, width: line.length * 10, height: 20 } });
    // URL先頭付近（col=0）だが X/Y ともにわずかに矩形の左上をはみ出している。
    const url = findUrlInBuffer(term, -3, -2);
    expect(url).toBe("https://example.com/path");
  });

  it("矩形の右端をわずかにはみ出た座標でもクランプして検出する", () => {
    const line = "see https://example.com/path";
    const width = line.length * 10;
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: { left: 0, top: 0, width, height: 20 } });
    // URL末尾付近だが X が矩形の右端をわずかにはみ出している。
    const url = findUrlInBuffer(term, width + 5, 5);
    expect(url).toBe("https://example.com/path");
  });

  it("returns matched URL when click is on it", () => {
    const line = "see https://example.com/path here";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: { left: 0, top: 0, width: line.length * 10, height: 20 } });
    const url = findUrlInBuffer(term, 4 * 10 + 5, 10);
    expect(url).toBe("https://example.com/path");
  });

  it("prepends https for www URLs", () => {
    const line = "go www.example.com/";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: { left: 0, top: 0, width: line.length * 10, height: 20 } });
    const url = findUrlInBuffer(term, 3 * 10 + 5, 10);
    expect(url).toBe("https://www.example.com/");
  });

  it("returns null when click is on non-URL text", () => {
    const line = "no url here";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: { left: 0, top: 0, width: line.length * 10, height: 20 } });
    expect(findUrlInBuffer(term, 0, 10)).toBeNull();
  });

  it("isWrapped な折り返し行をまたいで URL を検出する", () => {
    // "https://github.com/kt0319/actions/r" が行末で折り返し "unners/new" が次行に続く
    const part1 = "https://github.com/kt0319/actions/r";
    const part2 = "unners/new";
    const cols = part1.length;
    const lineObjects = [
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part1[i] || " ", getWidth: () => 1 }),
        translateToString: () => part1 },
      { length: cols, isWrapped: true,
        getCell: (i) => ({ getChars: () => part2[i] || " ", getWidth: () => 1 }),
        translateToString: () => part2.padEnd(cols) },
    ];
    const rect = { left: 0, top: 0, width: cols * 10, height: 40 };
    const element = { querySelector: () => ({ getBoundingClientRect: () => rect }) };
    const term = {
      cols, rows: 2, element,
      buffer: { active: { viewportY: 0, length: 2, getLine: (i) => lineObjects[i] || null } },
    };
    // 2行目の "u" をクリック → URL全体が返る
    const url = findUrlInBuffer(term, 0, 25);
    expect(url).toBe("https://github.com/kt0319/actions/runners/new");
  });

  it("継続行の先頭インデント（シェルの折返し表示）を挟んでも正しく復元する", () => {
    // 折返し継続行は行頭に字下げの空白が入り、直前行末もスペースで埋められる。
    // 末尾だけトリムして直結すると行頭の空白で URL が打ち切られる。
    const part1 = "https://cloud.ouraring.com/oauth/authorize?response_ty";
    const part2 = "  pe=code&client_id=8b6afc82-0e1e-43f9-9cd7-c04ab14ff164";
    const cols = Math.max(part1.length, part2.length);
    const lineObjects = [
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part1[i] || " ", getWidth: () => 1 }),
        translateToString: () => part1 + "  " },
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part2[i] || " ", getWidth: () => 1 }),
        translateToString: () => part2 },
    ];
    const rect = { left: 0, top: 0, width: cols * 10, height: 40 };
    const element = { querySelector: () => ({ getBoundingClientRect: () => rect }) };
    const term = {
      cols, rows: 2, element,
      buffer: { active: { viewportY: 0, length: 2, getLine: (i) => lineObjects[i] || null } },
    };
    const url = findUrlInBuffer(term, 10, 5);
    expect(url).toBe("https://cloud.ouraring.com/oauth/authorize?response_type=code&client_id=8b6afc82-0e1e-43f9-9cd7-c04ab14ff164");
  });

  it("空行を挟んだ次の段落の文字列とURLを誤って連結しない", () => {
    // URL行の直後の空行が0文字で連結されると、次段落の数字が URL 末尾に直結して誤検出される。
    const part1 = "https://artpresto1.backlog.com/git/DW_JOY_DEV/dw-joy-src-api/pullRequests/181";
    const blank = "";
    const part3 = "1462のときと同様、旧PRのクローズ依頼と";
    const cols = 60;
    const lineObjects = [
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part1[i] || " ", getWidth: () => 1 }),
        translateToString: () => part1 },
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => blank[i] || " ", getWidth: () => 1 }),
        translateToString: () => blank },
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part3[i] || " ", getWidth: () => 1 }),
        translateToString: () => part3 },
    ];
    const rect = { left: 0, top: 0, width: cols * 10, height: 60 };
    const element = { querySelector: () => ({ getBoundingClientRect: () => rect }) };
    const term = {
      cols, rows: 3, element,
      buffer: { active: { viewportY: 0, length: 3, getLine: (i) => lineObjects[i] || null } },
    };
    const url = findUrlInBuffer(term, 10, 5);
    expect(url).toBe("https://artpresto1.backlog.com/git/DW_JOY_DEV/dw-joy-src-api/pullRequests/181");
  });

  it("1行目末尾だけ本物の空白文字がある折返しURLでも正しく復元する", () => {
    // TUI の再描画で1行目だけ本物のスペースが行末まで残ることがあり、WebLinksAddon の判定はそこで打ち切られる
    // （lines.join('') は未トリム）。findUrlInBuffer 側で trimEnd 復元できることを固定化する。
    const part1 = "https://cloud.ouraring.com/oauth/authorize?response_ty ";
    const part2 = "pe=code&client_id=8b6afc82-0e1e-43f9-9cd7-c04ab14ff164";
    const cols = Math.max(part1.length, part2.length);
    const lineObjects = [
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part1[i] || " ", getWidth: () => 1 }),
        translateToString: () => part1 },
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part2[i] || " ", getWidth: () => 1 }),
        translateToString: () => part2 },
    ];
    const rect = { left: 0, top: 0, width: cols * 10, height: 40 };
    const element = { querySelector: () => ({ getBoundingClientRect: () => rect }) };
    const term = {
      cols, rows: 2, element,
      buffer: { active: { viewportY: 0, length: 2, getLine: (i) => lineObjects[i] || null } },
    };
    const url = findUrlInBuffer(term, 10, 5);
    expect(url).toBe("https://cloud.ouraring.com/oauth/authorize?response_type=code&client_id=8b6afc82-0e1e-43f9-9cd7-c04ab14ff164");
  });

  it("isWrapped=false（アプリ側の明示的な改行）でも前後の行を束ねてURLを検出する", () => {
    // ポート番号の直後で改行され、次行にパスが続くケース。
    const part1 = "https://mini.tail794a9.ts.net:23001";
    const part2 = "/business-partner-management";
    const cols = Math.max(part1.length, part2.length);
    const lineObjects = [
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part1[i] || " ", getWidth: () => 1 }),
        translateToString: () => part1 },
      { length: cols, isWrapped: false,
        getCell: (i) => ({ getChars: () => part2[i] || " ", getWidth: () => 1 }),
        translateToString: () => part2 },
    ];
    const rect = { left: 0, top: 0, width: cols * 10, height: 40 };
    const element = { querySelector: () => ({ getBoundingClientRect: () => rect }) };
    const term = {
      cols, rows: 2, element,
      buffer: { active: { viewportY: 0, length: 2, getLine: (i) => lineObjects[i] || null } },
    };
    // 1行目末尾（ポート番号付近）をクリック → 2行目のパスまで含めた全体が返る
    const url = findUrlInBuffer(term, (part1.length - 1) * 10, 5);
    expect(url).toBe("https://mini.tail794a9.ts.net:23001/business-partner-management");
  });
});

describe("findPathInBuffer / normalizeTerminalPath", () => {
  const rect = (line) => ({ left: 0, top: 0, width: line.length * 10, height: 20 });

  it("タップ位置のパス風文字列を返す（行番号や末尾の句読点は含めない）", () => {
    const line = "error at server/src/foo.rs:120: bad";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
    expect(findPathInBuffer(term, 12 * 10 + 5, 5)).toBe("server/src/foo.rs");
  });

  it("絶対パス・~・./ 始まり・拡張子のみのファイル名も拾う", () => {
    for (const [line, token] of [["cat /etc/hosts now", "/etc/hosts"], ["cat ~/a/b.txt", "~/a/b.txt"], ["run ./x.sh", "./x.sh"], ["open README.md", "README.md"]]) {
      const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
      expect(findPathInBuffer(term, line.indexOf(token) * 10 + 15, 5)).toBe(token);
    }
  });

  it("日本語を含むファイル名のパスを最後まで拾う", () => {
    const line = "/Users/a/screenshots/1516-grid-原価管理.png";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
    expect(findPathInBuffer(term, 5, 5)).toBe(line);
  });

  it("パスの直前の日本語や直後の全角句読点は巻き込まない", () => {
    const line = "画像は/tmp/a/見積書.png。次です";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
    expect(findPathInBuffer(term, line.indexOf("/tmp") * 10 + 5, 5)).toBe("/tmp/a/見積書.png");
  });

  it("末尾が / のパス（ディレクトリ）は拾わない", () => {
    for (const [line, token] of [["ls server/src/", "server/src/"], ["cd /tmp/a/", "/tmp/a/"], ["cd ~/work/", "~/work/"]]) {
      const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
      expect(findPathInBuffer(term, line.indexOf(token) * 10 + 15, 5)).toBeNull();
    }
  });

  it("拡張子のない相対パス（ブランチ名）は拾わず、絶対パス・./ 始まりは拾う", () => {
    for (const [line, token, expected] of [
      ["Pushed to feature/DW_JOY_DEV-1677 ok", "feature/DW_JOY_DEV-1677", null],
      ["cat /etc/hosts", "/etc/hosts", "/etc/hosts"],
      ["run ./scripts/run", "./scripts/run", "./scripts/run"],
    ]) {
      const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
      expect(findPathInBuffer(term, line.indexOf(token) * 10 + 15, 5)).toBe(expected);
    }
  });

  it("丸カッコを含むパス（(auth) や file(1).png）を途中で切らずに拾う", () => {
    for (const [line, token] of [
      ["edit src/app/(auth)/login/page.tsx now", "src/app/(auth)/login/page.tsx"],
      ["open /Users/a/Screenshot(1).png", "/Users/a/Screenshot(1).png"],
      ["see photo(2).png", "photo(2).png"],
    ]) {
      const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
      for (const offset of [0, Math.floor(token.length / 2), token.length - 1]) {
        expect(findPathInBuffer(term, (line.indexOf(token) + offset) * 10 + 5, 5)).toBe(token);
      }
    }
  });

  it("括弧で囲まれたパスの閉じカッコは含めない", () => {
    const line = "(see src/a/b.ts) and (/etc/hosts)";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
    expect(findPathInBuffer(term, line.indexOf("src/a") * 10 + 5, 5)).toBe("src/a/b.ts");
    expect(findPathInBuffer(term, line.indexOf("/etc") * 10 + 5, 5)).toBe("/etc/hosts");
  });

  it("パスでない文字列では null", () => {
    const line = "hello world";
    const term = makeTermWithRect({ lines: [line], cols: line.length, rows: 1, rect: rect(line) });
    expect(findPathInBuffer(term, 5, 5)).toBeNull();
  });

  it("normalizeTerminalPath は末尾の句読点を落とし、記号だけなら null", () => {
    expect(normalizeTerminalPath("a/b.ts).")).toBe("a/b.ts");
    expect(normalizeTerminalPath("a/(b)")).toBe("a/(b)");
    expect(normalizeTerminalPath("a/(b))")).toBe("a/(b)");
    expect(normalizeTerminalPath("/")).toBeNull();
    expect(normalizeTerminalPath("~")).toBeNull();
  });
});

describe("findPathInBuffer with wide characters and wrapped lines", () => {
  function makeWideTerm(texts, cols = 40) {
    const wide = (ch) => /[^\u0000-\u00ff]/.test(ch);
    const lineObjects = texts.map((text) => {
      const cells = [];
      for (const ch of text) {
        cells.push({ getChars: () => ch, getWidth: () => (wide(ch) ? 2 : 1) });
        if (wide(ch)) cells.push({ getChars: () => "", getWidth: () => 0 });
      }
      return {
        length: cells.length,
        isWrapped: false,
        getCell: (i) => cells[i] || null,
        translateToString: () => text,
      };
    });
    const rect = { left: 0, top: 0, width: cols * 10, height: texts.length * 20 };
    return {
      cols,
      rows: texts.length,
      element: { querySelector: () => ({ getBoundingClientRect: () => rect }), getBoundingClientRect: () => rect },
      buffer: { active: { viewportY: 0, length: lineObjects.length, getLine: (i) => lineObjects[i] || null } },
    };
  }

  it("accounts for double-width characters before the path", () => {
    const term = makeWideTerm(["修正前の画面: /tmp/a/b.png"]);
    // 「修正前の画面: 」は 6 文字（全角5 + 半角2 = 12 セル）。パス先頭は 12 セル目。
    expect(findPathInBuffer(term, 14 * 10 + 5, 5)).toBe("/tmp/a/b.png");
  });

  it("keeps consecutive wrapped absolute paths separate", () => {
    const term = makeWideTerm([
      "/Users/k/shots/1516",
      "  -cost-after.png",
      "/Users/k/shots/1516",
      "  -grid-原価管理.png",
    ], 60);
    expect(findPathInBuffer(term, 5 * 10 + 5, 0 * 20 + 5)).toBe("/Users/k/shots/1516-cost-after.png");
    expect(findPathInBuffer(term, 5 * 10 + 5, 3 * 20 + 5)).toBe("/Users/k/shots/1516-grid-原価管理.png");
  });

  it("次行の行頭にあるプロンプトのアイコン（私用領域の文字）をパス末尾に含めない", () => {
    const term = makeWideTerm(["/tmp/a/b.png", "\uf179 \uf015 ~ ❯ "], 40);
    expect(findPathInBuffer(term, 5 * 10 + 5, 0 * 20 + 5)).toBe("/tmp/a/b.png");
  });

  it("日本語・ハングルのファイル名は拾い、全角記号や私用領域では終端する", () => {
    const term = makeWideTerm(["/tmp/見積書_한글.png。\uf179"], 60);
    expect(findPathInBuffer(term, 2 * 10 + 5, 5)).toBe("/tmp/見積書_한글.png");
  });

  it("drops the bullet dash glued from the next line", () => {
    const term = makeWideTerm(["  - /tmp/a/b.png", "  - 次の行"]);
    expect(findPathInBuffer(term, 8 * 10 + 5, 5)).toBe("/tmp/a/b.png");
  });
});

describe("collectLinksInViewport", () => {
  const termOf = (lines, cols = 40) => ({
    cols,
    rows: lines.length,
    buffer: { active: { viewportY: 0, length: lines.length, getLine: (i) => ({ translateToString: () => lines[i] }) } },
  });

  it("URL とパスを出現順・重複なしで集め、URL 内の部分はパスにしない", () => {
    const term = termOf(["see src/app.js", "open https://example.com/a/b.html", "again src/app.js"]);
    expect(collectLinksInViewport(term)).toEqual([
      { type: "path", value: "src/app.js" },
      { type: "url", value: "https://example.com/a/b.html" },
    ]);
  });

  it("右端まで埋まった行だけを次の行とつなぐ", () => {
    const term = termOf(["https://example.com/very/long/pa", "th/end", "/tmp/a.txt", "next"], 32);
    expect(collectLinksInViewport(term)).toEqual([
      { type: "url", value: "https://example.com/very/long/path/end" },
      { type: "path", value: "/tmp/a.txt" },
    ]);
  });
});

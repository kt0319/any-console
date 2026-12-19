// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { LS_KEY_LOCALE } from "../../ui/utils/constants.ts";
import { hasMessage, pickLocaleFromBrowser, setLocalePreference, t, tHtml, tp, useLocale } from "../../ui/utils/i18n.ts";
import { extractApiError } from "../../ui/utils/api-error.ts";

describe("pickLocaleFromBrowser", () => {
  it("ブラウザの優先順で、対応している最初の言語を選ぶ", () => {
    expect(pickLocaleFromBrowser(["fr-FR", "ja-JP", "en"])).toBe("ja");
    expect(pickLocaleFromBrowser(["en-US", "ja"])).toBe("en");
  });

  it("対応する言語が無ければ英語", () => {
    expect(pickLocaleFromBrowser(["fr", "de-DE"])).toBe("en");
    expect(pickLocaleFromBrowser([])).toBe("en");
  });
});

describe("t / setLocalePreference", () => {
  beforeEach(() => {
    setLocalePreference("en");
    vi.stubGlobal("navigator", { language: "en-US", languages: ["en-US"] });
    setLocalePreference("auto");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(LS_KEY_LOCALE);
  });

  it("既定はブラウザの言語に従う", () => {
    expect(useLocale().locale.value).toBe("en");
    setLocalePreference("en");
    vi.stubGlobal("navigator", { language: "ja-JP", languages: ["ja-JP"] });
    setLocalePreference("auto");
    expect(useLocale().locale.value).toBe("ja");
  });

  it("選んだ言語で表示し、保存して、<html lang> を合わせる", () => {
    expect(t("error.workspace.pathRequired")).toBe("Path is required");
    setLocalePreference("ja");
    expect(t("error.workspace.pathRequired")).toBe("パスを入力してください");
    expect(localStorage.getItem(LS_KEY_LOCALE)).toBe("ja");
    expect(document.documentElement.lang).toBe("ja");
    setLocalePreference("en");
    expect(document.documentElement.lang).toBe("en");
  });

  it("{name} を埋め、足りない値はそのまま残す", () => {
    expect(t("error.workspace.nameTaken", { name: "proj" })).toBe("'proj' is already registered");
    expect(t("error.workspace.nameTaken", {})).toBe("'{name}' is already registered");
    setLocalePreference("ja");
    expect(t("error.workspace.nameTaken", { name: "proj" })).toBe("「proj」は登録済みです");
  });

  it("キーが無ければ、そのキーを返す（欠落は locales のテストで検出する）", () => {
    expect(t("no.such.key")).toBe("no.such.key");
    expect(hasMessage("no.such.key")).toBe(false);
    expect(hasMessage("error.workspace.pathRequired")).toBe(true);
  });
});

describe("tHtml", () => {
  afterEach(() => {
    setLocalePreference("en");
    localStorage.removeItem(LS_KEY_LOCALE);
  });

  it("文言の <code> は残し、埋め込む値は HTML としてエスケープする", () => {
    const html = tHtml("login.forgotToken", { host: "<img src=x onerror=alert(1)>" });
    expect(html).toContain("<code>&lt;img src=x onerror=alert(1)&gt;</code>");
    expect(html).toContain("<code>data/auth.json</code>");
    expect(html).not.toContain("<img");
  });
});

describe("tp（複数形）", () => {
  afterEach(() => {
    setLocalePreference("en");
    localStorage.removeItem(LS_KEY_LOCALE);
  });

  it("英語は、1 件と、それ以外で形が変わる", () => {
    setLocalePreference("en");
    expect(tp("worktree.residueDevServers", 1)).toBe("Its dev server process will also be stopped.");
    expect(tp("worktree.residueDevServers", 3)).toBe("Its 3 dev server processes will also be stopped.");
    expect(tp("worktree.residueDevServers", 0)).toBe("Its 0 dev server processes will also be stopped.");
  });

  it("日本語は、件数によらず同じ形（{count} は入る）", () => {
    setLocalePreference("ja");
    expect(tp("worktree.residueDevServers", 1)).toBe("dev server の 1 件のプロセスも停止します。");
    expect(tp("worktree.residueDevServers", 3)).toBe("dev server の 3 件のプロセスも停止します。");
  });
});

describe("extractApiError のエラーコード", () => {
  beforeEach(() => {
    setLocalePreference("en");
    vi.stubGlobal("navigator", { language: "en-US", languages: ["en-US"] });
    setLocalePreference("auto");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(LS_KEY_LOCALE);
  });

  it("カタログにあるコードは、現在の言語に翻訳する", () => {
    const body = { detail: "Directory does not exist: /x", code: "workspace.directoryNotFound", params: { path: "/x" } };
    expect(extractApiError(body)).toBe("Directory does not exist: /x");
    setLocalePreference("ja");
    expect(extractApiError(body)).toBe("ディレクトリが存在しません: /x");
  });

  it("カタログに無いコードや、コードの無い応答は detail を使う", () => {
    setLocalePreference("ja");
    expect(extractApiError({ detail: "Something odd", code: "unknown.code" })).toBe("Something odd");
    expect(extractApiError({ detail: "Plain" })).toBe("Plain");
  });
});

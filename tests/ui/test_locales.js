import { describe, it, expect } from "vitest";
import en from "../../ui/locales/en.ts";
import ja from "../../ui/locales/ja.ts";

const CATALOGS = { ja };
// {count} は tp() が件数から自動で渡すため、言語によって有無が違ってよい（日本語は「1 件」と書けるが、英語の単数は「a」を使うなど）。
const placeholdersOf = (message) => [...message.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((name) => name !== "count").sort();

describe.each(Object.entries(CATALOGS))("locales/%s", (_name, catalog) => {
  it("英語と同じキーを、過不足なく持つ", () => {
    expect(Object.keys(catalog).sort()).toEqual(Object.keys(en).sort());
  });

  it("空の訳が無く、{param} の名前が英語と一致する", () => {
    for (const [key, message] of Object.entries(catalog)) {
      expect(message.trim(), key).not.toBe("");
      expect(placeholdersOf(message), key).toEqual(placeholdersOf(en[key]));
    }
  });
});

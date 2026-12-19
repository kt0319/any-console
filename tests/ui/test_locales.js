import { describe, it, expect } from "vitest";
import en from "../../ui/locales/en.ts";
import ja from "../../ui/locales/ja.ts";

const CATALOGS = { ja };
const placeholdersOf = (message) => [...message.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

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

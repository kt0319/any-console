import { computed, ref } from "vue";
import en from "../locales/en.ts";
import ja from "../locales/ja.ts";
import { DEFAULT_LOCALE, LS_KEY_LOCALE } from "./constants.ts";
import { safeStringLoad, safeStringSave } from "./storage.ts";

export type MessageKey = keyof typeof en;
export type MessageParams = Record<string, string | number>;

const CATALOGS = { en, ja } as const;
export type Locale = keyof typeof CATALOGS;
export type LocalePreference = Locale | "auto";

export const SUPPORTED_LOCALES = Object.keys(CATALOGS) as Locale[];
// 選択肢には、その言語自身の表記を出す（翻訳しない）。
export const LOCALE_LABELS: Record<Locale, string> = { en: "English", ja: "日本語" };

function isLocale(value: string | null): value is Locale {
  return value !== null && (SUPPORTED_LOCALES as string[]).includes(value);
}

/** ブラウザの言語（優先順）から、対応している最初の言語を選ぶ。無ければ既定。 */
export function pickLocaleFromBrowser(languages: readonly string[]): Locale {
  for (const language of languages) {
    const primary = language.toLowerCase().split("-")[0] ?? "";
    if (isLocale(primary)) return primary;
  }
  return DEFAULT_LOCALE;
}

function loadPreference(): LocalePreference {
  const saved = safeStringLoad(LS_KEY_LOCALE);
  return isLocale(saved) ? saved : "auto";
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

const preference = ref<LocalePreference>(loadPreference());
const locale = computed<Locale>(() => (preference.value === "auto" ? pickLocaleFromBrowser(browserLanguages()) : preference.value));

function syncDocumentLang() {
  if (typeof document !== "undefined") document.documentElement.lang = locale.value;
}

export function useLocale() {
  return { preference, locale };
}

export function setLocalePreference(next: LocalePreference) {
  preference.value = next;
  safeStringSave(LS_KEY_LOCALE, next);
  syncDocumentLang();
}

/** 起動時に一度呼び、`<html lang>` を実際の言語に合わせる。 */
export function installLocale() {
  syncDocumentLang();
}

/** 現在の言語のメッセージ。`{name}` を params で埋める。現在の言語に無ければ英語、英語にも無ければキーを返す。 */
export function t(key: MessageKey, params?: MessageParams): string {
  const catalog: Record<string, string> = CATALOGS[locale.value];
  const template = catalog[key] ?? (en as Record<string, string>)[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (placeholder, name: string) => (name in params ? String(params[name]) : placeholder));
}

/** 動的に作ったキー（サーバのエラーコードなど）が、カタログにあるか。 */
export function hasMessage(key: string): key is MessageKey {
  return key in en;
}

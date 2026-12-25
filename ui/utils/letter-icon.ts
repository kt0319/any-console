// `auto:<名前>` と `text:<文字>:<名前>` は表示用の値で、保存しない。ジョブは `job-` を付け、丸い枠だけで描く。
export const TEXT_ICON_PREFIX = "text:";
export const LETTER_ICON_MAX_CHARS = 2;

export type WorkspaceIconKind = "letters" | "icon";

const DISPLAY_ICON_RE = /^(job-)?(auto|text):(.*)$/s;

export function displayIcon(text: string, name: string, job = false): string {
  const prefix = job ? "job-" : "";
  return text ? `${prefix}text:${text}:${name}` : `${prefix}auto:${name}`;
}

export function parseDisplayIcon(icon: string) {
  const match = DISPLAY_ICON_RE.exec(icon);
  if (!match) return null;
  const [, job, kind, rest] = match;
  const [text, ...name] = kind === "text" ? rest.split(":") : ["", rest];
  return { isJob: !!job, isText: kind === "text", text, name: name.join(":") };
}

export function effectiveWorkspaceIcon(
  { icon, text, letters, name, job = false }: {
    icon: string, text: string, letters: boolean, name: string, job?: boolean,
  },
): string {
  return !letters && icon ? icon : displayIcon(text, name, job);
}

const AUTO_BACKGROUNDS = [
  "#e53935", "#d81b60", "#8e24aa", "#5e35b1", "#3949ab",
  "#1e88e5", "#00838f", "#00897b", "#388e3c", "#6d4c41", "#e65100",
];
// `myApp` は my / App、`APIServer` は API / Server に分ける。
const CASE_BOUNDARY_RE = /(?<=[\p{Ll}\p{N}])(?=\p{Lu})|(?<=\p{Lu})(?=\p{Lu}\p{Ll})/u;
const WIDE_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

function words(text: string): string[] {
  return text.split(/[^\p{L}\p{M}\p{N}ー]+/u).filter(Boolean);
}

export function sanitizeLetters(text: string): string {
  return Array.from(words(text).join("")).slice(0, LETTER_ICON_MAX_CHARS).join("");
}

export function initialsForName(name: string): string {
  const parts = words(name).flatMap((word) => word.split(CASE_BOUNDARY_RE));
  if (!parts.length) return "";
  const first = Array.from(parts[0]);
  if (WIDE_CHAR_RE.test(first[0])) return first[0];
  const letters = parts.length > 1 ? [first[0], Array.from(parts[1])[0]] : first.slice(0, LETTER_ICON_MAX_CHARS);
  return letters.join("");
}

export function letterBackground(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + (char.codePointAt(0) as number)) >>> 0;
  return AUTO_BACKGROUNDS[hash % AUTO_BACKGROUNDS.length];
}

export function letterForeground(background: string): string {
  const hex = background.length === 4 ? background.replace(/[0-9a-f]/gi, "$&$&") : background;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? "#000000" : "#ffffff";
}

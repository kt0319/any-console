function hasFetchableFavicon(domain: string | null | undefined): boolean {
  if (!domain) return false;
  let host = domain;
  try {
    if (/^https?:\/\//i.test(domain)) host = new URL(domain).hostname;
  } catch { /* keep original */ }
  host = host.split("/")[0].split(":")[0];
  if (!host || host === "localhost") return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  if (host.includes(":") || host.startsWith("[")) return false;
  return host.includes(".");
}

import {
  initialsForName, letterBackground, letterForeground, parseDisplayIcon, sanitizeLetters,
} from "./letter-icon.ts";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp);base64,[a-zA-Z0-9+/=]+$/;
const ICON_PATH_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/;
const MDI_ICON_RE = /^mdi-[a-z0-9-]+$/;

function normalizeSize(size: number | string | null | undefined): number {
  const n = Number(size);
  if (!Number.isFinite(n) || n <= 0) return 16;
  return Math.round(n);
}

function renderLetterIcon(letters: string, seed: string, color: string | null | undefined, size: number): string {
  if (!letters) return "";
  const background = color && HEX_COLOR_RE.test(color) ? color : letterBackground(seed);
  const styles = [
    `width:${size}px`, `height:${size}px`, `font-size:${Math.round(size * 0.5)}px`,
    `background:${background}`, `color:${letterForeground(background)}`,
  ];
  return `<span class="favicon-icon letter-icon" style="${styles.join(";")}">${letters}</span>`;
}

// ジョブは塗らない丸。自動の色は、背景に直接描いても読めるように文字色へ寄せる。
function renderJobLetterIcon(letters: string, seed: string, color: string | null | undefined, size: number): string {
  if (!letters) return "";
  const paint = color && HEX_COLOR_RE.test(color)
    ? color : `color-mix(in srgb, ${letterBackground(seed)} 65%, var(--text-primary))`;
  const styles = [
    `width:${size}px`, `height:${size}px`, `font-size:${Math.round(size * 0.45)}px`,
    `border:1.5px solid ${paint}`, `color:${paint}`,
  ];
  return `<span class="favicon-icon letter-icon letter-icon-job" style="${styles.join(";")}">${letters}</span>`;
}

function safeIconPath(path: string): string | null {
  if (!ICON_PATH_RE.test(path)) return null;
  if (path.includes("..") || path.includes("//")) return null;
  return path;
}

export function renderIconStr(icon: string | null | undefined, color?: string | null, size: number | string = 16): string {
  if (!icon || typeof icon !== "string") return "";
  const safeSize = normalizeSize(size);
  const lettered = parseDisplayIcon(icon);
  if (lettered) {
    const { isJob, isText, text, name } = lettered;
    const letters = isText ? sanitizeLetters(text) : initialsForName(name);
    if (isJob) return renderJobLetterIcon(letters, name || letters, color, safeSize);
    return renderLetterIcon(letters, name || letters, color, safeSize);
  }
  if (icon.startsWith("data:image/")) {
    if (!DATA_IMAGE_RE.test(icon)) return "";
    return `<img src="${icon}" width="${safeSize}" height="${safeSize}" class="favicon-icon" draggable="false" alt="" />`;
  }
  if (icon.startsWith("icon:")) {
    const path = safeIconPath(icon.slice(5));
    if (!path) return "";
    return `<img src="/icons/${path}" width="${safeSize}" height="${safeSize}" class="favicon-icon" draggable="false" alt="" />`;
  }
  if (icon.startsWith("favicon:")) {
    const domain = icon.slice("favicon:".length);
    if (!hasFetchableFavicon(domain)) {
      return `<span class="mdi mdi-web" style="font-size:${safeSize}px"></span>`;
    }
    return `<img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=32" width="${safeSize}" height="${safeSize}" class="favicon-icon" draggable="false" alt="" />`;
  }
  if (!MDI_ICON_RE.test(icon)) return "";
  const styles = [`font-size:${safeSize}px`];
  if (color && HEX_COLOR_RE.test(color)) styles.push(`color:${color}`);
  return `<span class="mdi ${icon}" style="${styles.join(";")}"></span>`;
}

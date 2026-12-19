import { t } from "./i18n.ts";
// 各キーは「モディファイア」+「ベースキー」の直積で組み立てる（固定プリセットより網羅できる）。

// symbol はドラッグ中のリング表示用の短縮表記。設定画面のドロップダウンは label を使う。
export const CIRCLE_KEYPAD_MODIFIER_OPTIONS = [
  { id: "none",           label: "—",              symbol: "",    ctrl: false, shift: false, alt: false },
  { id: "shift",          label: "Shift",          symbol: "⇧",   ctrl: false, shift: true,  alt: false },
  { id: "ctrl",           label: "Ctrl",           symbol: "⌃",   ctrl: true,  shift: false, alt: false },
  { id: "alt",            label: "Alt",            symbol: "⌥",   ctrl: false, shift: false, alt: true },
  { id: "ctrl_shift",     label: "Ctrl+Shift",     symbol: "⌃⇧",  ctrl: true,  shift: true,  alt: false },
  { id: "ctrl_alt",       label: "Ctrl+Alt",       symbol: "⌃⌥",  ctrl: true,  shift: false, alt: true },
  { id: "shift_alt",      label: "Shift+Alt",      symbol: "⇧⌥",  ctrl: false, shift: true,  alt: true },
  { id: "ctrl_shift_alt", label: "Ctrl+Shift+Alt", symbol: "⌃⇧⌥", ctrl: true,  shift: true,  alt: true },
];

const LETTER_BASE_KEYS = Array.from({ length: 26 }, (_, i) => {
  const ch = String.fromCharCode(97 + i);
  return { id: ch, label: ch.toUpperCase() };
});

const DIGIT_BASE_KEYS = Array.from({ length: 10 }, (_, i) => {
  const ch = String(i);
  return { id: ch, label: ch };
});

export const CIRCLE_KEYPAD_BASE_KEYS = [
  { id: "ArrowUp",    label: "↑" },
  { id: "ArrowDown",  label: "↓" },
  { id: "ArrowLeft",  label: "←" },
  { id: "ArrowRight", label: "→" },
  { id: "Tab",        label: "Tab" },
  { id: "Enter",      label: "Enter" },
  { id: "Escape",     label: "Esc" },
  { id: "Backspace",  label: "BS" },
  { id: "Delete",     label: "Del" },
  { id: "Home",       label: "Home" },
  { id: "End",        label: "End" },
  { id: "PageUp",     label: "PgUp" },
  { id: "PageDown",   label: "PgDn" },
  { id: " ",          label: "Space" },
  ...LETTER_BASE_KEYS,
  ...DIGIT_BASE_KEYS,
];

// 四隅の特殊メニューに割り当て可能なアクション。"none" はコーナーボタンを表示しない（action 空文字）。
export const CIRCLE_KEYPAD_SPECIAL_PRESETS = [
  { id: "none",      label: "(None)",     action: "" },
  { id: "selcopy",   label: "Sel & Copy", action: "selection:open" },
  { id: "workspace", label: "Workspace",  action: "workspace:openModal" },
  { id: "palette",   label: "Command Palette", action: "command-palette:open" },
  { id: "files",     label: "Files",      action: "git:openFileModal", payload: { pane: "files" } },
  { id: "settings",  label: "Settings",   action: "settings:open" },
  { id: "snippets",  label: "Snippets",   action: "settings:open", payload: { view: "SendSnippet" } },
  { id: "tabs",      label: "Tabs",       action: "settings:open", payload: { view: "SessionList" } },
  { id: "auth",      label: "Auth",       action: "settings:open", payload: { view: "AuthConfig" } },
  { id: "sysinfo",   label: "System",     action: "settings:open", payload: { view: "ServerInfo" } },
  { id: "preview",   label: "Preview",    action: "settings:open", payload: { view: "PreviewPorts" } },
  { id: "reload",    label: "Reload",     action: "app:reload" },
  { id: "refresh",   label: "Refresh",    action: "tab:refresh" },
  { id: "clear",     label: "Clear",      action: "terminal:clear" },
  { id: "paste",     label: "Paste",      action: "terminal:paste" },
  { id: "wheelup",   label: "Wheel Up",   action: "terminal:wheelUp" },
  { id: "wheeldown", label: "Wheel Down", action: "terminal:wheelDown" },
  { id: "scrollup",  label: "Scroll Up",  action: "terminal:scrollUp" },
  { id: "scrolldown", label: "Scroll Down", action: "terminal:scrollDown" },
  { id: "files",     label: "Files",      action: "git:openFileModal", payload: { pane: "files" } },
  { id: "history",   label: "History",    action: "git:openFileModal", payload: { pane: "history" } },
  { id: "changes",   label: "Changes",    action: "git:openFileModal", payload: { pane: "changes" } },
  { id: "github",    label: "GitHub",     action: "git:openGitHub" },
  { id: "closetab",  label: "Close Tab",  action: "tab:close" },
  { id: "hidetab",   label: "Detach Tab", action: "tab:hide" },
  { id: "nexttab",   label: "Next Tab",   action: "tab:next" },
  { id: "prevtab",   label: "Prev Tab",   action: "tab:prev" },
  { id: "splittoggle", label: "Split",    action: "layout:splitToggle" },
  { id: "newterm",   label: "New Term",   action: "terminal:newForWorkspace" },
];

// 8 方向のラベル（N から時計回り）。
export const CIRCLE_KEYPAD_DIRECTION_LABELS = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];

// デフォルトの 8 方向キー（N から時計回り）。modifier は CIRCLE_KEYPAD_MODIFIER_OPTIONS の id。
export const DEFAULT_CIRCLE_KEYPAD_KEY_DEFS = [
  { modifier: "none", key: "PageUp" },
  { modifier: "none", key: "Tab" },
  { modifier: "none", key: "n" },
  { modifier: "none", key: "Enter" },
  { modifier: "none", key: "PageDown" },
  { modifier: "none", key: "Escape" },
  { modifier: "none", key: "y" },
  { modifier: "ctrl", key: "c" },
];

export function circleKeypadCornerLabels(): string[] {
  return [t("circleKeypad.cornerTopLeft"), t("circleKeypad.cornerTopRight"), t("circleKeypad.cornerBottomLeft"), t("circleKeypad.cornerBottomRight")];
}
export const DEFAULT_CIRCLE_KEYPAD_SPECIALS = ["workspace", "files", "selcopy", "settings"];

type CircleKeypadKeyDef = {
  key?: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
};

export function findModifierOption(id: string | null | undefined) {
  return CIRCLE_KEYPAD_MODIFIER_OPTIONS.find((m) => m.id === id) || CIRCLE_KEYPAD_MODIFIER_OPTIONS[0];
}

export function findBaseKey(id: string | null | undefined) {
  return CIRCLE_KEYPAD_BASE_KEYS.find((k) => k.id === id) || null;
}

export function findSpecialPreset(id: string | null | undefined) {
  return CIRCLE_KEYPAD_SPECIAL_PRESETS.find((p) => p.id === id) || null;
}

export function modifierIdOf(keyDef: CircleKeypadKeyDef | null | undefined) {
  const match = CIRCLE_KEYPAD_MODIFIER_OPTIONS.find((m) =>
    !!m.ctrl === !!keyDef?.ctrl && !!m.shift === !!keyDef?.shift && !!m.alt === !!keyDef?.alt
  );
  return match?.id || "none";
}

export function baseKeyIdOf(keyDef: CircleKeypadKeyDef | null | undefined) {
  return CIRCLE_KEYPAD_BASE_KEYS.some((k) => k.id === keyDef?.key) ? keyDef?.key || "" : "";
}

// リング表示用ラベル。ドラッグ中の表示が長くならないようモディファイアは記号で短縮する。
export function circleKeypadKeyLabel(modifierId: string | null | undefined, keyId: string | null | undefined) {
  const mod = findModifierOption(modifierId);
  const bk = findBaseKey(keyId);
  const keyLabel = bk?.label || keyId || "";
  return mod.symbol ? `${mod.symbol}${keyLabel}` : keyLabel;
}

export function defaultKeyDefs() {
  return DEFAULT_CIRCLE_KEYPAD_KEY_DEFS.map(({ modifier, key }) => {
    const mod = findModifierOption(modifier);
    return {
      key,
      ctrl: mod.ctrl,
      shift: mod.shift,
      alt: mod.alt,
      label: circleKeypadKeyLabel(modifier, key),
    };
  });
}

export function defaultSpecialDefs() {
  return DEFAULT_CIRCLE_KEYPAD_SPECIALS.map((id) => {
    const p = findSpecialPreset(id);
    return p
      ? { label: p.label, action: p.action, payload: p.payload || null }
      : { label: "", action: "", payload: null };
  });
}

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
  { id: "none", get label() { return t("circleKeypadPreset.none"); },     action: "" },
  { id: "selcopy", get label() { return t("circleKeypadPreset.selcopy"); }, action: "selection:open" },
  { id: "workspace", get label() { return t("circleKeypadPreset.workspace"); },  action: "workspace:openModal" },
  { id: "palette", get label() { return t("circleKeypadPreset.palette"); }, action: "command-palette:open" },
  { id: "files", get label() { return t("circleKeypadPreset.files"); },      action: "git:openFileModal", payload: { pane: "files" } },
  { id: "settings", get label() { return t("circleKeypadPreset.settings"); },   action: "settings:open" },
  { id: "snippets", get label() { return t("circleKeypadPreset.snippets"); },   action: "settings:open", payload: { view: "SendSnippet" } },
  { id: "tabs", get label() { return t("circleKeypadPreset.tabs"); },       action: "settings:open", payload: { view: "SessionList" } },
  { id: "auth", get label() { return t("circleKeypadPreset.auth"); },       action: "settings:open", payload: { view: "AuthConfig" } },
  { id: "sysinfo", get label() { return t("circleKeypadPreset.sysinfo"); },     action: "settings:open", payload: { view: "ServerInfo" } },
  { id: "preview", get label() { return t("circleKeypadPreset.preview"); },    action: "settings:open", payload: { view: "PreviewPorts" } },
  { id: "reload", get label() { return t("circleKeypadPreset.reload"); },     action: "app:reload" },
  { id: "refresh", get label() { return t("circleKeypadPreset.refresh"); },    action: "tab:refresh" },
  { id: "clear", get label() { return t("circleKeypadPreset.clear"); },      action: "terminal:clear" },
  { id: "paste", get label() { return t("circleKeypadPreset.paste"); },      action: "terminal:paste" },
  { id: "wheelup", get label() { return t("circleKeypadPreset.wheelup"); },   action: "terminal:wheelUp" },
  { id: "wheeldown", get label() { return t("circleKeypadPreset.wheeldown"); }, action: "terminal:wheelDown" },
  { id: "scrollup", get label() { return t("circleKeypadPreset.scrollup"); },  action: "terminal:scrollUp" },
  { id: "scrolldown", get label() { return t("circleKeypadPreset.scrolldown"); }, action: "terminal:scrollDown" },
  { id: "files", get label() { return t("circleKeypadPreset.files"); },      action: "git:openFileModal", payload: { pane: "files" } },
  { id: "history", get label() { return t("circleKeypadPreset.history"); },    action: "git:openFileModal", payload: { pane: "history" } },
  { id: "changes", get label() { return t("circleKeypadPreset.changes"); },    action: "git:openFileModal", payload: { pane: "changes" } },
  { id: "github", get label() { return t("circleKeypadPreset.github"); },     action: "git:openGitHub" },
  { id: "closetab", get label() { return t("circleKeypadPreset.closetab"); },  action: "tab:close" },
  { id: "hidetab", get label() { return t("circleKeypadPreset.hidetab"); }, action: "tab:hide" },
  { id: "nexttab", get label() { return t("circleKeypadPreset.nexttab"); },   action: "tab:next" },
  { id: "prevtab", get label() { return t("circleKeypadPreset.prevtab"); },   action: "tab:prev" },
  { id: "splittoggle", get label() { return t("circleKeypadPreset.splittoggle"); },    action: "layout:splitToggle" },
  { id: "newterm", get label() { return t("circleKeypadPreset.newterm"); },   action: "terminal:newForWorkspace" },
];

// 8 方向のラベル（N から時計回り）。
export const CIRCLE_KEYPAD_DIRECTION_LABELS = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];

// デフォルトの 8 方向キー（N から時計回り）。modifier は CIRCLE_KEYPAD_MODIFIER_OPTIONS の id。
export const DEFAULT_CIRCLE_KEYPAD_KEY_DEFS = [
  { modifier: "none", key: "PageUp", repeat: true },
  { modifier: "none", key: "Tab" },
  { modifier: "none", key: "n" },
  { modifier: "none", key: "Enter" },
  { modifier: "none", key: "PageDown", repeat: true },
  { modifier: "none", key: "Escape" },
  { modifier: "none", key: "y" },
  { modifier: "ctrl", key: "c" },
];

export const DEFAULT_CIRCLE_KEYPAD_SHIFT_KEY_DEFS = [
  { modifier: "none", key: "b" },
  { modifier: "none", key: "c" },
  { modifier: "none", key: "Delete", repeat: true },
  { modifier: "none", key: "3" },
  { modifier: "none", key: "2" },
  { modifier: "none", key: "1" },
  { modifier: "none", key: "Backspace", repeat: true },
  { modifier: "none", key: "a" },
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

function keyDefsFrom(defs: { modifier: string; key: string; repeat?: boolean }[]) {
  return defs.map(({ modifier, key, repeat }) => {
    const mod = findModifierOption(modifier);
    return {
      key,
      ctrl: mod.ctrl,
      shift: mod.shift,
      alt: mod.alt,
      label: circleKeypadKeyLabel(modifier, key),
      repeat: !!repeat,
    };
  });
}

export function defaultKeyDefs() {
  return keyDefsFrom(DEFAULT_CIRCLE_KEYPAD_KEY_DEFS);
}

export function defaultShiftKeyDefs() {
  return keyDefsFrom(DEFAULT_CIRCLE_KEYPAD_SHIFT_KEY_DEFS);
}

export function defaultSpecialDefs() {
  return DEFAULT_CIRCLE_KEYPAD_SPECIALS.map((id) => {
    const p = findSpecialPreset(id);
    return p
      ? { label: p.label, action: p.action, payload: p.payload || null }
      : { label: "", action: "", payload: null };
  });
}

/** 保存された四隅の設定に対応する既定の操作を探し、その表示名を返す（保存された名前は、言語を変えても更新されないため）。 */
export function circleKeypadSpecialLabel(special: { label?: string, action?: string | null, payload?: unknown }): string {
  const preset = CIRCLE_KEYPAD_SPECIAL_PRESETS.find((p) =>
    p.action === special.action
    && JSON.stringify((p as { payload?: unknown }).payload || null) === JSON.stringify(special.payload || null));
  return preset?.label || special.label || special.action || "";
}

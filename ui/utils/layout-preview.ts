import type { LayoutPrefs, TitleBarPosition } from "./layout-prefs.ts";

export type PreviewScreen = "wide" | "narrow";
export type PreviewKeyboardBar = "off" | "sidebar" | "full";
export type PreviewPill = { kind: "off" } | { kind: "float" | "bar", position: "top" | "bottom" };

export interface LayoutPreviewModel {
  screen: PreviewScreen;
  tabAtBottom: boolean;
  titleBar: TitleBarPosition;
  keyboardBar: PreviewKeyboardBar;
  pill: PreviewPill;
}

function previewPill(mode: string): PreviewPill {
  const [kind, position] = mode.split("-");
  if ((kind === "float" || kind === "bar") && (position === "top" || position === "bottom")) return { kind, position };
  return { kind: "off" };
}

/** 表示設定の模式図に描く内容。狭い画面にはサイドバーが無く、キーボードバーは常に全幅。 */
export function layoutPreviewModel(prefs: LayoutPrefs, screen: PreviewScreen): LayoutPreviewModel {
  if (screen === "wide") {
    return {
      screen,
      tabAtBottom: prefs.wideTabPosition === "bottom",
      titleBar: prefs.wideTitleBarPosition,
      keyboardBar: prefs.wideKeyboardBarMode,
      pill: previewPill(prefs.wideInfoPillMode),
    };
  }
  return {
    screen,
    tabAtBottom: prefs.narrowTabPosition === "bottom",
    titleBar: prefs.narrowTitleBarPosition,
    keyboardBar: prefs.narrowKeyboardBar ? "full" : "off",
    pill: previewPill(prefs.narrowInfoPillMode),
  };
}

export type PreviewRow = "title" | "tabs" | "content" | "keys";

/** 画面の上から下への並び（ScreenMain.vue の order と同じ）。キーボードバーは、タブバーの位置に関わらず、ターミナルのすぐ下。 */
export function previewRowOrder(model: LayoutPreviewModel): PreviewRow[] {
  const rows: PreviewRow[] = [];
  if (model.titleBar === "top") rows.push("title");
  if (!model.tabAtBottom) rows.push("tabs");
  rows.push("content");
  if (model.keyboardBar !== "off") rows.push("keys");
  if (model.tabAtBottom) rows.push("tabs");
  if (model.titleBar === "bottom") rows.push("title");
  return rows;
}

/** 広い画面のサイドバーが、上から何行目の手前まで続くか。キーボードバーが全幅なら、その手前まで（キーボードバーはサイドバーの下にも広がる）。 */
export function previewSidebarRowCount(model: LayoutPreviewModel, rows: PreviewRow[]): number {
  if (model.screen !== "wide") return 0;
  return model.keyboardBar === "full" ? rows.indexOf("keys") : rows.length;
}

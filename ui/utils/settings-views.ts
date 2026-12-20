// Settings メニュー（SettingsMenu.vue）の遷移先。コマンドパレットから直接開くために使う。
import type { MessageKey } from "./i18n.ts";

export const SETTINGS_VIEW_ENTRIES: { view: string, labelKey: MessageKey, icon: string }[] = [
  { view: "WorkspaceEditList", labelKey: "settings.editWorkspaces", icon: "mdi-folder-edit-outline" },
  { view: "JobEditList", labelKey: "settings.editJobs", icon: "mdi-playlist-edit" },
  { view: "TerminalConfig", labelKey: "settings.terminal", icon: "mdi-format-font-size-increase" },
  { view: "EditorConfig", labelKey: "settings.editor", icon: "mdi-application-edit-outline" },
  { view: "DisplayConfig", labelKey: "settings.display", icon: "mdi-monitor-eye" },
  { view: "SidebarConfig", labelKey: "settings.sidebar", icon: "mdi-page-layout-sidebar-left" },
  { view: "CircleKeypadConfig", labelKey: "settings.circleKeypad", icon: "mdi-gesture-tap" },
  { view: "NotificationConfig", labelKey: "settings.notifications", icon: "mdi-bell-outline" },
  { view: "PreviewConfig", labelKey: "settings.previewServer", icon: "mdi-server" },
  { view: "AuthConfig", labelKey: "settings.auth", icon: "mdi-shield-lock-outline" },
  { view: "ApiTokensConfig", labelKey: "settings.tokens", icon: "mdi-key-chain-variant" },
  { view: "ServerProcesses", labelKey: "settings.serverProcesses", icon: "mdi-server" },
  { view: "ServerInfo", labelKey: "settings.systemInfo", icon: "mdi-information-outline" },
] as const;

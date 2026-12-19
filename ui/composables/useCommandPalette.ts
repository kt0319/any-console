import { t } from "../utils/i18n.ts";
import { computed, ref } from "vue";
import { emit } from "../app-bridge.ts";
import { useTerminalStore } from "../stores/terminal.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useLayoutStore } from "../stores/layout.ts";
import { useBusListener } from "./useBusListener.ts";
import { useSessionListOverlay } from "./useSessionListOverlay.ts";
import { useRecentJobs } from "./useRecentJobs.ts";
import { useToast } from "./useToast.ts";
import { useWorkspaceBranchCreate } from "./useWorkspaceBranchCreate.ts";
import { dispatchTextToTab } from "../utils/terminal-dispatch.ts";
import { filterPaletteItems, movePaletteIndex, queryActionKinds, resolvePaletteIcons, type PaletteItem, type QueryActionKind } from "../utils/command-palette.ts";
import { SETTINGS_VIEW_ENTRIES } from "../utils/settings-views.ts";
import { tabTitleLabel, workspaceBranchLabel } from "../utils/tab-label.ts";
import { paletteWorkspacePanes } from "../utils/workspace-panes.ts";

// セッションサイドバー（SessionListPanel.vue）の検索入力として統合。開き直しても保つためモジュール単位で持つ。
const query = ref("");
const activeIndex = ref(0);

/** command-palette:open でサイドバーを開く。検索入力フォーカス中に再度受けたらクリアして閉じる（トグル）。常時マウントされる場所から1回だけ呼ぶ。 */
export function useCommandPaletteOpener() {
  const { open, close, isSearchFocused } = useSessionListOverlay();
  const { loadRecentJobs } = useRecentJobs();
  useBusListener("command-palette:open", () => {
    if (isSearchFocused.value) {
      query.value = "";
      activeIndex.value = 0;
      close();
      return;
    }
    open({ focusSearch: true });
    void loadRecentJobs();
  });
}

export function useCommandPalette() {
  const terminalStore = useTerminalStore();
  const workspaceStore = useWorkspaceStore();
  const layoutStore = useLayoutStore();
  const { close: closeSessionList } = useSessionListOverlay();
  const { recentJobs, loadRecentJobs, runRecentJob } = useRecentJobs();
  const { createBranchIn, createWorktreeIn } = useWorkspaceBranchCreate();
  const toast = useToast();

  const items = computed<PaletteItem[]>(() => {
    const actionItems: PaletteItem[] = [
      { id: "action:new-terminal", group: "Actions", label: t("palette.newTerminal"), icons: [{ name: "mdi-console" }], run: () => emit("terminal:launch", {}) },
      { id: "action:open-session", group: "Actions", label: t("palette.openSession"), icons: [{ name: "mdi-plus" }], run: () => emit("workspace:openModal") },
      { id: "action:settings", group: "Actions", label: t("palette.settings"), icons: [{ name: "mdi-cog" }], run: () => emit("settings:open") },
    ];

    const settingsItems = SETTINGS_VIEW_ENTRIES.map(({ view, labelKey, icon }): PaletteItem => ({
      id: `settings:${view}`,
      group: "Settings",
      label: t("palette.settingsEntry", { label: t(labelKey) }),
      icons: [{ name: icon }],
      run: () => emit("settings:open", { view }),
    }));
    // tab は markRaw のため、ワークスペース紐付けの変化は tabWorkspaceVersion で追う
    terminalStore.tabWorkspaceVersion;
    const tabItems = terminalStore.openTabs.map((tab): PaletteItem => ({
      id: `tab:${tab.id}`,
      group: "Tabs",
      label: tabTitleLabel(tab, workspaceStore.allWorkspaces) || tab.label || t("common.terminalJob"),
      icons: resolvePaletteIcons([tab.wsIcon, tab.icon], "mdi-tab"),
      run: () => emit("tab:select", { tab, skipFocus: layoutStore.isTabBarAtBottom }),
    }));
    const workspaces = workspaceStore.allWorkspaces;
    const activeWorkspace = workspaces.find((w) => w.name === terminalStore.activeTab?.workspace);
    const detailItems = activeWorkspace
      ? paletteWorkspacePanes(activeWorkspace).map(({ pane, label, icon }): PaletteItem => ({
          id: `detail:${pane}`,
          group: "Detail",
          label: `${workspaceBranchLabel(activeWorkspace.name, workspaces)} | ${label}`,
          icons: [{ name: icon }],
          run: () => {
            workspaceStore.selectedWorkspace = activeWorkspace.name;
            emit("git:openFileModal", { pane });
          },
        }))
      : [];
    const launchItems = workspaces.map((ws): PaletteItem => ({
      id: `launch:${ws.name}`,
      group: "Launch",
      label: workspaceBranchLabel(ws.name, workspaces),
      icons: resolvePaletteIcons([{ name: ws.icon, color: ws.icon_color }], "mdi-console-line"),
      run: () => emit("terminal:launch", { workspace: ws.name, icon: ws.icon, iconColor: ws.icon_color }),
    }));
    const jobItems = recentJobs.value.map((job): PaletteItem => ({
      id: `job:${job.key}`,
      group: "Jobs",
      label: `${job.workspace} | ${job.jobLabel || job.jobName}`,
      icons: resolvePaletteIcons(
        [{ name: job.wsIcon, color: job.wsIconColor }, { name: job.jobIcon, color: job.jobIconColor }],
        job.pinned ? "mdi-pin" : "mdi-play",
      ),
      run: () => { void runRecentJob(job); },
    }));
    return [...actionItems, ...detailItems, ...tabItems, ...jobItems, ...launchItems, ...settingsItems];
  });

  // 検索入力が下端なら下側から候補を積む（最良の候補が入力の真上）
  const resultsFromBottom = computed(() => layoutStore.isTabBarAtBottom);
  const isSearching = computed(() => query.value.trim() !== "");
  // 入力そのものを引数にした操作。Enter で実行される先頭候補は一致したコマンドを優先するため後ろに出す。
  const queryItems = computed<PaletteItem[]>(() => {
    const text = query.value.trim();
    const tab = terminalStore.activeTab;
    const workspace = workspaceStore.allWorkspaces.find((w) => w.name === tab?.workspace);
    const kinds = queryActionKinds(text, { canCreateBranch: !!workspace?.is_git_repo, hasSession: !!tab?.sessionId });
    const workspaceLabel = workspace ? workspaceBranchLabel(workspace.name, workspaceStore.allWorkspaces) : "";
    return kinds.map((kind) => queryItem(kind, text, workspace?.name, workspaceLabel));
  });

  function queryItem(kind: QueryActionKind, text: string, workspaceName: string | undefined, workspaceLabel: string): PaletteItem {
    const tab = terminalStore.activeTab;
    switch (kind) {
      case "create-branch":
        return {
          id: "query:create-branch", group: "Git", label: t("palette.createBranch", { name: text, workspace: workspaceLabel }), icons: [{ name: "mdi-source-branch-plus" }],
          run: () => {
            if (!workspaceName) return;
            void createBranchIn(workspaceName, text).then((ok) => { if (ok) toast.success(t("palette.createdBranch", { name: text })); });
          },
        };
      case "create-worktree":
        return {
          id: "query:create-worktree", group: "Git", label: t("palette.createWorktree", { name: text, workspace: workspaceLabel }), icons: [{ name: "mdi-file-tree" }],
          run: () => { if (workspaceName) void createWorktreeIn(workspaceName, text); },
        };
      case "send-text":
        return {
          id: "query:send-text", group: "Terminal", label: t("palette.sendToTerminal", { text }), icons: [{ name: "mdi-keyboard-outline" }],
          run: () => {
            if (!dispatchTextToTab(tab, text)) toast.error(t("palette.terminalNotConnected"));
            else tab?.term?.focus?.();
          },
        };
      case "open-path":
        return {
          id: "query:open-path", group: "Files", label: t("palette.openPath", { path: text }), icons: [{ name: "mdi-file-search-outline" }],
          run: () => { if (tab?.sessionId) emit("terminal:path", { path: text, sessionId: tab.sessionId }); },
        };
    }
  }

  const results = computed(() => {
    const matched = filterPaletteItems(items.value, query.value);
    return isSearching.value ? [...matched, ...queryItems.value] : matched;
  });

  function setQuery(value: string) {
    query.value = value;
    activeIndex.value = 0;
    if (value.trim() !== "") void loadRecentJobs();
  }

  function moveActive(delta: number) {
    activeIndex.value = movePaletteIndex(activeIndex.value, delta, results.value.length);
  }

  // 実行後は検索をクリアしてセッション一覧へ戻す。モバイルは一覧が全面オーバーレイで画面を塞ぐため閉じる。
  function runItem(item: PaletteItem | undefined) {
    if (!item) return;
    setQuery("");
    if (layoutStore.isNarrowViewport) closeSessionList();
    item.run();
  }

  return { query, activeIndex, isSearching, resultsFromBottom, results, setQuery, moveActive, runItem };
}

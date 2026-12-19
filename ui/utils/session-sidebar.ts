import { t } from "./i18n.ts";
import { dispatchWorkspaceLabel } from "./dispatch-request.ts";
import { baseWorkspaceName, findWorkspaceByName, groupTabsByBaseWorkspace } from "./worktree.ts";
import { buildPillFields, type PillFieldsContext } from "./pill-fields.ts";

/** 色のみで状態を示さないためアイコンとラベルを併記する。idle はバッジを出さない。 */
export const AGENT_STATE_META = Object.freeze({
  working: Object.freeze({ icon: "mdi-autorenew", get label() { return t("agentState.working"); }, className: "agent-state-working" }),
  blocked: Object.freeze({ icon: "mdi-alert-circle-outline", get label() { return t("agentState.blocked"); }, className: "agent-state-blocked" }),
});

/** idle は null。 */
export function resolveAgentBadgeState(rawState?: string): string | null {
  if (!rawState || rawState === "idle") return null;
  return rawState;
}

export function agentStateDescriptor(state?: string | null): { icon: string; label: string; className: string } | null {
  return (state && AGENT_STATE_META[state as keyof typeof AGENT_STATE_META]) || null;
}

/** TabBar と同じく autoDiscovered を除外し、openTabs の順で並べる。 */
export function sessionSidebarItems(
  tabs: any[],
  workspaces: any[],
  ctx: PillFieldsContext & {
    tabFlags?: Record<string | number, any>;
    agentStates?: Record<string, string>;
    phraseNotifySessions?: Record<string, boolean>;
  } = {},
) {
  const { tabFlags = {}, agentStates = {}, phraseNotifySessions = {} } = ctx;
  const rows = (tabs || [])
    .filter((tab) => !tabFlags[tab.id]?.autoDiscovered)
    .map((tab) => {
      const ws = findWorkspaceByName(tab.workspace, workspaces);
      // worktree 行はブランチを下段で別表示するためベース名のみ。ベアターミナルは「[terminal] パス名」。
      const bareTerminalLabel = tab.label ? `[terminal] ${tab.label}` : "[terminal]";
      const label = ws?.worktree ? (ws.worktree_base || ws.name || "") : (tab.workspace || bareTerminalLabel);
      const pill = buildPillFields(tab.workspace, ws, ctx);
      return {
        tab,
        id: tab.id,
        sessionId: tab.sessionId,
        label,
        icon: tab.wsIcon || tab.icon || null,
        // ワークスペースアイコンとジョブアイコンは別枠で併記する（TabItem.vue と同じ）。
        wsIcon: tab.wsIcon || null,
        jobIcon: tab.icon || null,
        isWorktree: !!ws?.worktree,
        ...pill,
        agent: agentStateDescriptor(resolveAgentBadgeState(agentStates[tab.sessionId])),
        phraseNotify: !!phraseNotifySessions[tab.sessionId],
        inGroup: false,
        groupLast: false,
        compact: false,
      };
    });
  for (const group of groupTabsByBaseWorkspace(rows)) {
    if (group.items.length < 2) continue;
    for (const row of group.items) row.inGroup = true;
    group.items[group.items.length - 1].groupLast = true;
    // グループの先頭行がワークスペース名を出すので、2行目以降のworktreeは名前の行を省いて1行にする。
    for (const row of group.items.slice(1)) row.compact = row.isWorktree;
  }
  return rows;
}

/** タブが無いワークスペースの承認待ち dispatch を、セッション行と同じピル情報で出す行データ。 */
export function pendingDispatchSidebarItems(
  workspaces: any[],
  openTabWorkspaceNames: Set<string>,
  ctx: Parameters<typeof sessionSidebarItems>[2] = {},
) {
  const { dispatchQueue = [] } = ctx;
  const names = new Set<string>();
  for (const item of dispatchQueue) {
    const wsName = dispatchWorkspaceLabel(item.request);
    if (wsName && !openTabWorkspaceNames.has(wsName)) names.add(wsName);
  }
  return Array.from(names).map((wsName) => ({
    ...tablessSidebarItem(wsName, workspaces, ctx),
    agent: { icon: "mdi-inbox-arrow-down-outline", label: "Pending", className: "agent-state-dispatch-pending" },
  }));
}

/** タブを持たないワークスペースの行データ（承認待ち dispatch と、開いていない worktree で共通）。 */
export function tablessSidebarItem(
  wsName: string,
  workspaces: any[],
  ctx: Parameters<typeof sessionSidebarItems>[2] = {},
) {
  const ws = findWorkspaceByName(wsName, workspaces);
  const pill = buildPillFields(wsName, ws, ctx);
  return {
    workspace: wsName,
    label: ws?.worktree ? (ws.worktree_base || ws.name || wsName) : wsName,
    wsIcon: ws?.icon ? { name: ws.icon, color: ws.icon_color } : null,
    jobIcon: null,
    isWorktree: !!ws?.worktree,
    agent: null as ReturnType<typeof agentStateDescriptor>,
    phraseNotify: false,
    ...pill,
  };
}

/** 期限内の orchestrator トークンの `allowed_workspaces` を、重複なしで連結する。範囲の指定が無い（全ワークスペース）トークンは行を増やさない。 */
export function orchestratorWorkspaceNames(
  tokens: { scope?: string, allowed_workspaces?: string[], expires_at?: number | null }[],
  nowSec: number,
): string[] {
  const names = new Set<string>();
  for (const token of tokens || []) {
    if (token.scope !== "orchestrator") continue;
    if (token.expires_at != null && token.expires_at <= nowSec) continue;
    for (const name of token.allowed_workspaces || []) names.add(name);
  }
  return [...names];
}

/** 期限内の orchestrator トークンごとに、許可しているワークスペース名 → トークン名の一覧を返す。範囲の指定が無いトークンは含めない。 */
export function orchestratorTokenNamesByWorkspace(
  tokens: { scope?: string, name?: string, allowed_workspaces?: string[], expires_at?: number | null }[],
  nowSec: number,
): Record<string, string[]> {
  const byWorkspace: Record<string, string[]> = {};
  for (const token of tokens || []) {
    if (token.scope !== "orchestrator" || !token.name) continue;
    if (token.expires_at != null && token.expires_at <= nowSec) continue;
    for (const workspace of token.allowed_workspaces || []) {
      (byWorkspace[workspace] ??= []).push(token.name);
    }
  }
  return byWorkspace;
}

/**
 * orchestrator が束ねるワークスペースを、セッションが無くても薄い行で出す。
 * 既にタブがある（worktree のタブを含む）ワークスペースと、除外指定（承認待ち行で出るもの）は出さない。
 */
export function orchestratedWorkspaceSidebarItems(
  workspaces: any[],
  names: string[],
  openTabWorkspaceNames: Set<string>,
  excludeNames: Set<string>,
  ctx: Parameters<typeof sessionSidebarItems>[2] = {},
) {
  const openBases = new Set([...openTabWorkspaceNames].map((name) => baseWorkspaceName(name)));
  const seen = new Set<string>();
  const rows: ReturnType<typeof tablessSidebarItem>[] = [];
  for (const name of names) {
    const ws = (workspaces || []).find((w) => w.name === name && !w.worktree);
    if (!ws || seen.has(ws.name)) continue;
    seen.add(ws.name);
    if (openBases.has(ws.name) || excludeNames.has(ws.name)) continue;
    rows.push(tablessSidebarItem(ws.name, workspaces, ctx));
  }
  return rows;
}

/** ベースのセッションが開いているワークスペースについて、タブの無い worktree をベース名ごとに集める。 */
export function inactiveWorktreesByBase(
  tabs: { workspace?: string | null }[],
  workspaces: any[],
): Record<string, any[]> {
  const openNames = new Set(tabs.map((t) => t.workspace).filter((w): w is string => Boolean(w)));
  const openBases = new Set([...openNames].map((name) => baseWorkspaceName(name)));
  const byBase: Record<string, any[]> = {};
  for (const ws of workspaces || []) {
    if (!ws.worktree || !ws.worktree_base) continue;
    if (!openBases.has(ws.worktree_base) || openNames.has(ws.name)) continue;
    (byBase[ws.worktree_base] ||= []).push(ws);
  }
  return byBase;
}

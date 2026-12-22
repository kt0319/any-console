import { buildTrailingPeekItems, findChangedTrailingItems, trailingItemsSignature } from "./pill-peek.ts";
import { buildPillFields } from "./pill-fields.ts";

// タブの無いワークスペースの「最近動いた」判定。ピーク（usePillPeek）と同じ項目・同じ比較関数で、
// 値が変わったワークスペースを一定時間だけサイドバーに出すために使う。
// ワークスペースのステータス（変更・ブランチ）だけが対象。PR / Actions などはタブのあるワークスペースしか取得しない。
const ACTIVITY_ITEM_KEYS = new Set(["changes", "branch"]);

export type WorkspaceActivityState = {
  signatures: Map<string, Map<string, string>>;
  /** ワークスペースごとの、サイドバーに出し終える時刻（ms）。 */
  expiresAt: Map<string, number>;
};

/** サイドバーに動きを出す対象（ベースのワークスペースで、編集画面で「出さない」にしていないもの）。 */
export function sidebarActiveWorkspaceNames(workspaces: Record<string, any>[]): string[] {
  return (workspaces || []).filter((w) => !w.worktree && !w.sidebar_hidden).map((w) => w.name as string);
}

export function createWorkspaceActivityState(expiresAt: Map<string, number> = new Map()): WorkspaceActivityState {
  return { signatures: new Map(), expiresAt };
}

/** 保存した「名前 → 時刻（ms）」を読み戻す。形式が壊れていたら、その項目を捨てる。 */
export function parseStoredTimes(raw: unknown): Map<string, number> {
  const times = new Map<string, number>();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return times;
  for (const [name, at] of Object.entries(raw)) {
    if (typeof at === "number" && Number.isFinite(at) && at > 0) times.set(name, at);
  }
  return times;
}

/** ステータスが未取得（`clean` が無い）なら null。取得前の空の値を「変化」と誤検知しないため。 */
export function workspaceActivityItems(
  name: string,
  ws: any,
  infoPillConfig: Record<string, boolean>,
): { key: string; text: string }[] | null {
  if (typeof ws?.clean !== "boolean") return null;
  const pill = buildPillFields(name, ws, {});
  return buildTrailingPeekItems({
    isGitRepo: pill.isGitRepo,
    isDirty: pill.dirty,
    changedFiles: pill.changedFiles,
    insertions: pill.insertions,
    deletions: pill.deletions,
    statusCounts: pill.statusCounts,
    branch: pill.branch,
    ahead: pill.ahead,
    behind: pill.behind,
  }, infoPillConfig).filter((item) => ACTIVITY_ITEM_KEYS.has(item.key));
}

/** 動いたワークスペースは、今から visibleMs の間だけ出す。初めて見たワークスペースは基準にするだけで、「動いた」とはしない。出し終えた項目は捨てる。 */
export function reduceWorkspaceActivity(
  state: WorkspaceActivityState,
  observations: { name: string; items: { key: string; text: string }[] }[],
  now: number,
  visibleMs: number,
): WorkspaceActivityState {
  const signatures = new Map<string, Map<string, string>>();
  const expiresAt = new Map([...state.expiresAt].filter(([, at]) => at > now));
  for (const { name, items } of observations) {
    const previous = state.signatures.get(name);
    if (previous && findChangedTrailingItems(items, previous).length > 0) expiresAt.set(name, now + visibleMs);
    signatures.set(name, trailingItemsSignature(items));
  }
  return { signatures, expiresAt };
}

/** worktree が増減した作成元ごとの変化。前回の名前の一覧が無い作成元は、基準にするだけで、変化とはしない。 */
export function diffWorktreeNames(
  previous: Map<string, Set<string>>,
  current: Map<string, Set<string>>,
): { base: string; added: number; removed: number; addedNames: string[] }[] {
  const changes: { base: string; added: number; removed: number; addedNames: string[] }[] = [];
  for (const [base, names] of current) {
    const before = previous.get(base);
    if (!before) continue;
    const addedNames = [...names].filter((name) => !before.has(name));
    const removed = [...before].filter((name) => !names.has(name)).length;
    if (addedNames.length || removed) changes.push({ base, added: addedNames.length, removed, addedNames });
  }
  return changes;
}

/** 動いたこととして、指定したワークスペースを、今から visibleMs の間出す。 */
export function markWorkspaceActive(state: WorkspaceActivityState, names: string[], now: number, visibleMs: number): WorkspaceActivityState {
  const expiresAt = new Map(state.expiresAt);
  for (const name of names) expiresAt.set(name, now + visibleMs);
  return { signatures: state.signatures, expiresAt };
}

/** 隠したワークスペースの出す時間を終わらせる。次に動くまで出ない。 */
export function dismissWorkspaceActivity(state: WorkspaceActivityState, names: string[]): WorkspaceActivityState {
  const expiresAt = new Map(state.expiresAt);
  for (const name of names) expiresAt.delete(name);
  return { signatures: state.signatures, expiresAt };
}

/** 前回の一覧に無く、今回の一覧にある名前（サイドバーに新しく出た行）。 */
export function newlyActiveNames(previous: Set<string>, current: Set<string>): string[] {
  return [...current].filter((name) => !previous.has(name));
}

export function recentlyActiveWorkspaceNames(state: WorkspaceActivityState, now: number): Set<string> {
  const names = new Set<string>();
  for (const [name, at] of state.expiresAt) {
    if (at > now) names.add(name);
  }
  return names;
}

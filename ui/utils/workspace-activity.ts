import { buildTrailingPeekItems, findChangedTrailingItems, trailingItemsSignature } from "./pill-peek.ts";
import { buildPillFields } from "./pill-fields.ts";

// タブの無いワークスペースの「最近動いた」判定。ピーク（usePillPeek）と同じ項目・同じ比較関数で、
// 値が変わったワークスペースを一定時間だけサイドバーに出すために使う。
// ワークスペースのステータス（変更・ブランチ）だけが対象。PR / Actions などはタブのあるワークスペースしか取得しない。
const ACTIVITY_ITEM_KEYS = new Set(["changes", "branch"]);

export type WorkspaceActivityState = {
  signatures: Map<string, Map<string, string>>;
  changedAt: Map<string, number>;
};

/** サイドバーに動きを出す対象（ベースのワークスペースで、編集画面で「出さない」にしていないもの）。 */
export function sidebarActiveWorkspaceNames(workspaces: Record<string, any>[]): string[] {
  return (workspaces || []).filter((w) => !w.worktree && !w.sidebar_hidden).map((w) => w.name as string);
}

export function createWorkspaceActivityState(): WorkspaceActivityState {
  return { signatures: new Map(), changedAt: new Map() };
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

/** 初めて見たワークスペースは基準にするだけで、「動いた」とはしない。 */
export function reduceWorkspaceActivity(
  state: WorkspaceActivityState,
  observations: { name: string; items: { key: string; text: string }[] }[],
  now: number,
): WorkspaceActivityState {
  const signatures = new Map<string, Map<string, string>>();
  const changedAt = new Map(state.changedAt);
  for (const { name, items } of observations) {
    const previous = state.signatures.get(name);
    if (previous && findChangedTrailingItems(items, previous).length > 0) changedAt.set(name, now);
    signatures.set(name, trailingItemsSignature(items));
  }
  return { signatures, changedAt };
}

/** 指定した名前のうち、いちばん新しい変化の時刻。どれも動いていなければ undefined。 */
export function latestChangedAt(changedAt: Map<string, number>, names: string[]): number | undefined {
  const times = names.map((name) => changedAt.get(name)).filter((time): time is number => time !== undefined);
  return times.length ? Math.max(...times) : undefined;
}

/** 隠した時刻と同じかそれ以前の変化しか無いなら、隠したまま。隠した後に動いたら、また出す。 */
export function isDismissedUntilNextChange(dismissedAt: number | undefined, latestChange: number | undefined): boolean {
  return dismissedAt !== undefined && (latestChange === undefined || latestChange <= dismissedAt);
}

export function recentlyActiveWorkspaceNames(state: WorkspaceActivityState, now: number, visibleMs: number): Set<string> {
  const names = new Set<string>();
  for (const [name, at] of state.changedAt) {
    if (now - at < visibleMs) names.add(name);
  }
  return names;
}

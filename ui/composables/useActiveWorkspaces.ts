import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { emit } from "../app-bridge.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useInfoPillConfigStore } from "../stores/info-pill-config.ts";
import { useLayoutPrefs } from "./useLayoutPrefs.ts";
import { LS_KEY_ACTIVE_WORKSPACE_EXPIRES_AT } from "../utils/constants.ts";
import { safeJsonLoad, safeJsonSave } from "../utils/storage.ts";
import {
  createWorkspaceActivityState,
  diffWorktreeNames,
  dismissWorkspaceActivity,
  markWorkspaceActive,
  parseStoredTimes,
  recentlyActiveWorkspaceNames,
  reduceWorkspaceActivity,
  sidebarActiveWorkspaceNames,
  workspaceActivityItems,
  type WorkspaceActivityState,
} from "../utils/workspace-activity.ts";
import { baseWorkspaceName } from "../utils/worktree.ts";

const EXPIRY_CHECK_INTERVAL_MS = 15_000;

// モバイルではサイドバーが閉じている間も変化を拾うため、常に描画される画面（ScreenMain）で観測する。
// 「出し終える時刻」だけを端末（localStorage）に保存し、再読み込み後も残り時間のある行を出す。
// 前回の値（signatures）は保存しない。閉じている間の変化は拾わず、再読み込み後の最初の値を基準にする。
const state = shallowRef(createWorkspaceActivityState(parseStoredTimes(safeJsonLoad(LS_KEY_ACTIVE_WORKSPACE_EXPIRES_AT, null))));
const now = ref(Date.now());

function updateState(next: WorkspaceActivityState) {
  state.value = next;
  safeJsonSave(LS_KEY_ACTIVE_WORKSPACE_EXPIRES_AT, Object.fromEntries(next.expiresAt));
}

/** サイドバーに動きを出す設定のワークスペースと、その worktree を観測し、変化があったものを記録する。ScreenMain から1度だけ呼ぶ。 */
export function observeActiveWorkspaces() {
  const workspaceStore = useWorkspaceStore();
  const infoPillConfig = useInfoPillConfigStore();
  const layoutPrefs = useLayoutPrefs();

  const targetNames = computed(() => sidebarActiveWorkspaceNames(workspaceStore.allWorkspaces));

  // 作成元だけでなく、その worktree の編集も、作成元の行を出すきっかけにする。
  const observations = computed(() => targetNames.value.flatMap((base) => {
    const targets = workspaceStore.allWorkspaces.filter((w) => (w.name === base && !w.worktree) || w.worktree_base === base);
    return targets.flatMap((ws) => {
      const items = workspaceActivityItems(ws.name, ws, {
        branch: infoPillConfig.branch,
        changes: infoPillConfig.changes,
      });
      return items ? [{ name: ws.name as string, items }] : [];
    });
  }));

  watch(observations, (current) => {
    now.value = Date.now();
    updateState(reduceWorkspaceActivity(state.value, current, now.value, layoutPrefs.value.sidebarActiveMinutes * 60_000));
  }, { immediate: true });

  // worktree が増減したら、作成元の行を出して、増減をピークで知らせる（エージェントが作る・消す場合も含む）。
  // 作成元の一覧が取れていない間（読み込み前・取得失敗）は、増減とは扱わない。
  const worktreeNamesByBase = computed(() => new Map(targetNames.value.map((base) => [
    base,
    new Set(workspaceStore.allWorkspaces.filter((w) => w.worktree_base === base).map((w) => w.name as string)),
  ])));
  watch(worktreeNamesByBase, async (current, previous) => {
    const changes = diffWorktreeNames(previous, current);
    if (changes.length === 0) return;
    now.value = Date.now();
    updateState(markWorkspaceActive(state.value, changes.flatMap((c) => [c.base, ...c.addedNames]), now.value, layoutPrefs.value.sidebarActiveMinutes * 60_000));
    // 行が描画されて、ピークの受け口が付いてから知らせる。
    await nextTick();
    for (const { base, added, removed } of changes) {
      const text = [added ? `Worktree +${added}` : "", removed ? `Worktree −${removed}` : ""].filter(Boolean).join(" ");
      emit("worktree:changed", { wsName: base, text, added, removed });
    }
  });

  const timer = setInterval(() => { now.value = Date.now(); }, EXPIRY_CHECK_INTERVAL_MS);
  onBeforeUnmount(() => clearInterval(timer));
}

/** サイドバーに出す対象（編集画面で「出さない」にしていないワークスペース）。 */
export function useActiveWorkspaceTargets() {
  const workspaceStore = useWorkspaceStore();
  return computed(() => sidebarActiveWorkspaceNames(workspaceStore.allWorkspaces));
}

/** ワークスペースが最後に動いた時刻（ms）。出す時間が終わっていれば undefined。 */
export function activeWorkspaceChangedAt(name: string): number | undefined {
  const expiresAt = state.value.expiresAt.get(name);
  if (expiresAt === undefined || expiresAt <= now.value) return undefined;
  return expiresAt - useLayoutPrefs().value.sidebarActiveMinutes * 60_000;
}

/** マイナスボタンで隠す。作成元と、その worktree の出す時間を終わらせ、次に動くまで出さない。 */
export function dismissActiveWorkspace(base: string, worktreeNames: string[]) {
  updateState(dismissWorkspaceActivity(state.value, [base, ...worktreeNames]));
}

/** ワークスペース（worktree を含む）の最後のタブが閉じたら、非活性の行も出さない。次に動けば、また出る。 */
export function dismissClosedWorkspace(
  closed: string | null | undefined,
  remainingTabs: { workspace?: string | null }[],
  workspaces: { name?: string, worktree_base?: string }[],
) {
  const base = baseWorkspaceName(closed);
  if (!base || remainingTabs.some((t) => baseWorkspaceName(t.workspace) === base)) return;
  dismissActiveWorkspace(base, workspaces.filter((w) => w.worktree_base === base).map((w) => w.name as string));
}

export function useRecentlyActiveWorkspaces() {
  const layoutPrefs = useLayoutPrefs();
  // 0 に変えた時点で、保存済みの残り時間がある行も消す。
  return computed(() => (layoutPrefs.value.sidebarActiveMinutes === 0 ? new Set<string>() : recentlyActiveWorkspaceNames(state.value, now.value)));
}

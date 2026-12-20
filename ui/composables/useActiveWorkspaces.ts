import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useInfoPillConfigStore } from "../stores/info-pill-config.ts";
import { useSidebarPrefs } from "./useSidebarPrefs.ts";
import { ACTIVE_WORKSPACE_VISIBLE_MS } from "../utils/constants.ts";
import { activeWorkspaceTargets } from "../utils/sidebar-prefs.ts";
import {
  createWorkspaceActivityState,
  recentlyActiveWorkspaceNames,
  reduceWorkspaceActivity,
  workspaceActivityItems,
} from "../utils/workspace-activity.ts";

const EXPIRY_CHECK_INTERVAL_MS = 15_000;

// モバイルではサイドバーが閉じている間も変化を拾うため、常に描画される画面（ScreenMain）で観測する。
const state = shallowRef(createWorkspaceActivityState());
const now = ref(Date.now());

/** サイドバーの設定で選んだワークスペースと、その worktree を観測し、変化があったものを記録する。ScreenMain から1度だけ呼ぶ。 */
export function observeActiveWorkspaces() {
  const workspaceStore = useWorkspaceStore();
  const infoPillConfig = useInfoPillConfigStore();
  const prefs = useSidebarPrefs();

  const targetNames = computed(() => activeWorkspaceTargets(
    prefs.value,
    workspaceStore.allWorkspaces.filter((w) => !w.worktree).map((w) => w.name as string),
  ));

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
    state.value = reduceWorkspaceActivity(state.value, current, now.value);
  }, { immediate: true });

  const timer = setInterval(() => { now.value = Date.now(); }, EXPIRY_CHECK_INTERVAL_MS);
  onBeforeUnmount(() => clearInterval(timer));
}

/** サイドバーに出す対象（設定で選んだワークスペース）。 */
export function useActiveWorkspaceTargets() {
  const workspaceStore = useWorkspaceStore();
  const prefs = useSidebarPrefs();
  return computed(() => activeWorkspaceTargets(
    prefs.value,
    workspaceStore.allWorkspaces.filter((w) => !w.worktree).map((w) => w.name as string),
  ));
}

/** ワークスペースが最後に動いた時刻（ms）。動いていなければ undefined。 */
export function activeWorkspaceChangedAt(name: string): number | undefined {
  return state.value.changedAt.get(name);
}

export function useRecentlyActiveWorkspaces() {
  return computed(() => recentlyActiveWorkspaceNames(state.value, now.value, ACTIVE_WORKSPACE_VISIBLE_MS));
}

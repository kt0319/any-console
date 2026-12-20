import { computed, onBeforeUnmount, ref, shallowRef, watch } from "vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useInfoPillConfigStore } from "../stores/info-pill-config.ts";
import { useManagerWorkspaces } from "./useManagerWorkspaces.ts";
import { MANAGED_ACTIVITY_VISIBLE_MS } from "../utils/constants.ts";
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

/** manager トークンの範囲のワークスペースを観測し、変化があったものを記録する。ScreenMain から1度だけ呼ぶ。 */
export function observeManagedWorkspaceActivity() {
  const workspaceStore = useWorkspaceStore();
  const infoPillConfig = useInfoPillConfigStore();
  const { names, load } = useManagerWorkspaces();
  load();

  const observations = computed(() => names.value.flatMap((name) => {
    const ws = workspaceStore.allWorkspaces.find((w) => w.name === name && !w.worktree);
    const items = workspaceActivityItems(name, ws, {
      branch: infoPillConfig.branch,
      changes: infoPillConfig.changes,
    });
    return items ? [{ name, items }] : [];
  }));

  watch(observations, (current) => {
    now.value = Date.now();
    state.value = reduceWorkspaceActivity(state.value, current, now.value);
  }, { immediate: true });

  const timer = setInterval(() => { now.value = Date.now(); }, EXPIRY_CHECK_INTERVAL_MS);
  onBeforeUnmount(() => clearInterval(timer));
}

/** ワークスペースが最後に動いた時刻（ms）。動いていなければ undefined。 */
export function managedWorkspaceChangedAt(name: string): number | undefined {
  return state.value.changedAt.get(name);
}

export function useRecentlyActiveManagedWorkspaces() {
  return computed(() => recentlyActiveWorkspaceNames(state.value, now.value, MANAGED_ACTIVITY_VISIBLE_MS));
}

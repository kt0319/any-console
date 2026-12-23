import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useTerminalStore } from "../stores/terminal.ts";
import { baseWorkspaceName } from "../utils/worktree.ts";
import { useRecentlyActiveWorkspaces } from "./useActiveWorkspaces.ts";
import { useLayoutPrefs } from "./useLayoutPrefs.ts";
import { useBusListener } from "./useBusListener.ts";
import { newlyActiveNames } from "../utils/workspace-activity.ts";
import { SIDEBAR_ACTIVITY_ICON_DURATION_MS } from "../utils/constants.ts";

export type SidebarActivityIconKind = "active" | "added";
type SidebarActivityIconItem = { name: string; kind: SidebarActivityIconKind };

/** サイドバーが閉じている間に動いた、タブの無い（非活性の）ワークスペースを、1つずつ順に、一定時間だけ返す（ハンバーガーのアイコンと入れ替えて出す用）。 */
export function useSidebarActivityIcon(isSidebarOpen: Ref<boolean>) {
  const workspaceStore = useWorkspaceStore();
  const terminalStore = useTerminalStore();
  const recentlyActive = useRecentlyActiveWorkspaces();
  const layoutPrefs = useLayoutPrefs();
  const queue: SidebarActivityIconItem[] = [];
  const current = ref<SidebarActivityIconItem | null>(null);
  let timer: ReturnType<typeof setTimeout> | null = null;

  // ワークツリーのタブも、作成元のタブとして数える（サイドバーの非活性の行と同じ）。
  function hasOpenTab(name: string): boolean {
    return terminalStore.openTabs.some((tab) => tab.workspace && baseWorkspaceName(tab.workspace) === name);
  }

  const activityIcon = computed(() => {
    if (current.value === null || hasOpenTab(current.value.name)) return null;
    const workspace = workspaceStore.allWorkspaces.find((w) => w.name === current.value!.name);
    return workspace ? { workspace, kind: current.value.kind } : null;
  });

  function showNext() {
    current.value = queue.shift() ?? null;
    if (current.value === null) return;
    timer = setTimeout(showNext, SIDEBAR_ACTIVITY_ICON_DURATION_MS);
  }

  function reset() {
    if (timer) clearTimeout(timer);
    timer = null;
    queue.length = 0;
    current.value = null;
  }

  // 同じ名前が表示中か待機中なら、重ねて出さない。「新しく出た」だけの項目は、ワークツリーの増減が分かった時点で、その種類に置き換える。
  function mergeInto(existing: SidebarActivityIconItem | undefined, item: SidebarActivityIconItem): SidebarActivityIconItem | null {
    if (!existing || existing.name !== item.name) return null;
    if (existing.kind === item.kind) return existing;
    return existing.kind === "active" ? { ...existing, kind: item.kind } : null;
  }

  function enqueue(items: SidebarActivityIconItem[]) {
    if (isSidebarOpen.value || layoutPrefs.value.sidebarActiveMinutes === 0) return;
    for (const item of items.filter((i) => !hasOpenTab(i.name))) {
      const merged = mergeInto(current.value ?? undefined, item);
      if (merged) { current.value = merged; continue; }
      const queuedIndex = queue.findIndex((q) => mergeInto(q, item));
      if (queuedIndex >= 0) { queue[queuedIndex] = mergeInto(queue[queuedIndex], item)!; continue; }
      queue.push(item);
    }
    if (current.value === null) showNext();
  }

  // ワークツリーを消しただけの時は、作成元の行が出ても、バッジは出さない。
  function cancelActive(name: string) {
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].name === name && queue[i].kind === "active") queue.splice(i, 1);
    }
    if (current.value?.name === name && current.value.kind === "active") {
      if (timer) clearTimeout(timer);
      showNext();
    }
  }

  watch(recentlyActive, (now, previous) => {
    enqueue(newlyActiveNames(previous, now).map((name) => ({ name, kind: "active" as const })));
  });

  // 行がすでに出ている間のワークツリーの増減も知らせる。
  useBusListener("worktree:changed", ({ wsName, added, removed }: { wsName?: string, added?: number, removed?: number }) => {
    if (!wsName) return;
    if (added) enqueue([{ name: wsName, kind: "added" }]);
    else if (removed) cancelActive(wsName);
  });

  watch(isSidebarOpen, (open) => { if (open) reset(); });
  onBeforeUnmount(reset);

  return { activityIcon };
}

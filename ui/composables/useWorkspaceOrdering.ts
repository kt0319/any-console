import { t } from "../utils/i18n.ts";
import { computed, type ComputedRef, type Ref } from "vue";
import { useApi } from "./useApi.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useListDragSort } from "./useListDragSort.ts";
import { useWorkspaceListDrag } from "./useWorkspaceListDrag.ts";
import { deriveGroupChanges } from "../utils/workspace-groups.ts";
import { EP_GROUP_ORDER, EP_WORKSPACE_ORDER } from "../utils/endpoints.ts";

type FlatRow = { type: string } & Record<string, any>;

/** Edit Workspaces 一覧の並べ替え永続化（グループは /group-order、ワークスペース行は所属変更 + /workspace-order）。アンマウント時に cleanupWsDrag を呼ぶこと。 */
export function useWorkspaceOrdering(options: {
  flatList: ComputedRef<FlatRow[]>,
  listEl: Ref<HTMLElement | null>,
}) {
  const workspaceStore = useWorkspaceStore();
  const { apiPut, wsEndpoint } = useApi();

  const { dragFromIdx, dragOverIdx: groupDragOver, onDragStart: onGroupDragStart } = useListDragSort({
    rowSelector: ".edit-workspaces .ws-group-header",
    onReorder: async (from, to) => {
      const groups = [...workspaceStore.groups];
      const [moved] = groups.splice(from, 1);
      groups.splice(to, 0, moved);
      await apiPut(EP_GROUP_ORDER, { order: groups.map((g) => g.id) }, { errorMessage: t("workspaceOrder.groupOrderFailed") });
      await workspaceStore.fetchGroups();
    },
  });
  // null は「非ドラッグ中」（テンプレートの数値比較は常に false になる）。
  // 比較式の型エラーを避けるため number として扱う（実行時の値・挙動は不変）。
  const groupDragFrom = computed(() => dragFromIdx.value as number);

  async function saveOrderAndGroups(finalList: FlatRow[]) {
    const { changes: groupChanges, visibleOrder } = deriveGroupChanges(finalList as Parameters<typeof deriveGroupChanges>[0]);

    for (const { ws, newGroupId } of groupChanges) {
      await apiPut(wsEndpoint(ws.name, "config"), {
        icon: ws.icon || "",
        icon_color: ws.icon_color || "",
        group_id: newGroupId,
      }, { errorMessage: t("workspaceOrder.groupUpdateFailed") });
    }

    // 非表示(折りたたみ)のワークスペースを末尾に温存してフル順序を構築
    const allWsIds = workspaceStore.allWorkspaces.map((ws) => ws.id || ws.name);
    const visibleSet = new Set(visibleOrder);
    const hiddenOrder = allWsIds.filter((id) => !visibleSet.has(id));
    const fullOrder = [...visibleOrder, ...hiddenOrder];

    await apiPut(EP_WORKSPACE_ORDER, { order: fullOrder }, { errorMessage: t("workspaceOrder.workspaceOrderFailed") });
    await workspaceStore.fetchWorkspaces();
  }

  const { dragIdx, dragOffsetY, dragFlatList, onDragStart, cleanup: cleanupWsDrag } = useWorkspaceListDrag({
    flatList: options.flatList,
    listEl: options.listEl,
    rowSelector: ".edit-workspace-item",
    onReorder: saveOrderAndGroups,
  });

  return {
    groupDragFrom,
    groupDragOver,
    onGroupDragStart,
    dragIdx,
    dragOffsetY,
    dragFlatList,
    onDragStart,
    cleanupWsDrag,
  };
}

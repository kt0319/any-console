<template>
  <div class="modal-scroll-body edit-workspaces">
    <button type="button" class="list-outline-btn" @click="pushView('WorkspaceAdd')">
      <span class="mdi mdi-plus" aria-hidden="true"></span> Add workspace
    </button>
    <template v-for="item in rows" :key="item.type === 'header' ? 'h-' + item.group.id : item.ws.name">
      <div v-if="item.type === 'header'" class="ws-group-header">
        <span class="ws-group-title">{{ item.group.name }}</span>
      </div>
      <button v-else type="button" class="settings-menu-item edit-workspace-row" @click="editWorkspace(item.ws)">
        <span v-html="renderIconStr(item.ws.icon || 'mdi-console', item.ws.icon_color, 18)"></span>
        <span class="edit-workspace-name">{{ item.ws.name }}</span>
        <span class="mdi mdi-chevron-right edit-workspace-chevron" aria-hidden="true"></span>
      </button>
    </template>
    <div v-if="rows.length === 0" class="workspace-list-empty">No workspaces to display</div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useModalView } from "../composables/useModalView.ts";
import { buildFlatList, workspacesInGroup } from "../utils/workspace-groups.ts";
import { renderIconStr } from "../utils/render-icon.ts";

// default null はテスト用。実行時は常に provide されるため non-null で扱う。
const modalView = useModalView();
const pushView = modalView.pushView!;
modalView.modalTitle!.value = "Edit Workspaces";

const workspaceStore = useWorkspaceStore();

const rows = computed<({ type: string } & Record<string, any>)[]>(() =>
  buildFlatList(
    workspacesInGroup(workspaceStore.allWorkspaces, null),
    workspaceStore.groups,
    (groupId) => workspacesInGroup(workspaceStore.allWorkspaces, groupId),
  ),
);

function editWorkspace(ws: Record<string, any>) {
  pushView("WorkspaceEdit", { workspace: ws });
}

onMounted(async () => {
  await workspaceStore.fetchGroups();
  await workspaceStore.fetchWorkspaces();
});
</script>

<style scoped>
.edit-workspace-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.edit-workspace-chevron {
  margin-left: auto;
  color: var(--text-muted);
}
</style>

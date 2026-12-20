<template>
  <div class="modal-scroll-body edit-workspaces">
    <button type="button" class="list-outline-btn" @click="pushView('WorkspaceAdd')">
      <span class="mdi mdi-plus" aria-hidden="true"></span> {{ t("workspaceEdit.add") }}
    </button>
    <div ref="listEl" class="edit-workspace-list">
      <template v-for="(item, flatIdx) in (dragFlatList || rows)" :key="item.type === 'header' ? 'h-' + item.group.id : item.ws.name">
        <div
          v-if="item.type === 'header'"
          class="ws-group-header"
          :class="{
            'drag-source': groupDragFrom === item.groupIdx,
            'drag-over-above': groupDragOver === item.groupIdx && groupDragFrom > item.groupIdx,
            'drag-over-below': groupDragOver === item.groupIdx && groupDragFrom < item.groupIdx,
          }"
        >
          <span v-if="workspaceStore.groups.length > 1" class="drag-handle" aria-hidden="true" @pointerdown.prevent="onGroupDragStart($event, item.groupIdx)">
            <span class="mdi mdi-drag-vertical"></span>
          </span>
          <span class="ws-group-title">{{ item.group.name }}</span>
        </div>
        <div v-else class="edit-workspace-item" :class="{ dragging: dragIdx === flatIdx }" :style="dragIdx === flatIdx ? { transform: `translateY(${dragOffsetY}px)` } : {}">
          <span class="drag-handle" aria-hidden="true" @pointerdown.prevent="onDragStart($event, flatIdx)">
            <span class="mdi mdi-drag-vertical"></span>
          </span>
          <button type="button" class="settings-menu-item edit-workspace-row" @click="editWorkspace(item.ws)">
            <span v-html="renderIconStr(item.ws.icon || 'mdi-console', item.ws.icon_color, 18)"></span>
            <span class="edit-workspace-name">{{ item.ws.name }}</span>
            <WorkspaceManagedKey :token-name="item.ws.orchestrator_token_name" />
          </button>
        </div>
      </template>
    </div>
    <div v-if="rows.length === 0" class="workspace-list-empty">{{ t("workspaceEdit.none") }}</div>
  </div>
</template>

<script setup lang="ts">
import WorkspaceManagedKey from "./WorkspaceManagedKey.vue";
import { useOrchestratorWorkspaces } from "../composables/useOrchestratorWorkspaces.ts";
import { t } from "../utils/i18n.ts";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useModalView } from "../composables/useModalView.ts";
import { useWorkspaceOrdering } from "../composables/useWorkspaceOrdering.ts";
import { buildFlatList, workspacesInGroup } from "../utils/workspace-groups.ts";
import { renderIconStr } from "../utils/render-icon.ts";

// default null はテスト用。実行時は常に provide されるため non-null で扱う。
const modalView = useModalView();
const pushView = modalView.pushView!;
modalView.modalTitle!.value = t("settings.editWorkspaces");

const workspaceStore = useWorkspaceStore();

const rows = computed<({ type: string } & Record<string, any>)[]>(() =>
  buildFlatList(
    workspacesInGroup(workspaceStore.allWorkspaces, null),
    workspaceStore.groups,
    (groupId) => workspacesInGroup(workspaceStore.allWorkspaces, groupId),
  ),
);

const listEl = ref<HTMLElement | null>(null);
const {
  groupDragFrom,
  groupDragOver,
  onGroupDragStart,
  dragIdx,
  dragOffsetY,
  dragFlatList,
  onDragStart,
  cleanupWsDrag,
} = useWorkspaceOrdering({ flatList: rows, listEl });

onBeforeUnmount(cleanupWsDrag);

function editWorkspace(ws: Record<string, any>) {
  pushView("WorkspaceEdit", { workspace: ws });
}

const { load: loadOrchestratorTokens } = useOrchestratorWorkspaces();

onMounted(async () => {
  void loadOrchestratorTokens();
  await workspaceStore.fetchGroups();
  await workspaceStore.fetchWorkspaces();
});
</script>

<style scoped>
.edit-workspace-item {
  position: relative;
  display: flex;
  align-items: center;
  padding-left: 4px;
  border-bottom: 1px solid var(--border);
}

.edit-workspace-item.dragging {
  opacity: 0.72;
  background: var(--bg-tertiary);
  box-shadow: 0 4px 16px var(--shadow);
  z-index: 10;
}

.edit-workspace-row {
  flex: 1;
  min-width: 0;
  border-bottom: none;
}

.edit-workspace-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

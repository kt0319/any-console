<template>
  <BaseDialog :visible="groupDialogOpen" :z-index="DIALOG_Z_INDEX_RAISED" initial-focus="none" @dismiss="groupDialogOpen = false">
    <div class="ws-group-dialog dialog-box" style="--dialog-width: 320px" role="dialog" aria-modal="true" :aria-label="editingGroup ? t('group.renameTitle') : t('group.add')">
      <DialogCloseButton @close="groupDialogOpen = false" />
      <div class="dialog-title dialog-title-closable">{{ editingGroup ? t('group.renameTitle') : t('group.add') }}</div>
      <input
        ref="groupInputEl"
        v-model="groupInputName"
        class="form-input"
        type="text"
        :aria-label="t('group.name')"
        :placeholder="t('group.name')"
        autocomplete="off"
        @keydown.enter="(e) => runUnlessComposing(e, submitGroupDialog)"
        @keydown.esc="(e) => runUnlessComposing(e, () => { groupDialogOpen = false })"
      />
      <div class="ws-group-dialog-buttons">
        <button v-if="editingGroup" class="dialog-btn group-btn-danger" @click="deleteGroup(editingGroup)">{{ t("common.delete") }}</button>
        <span class="ws-group-dialog-spacer"></span>
        <button class="dialog-btn dialog-btn-ok" :disabled="!groupInputName.trim()" @click="submitGroupDialog">
          {{ editingGroup ? t('group.rename') : t('group.create') }}
        </button>
      </div>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { DIALOG_Z_INDEX_RAISED } from "../utils/constants.ts";
import { ref, nextTick } from "vue";
import BaseDialog from "./BaseDialog.vue";
import DialogCloseButton from "./DialogCloseButton.vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useApi } from "../composables/useApi.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { EP_GROUPS } from "../utils/endpoints.ts";
import { runUnlessComposing } from "../utils/keyboard-event.ts";

const workspaceStore = useWorkspaceStore();
const { apiPost, apiPut, apiDelete } = useApi();
const { confirm } = useConfirm();

const groupDialogOpen = ref(false);
const groupInputName = ref("");
const groupInputEl = ref<HTMLInputElement | null>(null);
const editingGroup = ref<Record<string, any> | null>(null);

function startAddGroup() {
  editingGroup.value = null;
  groupInputName.value = "";
  groupDialogOpen.value = true;
  nextTick(() => groupInputEl.value?.focus());
}

function startRenameGroup(group: Record<string, any>) {
  editingGroup.value = group;
  groupInputName.value = group.name;
  groupDialogOpen.value = true;
  nextTick(() => groupInputEl.value?.focus());
}

async function submitGroupDialog() {
  const name = groupInputName.value.trim();
  if (!name) return;
  groupDialogOpen.value = false;
  if (editingGroup.value) {
    const { ok } = await apiPut(`${EP_GROUPS}/${editingGroup.value.id}`, { name }, { errorMessage: t("group.renameFailed") });
    if (ok) await workspaceStore.fetchGroups();
  } else {
    const { ok } = await apiPost(EP_GROUPS, { name }, { errorMessage: t("group.createFailed") });
    if (ok) await workspaceStore.fetchGroups();
  }
}

async function deleteGroup(group: Record<string, any>) {
  groupDialogOpen.value = false;
  if (!await confirm(t("group.deleteConfirm", { name: group.name }))) return;
  const { ok } = await apiDelete(`${EP_GROUPS}/${group.id}`, { errorMessage: t("group.deleteFailed") });
  if (!ok) return;
  await workspaceStore.fetchGroups();
  await workspaceStore.fetchWorkspaces();
}

defineExpose({ openAdd: startAddGroup, openRename: startRenameGroup });
</script>

<style scoped>
.ws-group-dialog-buttons {
  display: flex;
  gap: 8px;
  align-items: center;
}

.ws-group-dialog-spacer {
  flex: 1;
}

.group-btn-danger {
  background: transparent;
  border-color: var(--error);
  color: var(--error);
}
</style>

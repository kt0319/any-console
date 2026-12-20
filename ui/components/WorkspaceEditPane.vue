<template>
  <div class="modal-scroll-body ws-settings-detail">
    <div class="ws-settings-section">
      <div class="ws-settings-section-header">
        <span>{{ t("workspaceEdit.details") }}</span>
      </div>
      <div class="ws-settings-row">
        <span class="ws-settings-label">{{ t("workspaceEdit.icon") }}</span>
        <button type="button" class="icon-select-btn" @click="openIconPicker">
          <span class="icon-select-preview">
            <span v-html="renderIconStr(editIcon || 'mdi-console', editIconColor, 18)"></span>
            <span class="icon-select-label">{{ editIcon || t('workspaceEdit.default') }}</span>
          </span>
        </button>
      </div>
      <div class="ws-settings-row">
        <span class="ws-settings-label">{{ t("workspaceEdit.name") }}</span>
        <input type="text" class="form-input" v-model="editName" autocomplete="off" />
      </div>
      <div class="ws-settings-row">
        <span class="ws-settings-label">{{ t("workspaceEdit.path") }}</span>
        <input type="text" class="form-input" v-model="editPath" autocomplete="off" />
      </div>
      <WorkspaceGroupField v-model="editGroupId" />
      <div class="ws-settings-row ws-settings-row-stack">
        <label class="form-check-label">
          <input type="checkbox" :checked="!editSidebarHidden" :disabled="savingSidebar" @change="onSidebarActiveChange(($event.target as HTMLInputElement).checked)" />
          {{ t("workspaceEdit.sidebarActive") }}
        </label>
        <span class="settings-note">{{ t("workspaceEdit.sidebarActiveNote") }}</span>
      </div>
      <div class="ws-settings-row" style="gap:8px">
        <button type="button" class="primary" :disabled="savingDetails || !isDetailsDirty" @click="saveDetails">
          {{ savingDetails ? t("common.saving") : t("common.save") }}
        </button>
      </div>
    </div>

    <div class="ws-settings-section ws-delete-section">
      <button type="button" class="ws-delete-btn" :disabled="deleting" @click="onDelete">
        <span class="mdi mdi-delete-outline"></span>
        {{ deleting ? t("workspaceEdit.deleting") : t("workspaceEdit.delete") }}
      </button>
    </div>

    <div v-if="saveError" class="workspace-form-error">{{ saveError }}</div>
  </div>
</template>

<script setup lang="ts">
import { extractApiError } from "../utils/api-error.ts";
import { t } from "../utils/i18n.ts";
import { ref, computed, onMounted } from "vue";
import WorkspaceGroupField from "./WorkspaceGroupField.vue";
import { useApi } from "../composables/useApi.ts";
import { useToast } from "../composables/useToast.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { useModalView } from "../composables/useModalView.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { EP_WORKSPACES } from "../utils/endpoints.ts";


const DEFAULT_WS_ICON = "mdi-console";

const { modalTitle, viewState, pushView, popView } = useModalView();
const workspaceStore = useWorkspaceStore();

// useModalView() の各値は provide 側（モーダルシェル）が常に提供する
// （null は部分 provide のユニットテスト向けのデフォルト）ため、non-null で扱う。
const editWs = ref(viewState!.value?.workspace || null);
const editIcon = ref(editWs.value?.icon || "");
const editIconColor = ref(editWs.value?.icon_color || "");
const editName = ref(editWs.value?.name || "");
const editPath = ref(editWs.value?.path || "");
const editGroupId = ref(editWs.value?.group_id ?? null);
const editSidebarHidden = ref(Boolean(editWs.value?.sidebar_hidden));
const savingSidebar = ref(false);
const savingDetails = ref(false);
const deleting = ref(false);
const saveError = ref("");

modalTitle!.value = editWs.value?.name || t("workspaceEdit.title");

const isDetailsDirty = computed(() =>
  editName.value.trim() !== (editWs.value?.name || "")
  || editPath.value.trim() !== (editWs.value?.path || "")
  || editGroupId.value !== (editWs.value?.group_id ?? null),
);

const { apiPut, apiDelete, wsEndpoint } = useApi();
const toast = useToast();
const { confirm } = useConfirm();

async function onDelete() {
  if (!editWs.value) return;
  const name = editWs.value.name;
  if (!await confirm(t("workspaceEdit.deleteConfirm", { name }))) return;
  deleting.value = true;
  try {
    const { ok, data } = await apiDelete(`${EP_WORKSPACES}/${encodeURIComponent(name)}`, { errorMessage: t("common.deleteFailed") });
    if (ok) {
      await workspaceStore.fetchWorkspaces();
      popView!();
      toast.info(t("workspaceEdit.deleted", { name }));
    } else if (data?.detail) {
      saveError.value = data.detail;
    }
  } finally {
    deleting.value = false;
  }
}

async function saveWsConfig(extra: Record<string, any> = {}) {
  if (!editWs.value) return false;
  saveError.value = "";
  try {
    const identifier = editWs.value.id || editWs.value.name;
    const { ok, data } = await apiPut(wsEndpoint(identifier, "config"), {
      icon: editIcon.value.trim() || DEFAULT_WS_ICON,
      icon_color: editIconColor.value.trim(),
      group_id: editGroupId.value || null,
      ...extra,
    });
    if (!ok) {
      saveError.value = extractApiError(data, t("common.saveFailed"));
      return false;
    }
    editWs.value.icon = editIcon.value.trim() || DEFAULT_WS_ICON;
    editWs.value.icon_color = editIconColor.value.trim();
    await workspaceStore.fetchWorkspaces();
    const next = (workspaceStore.allWorkspaces || []).find((w) =>
      (editWs.value.id && w.id === editWs.value.id) || w.name === (extra.name || editWs.value.name),
    );
    if (next) {
      editWs.value = next;
      editName.value = next.name || "";
      editPath.value = next.path || "";
      modalTitle!.value = next.name || modalTitle!.value;
    }
    return true;
  } catch (e) {
    saveError.value = e.message || t("common.errorOccurred");
    return false;
  }
}

// 他の項目と違い、保存ボタンを待たず、切り替えた時点で保存する（アイコンの選択と同じ）。
async function onSidebarActiveChange(active: boolean) {
  if (savingSidebar.value) return;
  savingSidebar.value = true;
  try {
    const ok = await saveWsConfig({ sidebar_hidden: !active });
    if (!ok) editSidebarHidden.value = Boolean(editWs.value?.sidebar_hidden);
    else editSidebarHidden.value = !active;
  } finally {
    savingSidebar.value = false;
  }
}

async function saveDetails() {
  if (!editWs.value || savingDetails.value) return;
  savingDetails.value = true;
  try {
    const ok = await saveWsConfig({
      name: editName.value.trim(),
      path: editPath.value.trim(),
      group_id: editGroupId.value || null,
    });
    if (ok) {
      popView!();
      toast.success(t("workspaceEdit.saved", { name: editName.value }));
    }
  } finally {
    savingDetails.value = false;
  }
}

function openIconPicker() {
  pushView!("IconPicker", {
    currentIcon: editIcon.value,
    currentColor: editIconColor.value,
    onReturn: (result: { icon: string, color: string }, parentEntry?: { state: Record<string, any> }) => {
      if (parentEntry) {
        parentEntry.state.pendingIcon = result.icon;
        parentEntry.state.pendingColor = result.color;
      }
    },
  });
}

onMounted(() => {
  if (viewState!.value && "pendingIcon" in viewState!.value) {
    editIcon.value = viewState!.value.pendingIcon;
    editIconColor.value = viewState!.value.pendingColor ?? "";
    delete viewState!.value.pendingIcon;
    delete viewState!.value.pendingColor;
    saveWsConfig();
  }
});
</script>

<style>
@import "../styles/settings-list.css";
</style>

<style scoped>
.icon-select-preview .mdi {
  font-size: 18px;
  vertical-align: middle;
}

.icon-select-preview :deep(.favicon-icon) {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}
</style>

<template>
  <div class="modal-scroll-body ws-settings-detail">
    <div class="ws-settings-section">
      <div class="ws-settings-section-header">
        <span>{{ t("workspaceEdit.details") }}</span>
      </div>
      <div class="ws-settings-row">
        <span class="ws-settings-label">{{ t("workspaceEdit.icon") }}</span>
        <WorkspaceIconField
          :icon="editIcon"
          :text="editIconText"
          :letters="editIconLetters"
          :color="editIconColor"
          :name="editName.trim()"
          @pick="openIconPicker"
          @change="onIconModeChange"
        />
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
import WorkspaceIconField from "./WorkspaceIconField.vue";
import { TEXT_ICON_PREFIX, type WorkspaceIconKind } from "../utils/letter-icon.ts";
import { useTerminalStore } from "../stores/terminal.ts";
import { EP_WORKSPACES } from "../utils/endpoints.ts";

const { modalTitle, viewState, pushView, popView } = useModalView();
const workspaceStore = useWorkspaceStore();
const terminalStore = useTerminalStore();

// useModalView() の各値は provide 側（モーダルシェル）が常に提供する
// （null は部分 provide のユニットテスト向けのデフォルト）ため、non-null で扱う。
// 画面の切り替えで作り直されると viewState の値は古いことがあるので、store の最新を優先する。
const opened = viewState!.value?.workspace || null;
const editWs = ref(workspaceStore.allWorkspaces?.find((w) => opened?.id && w.id === opened.id) || opened);
const editIcon = ref<string>(editWs.value?.icon_image || "");
const editIconText = ref<string>(editWs.value?.icon_text || "");
const editIconLetters = ref(Boolean(editWs.value?.icon_letters));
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
      icon: editIcon.value,
      icon_text: editIconText.value,
      icon_letters: editIconLetters.value,
      icon_color: editIconColor.value.trim(),
      group_id: editGroupId.value || null,
      ...extra,
    });
    if (!ok) {
      saveError.value = extractApiError(data, t("common.saveFailed"));
      return false;
    }
    await workspaceStore.fetchWorkspaces();
    const next = (workspaceStore.allWorkspaces || []).find((w) =>
      (editWs.value.id && w.id === editWs.value.id) || w.name === (extra.name || editWs.value.name),
    );
    if (next) {
      editWs.value = next;
      editName.value = next.name || "";
      editPath.value = next.path || "";
      modalTitle!.value = next.name || modalTitle!.value;
      refreshTabIcons(next);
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

// 開いているタブは開いた時点のアイコンを持つので、保存に合わせて差し替える。
function refreshTabIcons(saved: Record<string, any>) {
  for (const tab of terminalStore.openTabs) {
    const ws = workspaceStore.allWorkspaces.find((w) => w.name === tab.workspace);
    if (!ws || (ws.name !== saved.name && ws.worktree_base !== saved.name)) continue;
    terminalStore.setTabWorkspace(tab.id, ws.name, { icon: ws.icon, iconColor: ws.icon_color });
  }
}

function onIconModeChange(letters: boolean) {
  editIconLetters.value = letters;
  saveWsConfig();
}

function openIconPicker(kind: WorkspaceIconKind) {
  const letters = editIconText.value ? `${TEXT_ICON_PREFIX}${editIconText.value}` : "";
  pushView!("IconPicker", {
    currentIcon: kind === "letters" ? letters : editIcon.value,
    currentColor: editIconColor.value,
    letterName: kind === "letters" ? editName.value.trim() : null,
    onReturn: (result: { icon: string, color: string }, parentEntry?: { state: Record<string, any> }) => {
      if (parentEntry) parentEntry.state.pendingPick = { kind, ...result };
    },
  });
}

function applyPick({ kind, icon, color }: { kind: WorkspaceIconKind, icon: string, color: string }) {
  if (kind === "letters") {
    editIconText.value = icon.slice(TEXT_ICON_PREFIX.length);
    editIconLetters.value = true;
    editIconColor.value = color;
    return;
  }
  editIcon.value = icon;
  editIconLetters.value = !icon;
  // 色は文字と共通。色を持たない画像・favicon では、今の色を残す。
  if (icon.startsWith("mdi-")) editIconColor.value = color;
}

onMounted(() => {
  if (viewState!.value && "pendingPick" in viewState!.value) {
    applyPick(viewState!.value.pendingPick);
    delete viewState!.value.pendingPick;
    saveWsConfig();
  }
});
</script>

<style>
@import "../styles/settings-list.css";
</style>

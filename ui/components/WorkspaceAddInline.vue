<template>
  <div>
    <div class="ws-add-section-label">
      {{ t("workspaceAdd.title") }}
      <span class="ws-add-hint">{{ t("workspaceAdd.hint") }}</span>
    </div>
    <div class="ws-add-row">
      <input
        type="text"
        class="form-input ws-add-input"
        v-model="addPath"
        autocomplete="off"
        @focus="onInputFocus"
        @blur="onInputBlur"
        @input="loadSuggest"
        @keydown.enter="(e) => runUnlessComposing(e, doAddExisting)"
      />
    </div>
    <div v-if="suggestVisible && suggestEntries.length" class="ws-suggest-list">
      <div class="ws-suggest-base">{{ suggestBase }}</div>
      <div
        v-for="entry in suggestEntries"
        :key="entry.path"
        class="ws-suggest-item"
        :class="{ registered: entry.registered }"
        @mousedown.prevent="onSuggestClick(entry)"
      >
        <span class="ws-suggest-name text-ellipsis-flex">{{ entry.name }}</span>
        <span v-if="entry.registered" class="ws-suggest-badge">{{ t("workspaceAdd.registered") }}</span>
      </div>
    </div>
    <div class="ws-settings-row">
      <span class="ws-settings-label">{{ t("workspaceAdd.icon") }}</span>
      <WorkspaceIconField
        :icon="addIcon"
        :text="addIconText"
        :letters="addIconLetters"
        :color="addIconColor"
        :name="addName"
        @pick="openIconPicker"
        @change="onIconModeChange"
      />
    </div>
    <WorkspaceGroupField v-model="addGroupId" />
    <div v-if="addError" class="form-message error">{{ addError }}</div>
    <div v-if="addSuccess" class="form-message success">{{ addSuccess }}</div>
    <button
      type="button"
      class="primary ws-add-submit-btn"
      :disabled="adding"
      @click="doAddExisting"
    >
      <span class="mdi mdi-plus"></span>
      {{ adding ? t("workspaceAdd.adding") : t("workspaceAdd.submit") }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { extractApiError } from "../utils/api-error.ts";
import { t } from "../utils/i18n.ts";
import { ref, computed, onMounted } from "vue";
import { useApi } from "../composables/useApi.ts";
import { useToast } from "../composables/useToast.ts";
import { useDirectorySuggest } from "../composables/useDirectorySuggest.ts";
import { useModalView } from "../composables/useModalView.ts";
import WorkspaceGroupField from "./WorkspaceGroupField.vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import WorkspaceIconField from "./WorkspaceIconField.vue";
import { TEXT_ICON_PREFIX, type WorkspaceIconKind } from "../utils/letter-icon.ts";
import { EP_WORKSPACES } from "../utils/endpoints.ts";
import { runUnlessComposing } from "../utils/keyboard-event.ts";

const props = defineProps({
  initialPath: { type: String, default: "" },
});

const emit = defineEmits(["added"]);

const { apiPost } = useApi();
const toast = useToast();
const { viewState, pushView } = useModalView();
const workspaceStore = useWorkspaceStore();

const addPath = ref(props.initialPath || "");
const addIcon = ref("");
const addIconColor = ref("");
const addIconText = ref("");
const addIconLetters = ref(false);
const addGroupId = ref<string | null>(null);
const addName = computed(() => addPath.value.trim().replace(/\/+$/, "").split("/").pop() || "");
const adding = ref(false);
const addError = ref("");
const addSuccess = ref("");

const {
  suggestBase,
  suggestEntries,
  suggestVisible,
  loadSuggest,
  onInputFocus,
  onInputBlur,
  onSuggestClick,
} = useDirectorySuggest(addPath);

function onIconModeChange(letters: boolean) {
  addIconLetters.value = letters;
}

function openIconPicker(kind: WorkspaceIconKind) {
  const letters = addIconText.value ? `${TEXT_ICON_PREFIX}${addIconText.value}` : "";
  // ピッカーから戻るとこの画面は作り直されるので、入力中の内容を預ける。
  const draft = {
    path: addPath.value, icon: addIcon.value, text: addIconText.value,
    letters: addIconLetters.value, color: addIconColor.value, groupId: addGroupId.value,
  };
  pushView!("IconPicker", {
    currentIcon: kind === "letters" ? letters : addIcon.value,
    currentColor: addIconColor.value,
    letterName: kind === "letters" ? addName.value : null,
    onReturn: (result: { icon: string, color: string }, parentEntry?: { state: Record<string, any> }) => {
      if (parentEntry) parentEntry.state.addDraft = applyPick(draft, kind, result);
    },
  });
}

function applyPick(draft: Record<string, any>, kind: WorkspaceIconKind, { icon, color }: { icon: string, color: string }) {
  if (kind === "letters") return { ...draft, text: icon.slice(TEXT_ICON_PREFIX.length), letters: true, color };
  return { ...draft, icon, letters: !icon, color: icon.startsWith("mdi-") ? color : draft.color };
}

async function doAddExisting() {
  if (!addPath.value.trim()) { addError.value = t("workspaceAdd.pathRequired"); return; }
  adding.value = true;
  addError.value = "";
  addSuccess.value = "";
  try {
    const { ok, data } = await apiPost(EP_WORKSPACES, {
      path: addPath.value.trim(),
      icon: addIcon.value || null,
      icon_text: addIconText.value || null,
      icon_letters: addIconLetters.value,
      icon_color: addIconColor.value || null,
      group_id: addGroupId.value || null,
      create_directory: true,
    });
    if (!ok) {
      addError.value = extractApiError(data, t("workspaceAdd.addFailed"));
    } else {
      addSuccess.value = t("workspaceAdd.added", { name: data?.name || t("workspaceAdd.addedFallbackName") });
      // 画面はすぐ前のビューへ戻るため、作ったことはトーストで知らせる。
      if (data?.directory_created) toast.info(t("workspaceAdd.createdDirectory", { path: addPath.value.trim() }));
      addPath.value = "";
      addIcon.value = "";
      addIconColor.value = "";
      addGroupId.value = null;
      emit("added", data?.name || null);
      loadSuggest();
    }
  } catch (e) {
    addError.value = e.message || t("common.errorOccurred");
  } finally {
    adding.value = false;
  }
}

onMounted(() => {
  const draft = viewState!.value?.addDraft;
  if (draft) {
    addPath.value = draft.path;
    addIcon.value = draft.icon;
    addIconText.value = draft.text;
    addIconLetters.value = draft.letters;
    addIconColor.value = draft.color;
    addGroupId.value = draft.groupId;
    delete viewState!.value!.addDraft;
  }
  loadSuggest();
});
</script>

<style>
@import "../styles/form-message.css";
</style>

<style scoped>
.ws-add-section-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary);
  margin: 4px 0 8px;
}

.ws-add-hint {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-muted);
  margin-left: 4px;
}

.ws-add-row {
  display: flex;
  gap: 6px;
  align-items: center;
  padding: 0 4px 10px;
  border-bottom: 1px solid var(--border);
  margin-bottom: 6px;
}

.ws-add-input {
  flex: 1;
  min-width: 0;
  box-sizing: border-box;
}

.ws-add-submit-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 12px;
}

.ws-suggest-list {
  margin: 4px 0 12px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  max-height: 140px;
  overflow-y: auto;
}

.ws-suggest-base {
  padding: 6px 10px;
  font-size: 11px;
  color: var(--text-muted);
  font-family: monospace;
  border-bottom: 1px solid var(--border);
  background: var(--bg-tertiary);
  word-break: break-all;
}

.ws-suggest-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  font-size: 13px;
  border-bottom: 1px solid var(--border);
  cursor: pointer;
}

.ws-suggest-item:last-child { border-bottom: none; }

.ws-suggest-item.registered {
  opacity: 0.4;
  cursor: default;
}


.ws-suggest-badge {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--text-muted);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 1px 6px;
}
</style>

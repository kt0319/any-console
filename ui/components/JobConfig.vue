<template>
  <div class="modal-scroll-body">
    <div class="ws-settings-section">
      <div v-if="isNew" class="ws-settings-row">
        <span class="ws-settings-label">{{ t("jobConfig.scope") }}</span>
        <select v-model="scopeSelection" class="form-input">
          <option value="">{{ t("jobConfig.commonJob") }}</option>
          <option v-for="w in workspaceOptions" :key="w.name" :value="w.name">{{ w.name }}</option>
        </select>
      </div>
      <div class="ws-settings-row">
        <span class="ws-settings-label">{{ t("jobConfig.label") }}</span>
        <input type="text" class="form-input" v-model="form.label" :placeholder="t('jobConfig.displayName')" autocomplete="off" />
      </div>
      <div class="ws-settings-row">
        <span class="ws-settings-label">{{ t("jobConfig.icon") }}</span>
        <IconKindField
          job
          :icon="form.icon"
          :text="form.icon_text"
          :letters="form.icon_letters"
          :color="form.icon_color"
          :name="form.label.trim()"
          @pick="openIconPicker"
          @change="form.icon_letters = $event"
        />
      </div>
      <div class="ws-settings-row ws-settings-row-stack">
        <span class="ws-settings-label">{{ t("jobConfig.command") }}</span>
        <textarea class="form-input job-command-input" v-model="form.command" :placeholder="t('jobConfig.commandPlaceholder')" autocomplete="off" rows="3" spellcheck="false"></textarea>
        <div class="job-command-hint" v-html="tHtml('jobConfig.commandHint')"></div>
      </div>
      <div class="job-section-divider"></div>
      <div class="ws-settings-row" style="gap:8px">
        <label class="form-check-label"><input type="checkbox" class="form-checkbox" v-model="form.confirm" /> {{ t("jobConfig.confirmDialog") }}</label>
        <label class="form-check-label"><input type="checkbox" class="form-checkbox" v-model="form.detached" /> {{ t("jobConfig.runDetached") }}</label>
      </div>
      <div v-if="isCommon" class="ws-settings-row ws-settings-row-stack">
        <label class="form-check-label"><input type="checkbox" class="form-checkbox" v-model="form.default" /> {{ t("jobConfig.defaultJob") }}</label>
        <div class="job-command-hint">{{ t("jobConfig.defaultJobHint") }}</div>
      </div>
      <div class="ws-settings-row ws-settings-row-stack">
        <span class="ws-settings-label">{{ t("jobConfig.notifyPhrase") }} <span class="job-label-note">{{ t("jobConfig.notifyPhraseNote") }}</span></span>
        <input type="text" class="form-input" v-model="form.notify_phrase"
          :placeholder="t('jobConfig.notifyPlaceholder')" spellcheck="false" autocomplete="off" />
        <div class="notify-phrase-hint">
          {{ t("jobConfig.notifyHint", { examples: NOTIFY_EXAMPLES.join(", ") }) }}
        </div>
      </div>
      <div class="ws-settings-row" style="gap:8px">
        <button type="button" class="primary" :disabled="saving" @click="saveJob">
          {{ saving ? t("common.saving") : t("common.save") }}
        </button>
      </div>
      <div v-if="formError" class="job-config-error">{{ formError }}</div>
      <div v-if="!isNew" class="ws-settings-row ws-delete-row">
        <button type="button" class="ws-delete-btn" @click="deleteJob">
          <span class="mdi mdi-delete-outline"></span>
          {{ t("jobConfig.delete") }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { extractApiError } from "../utils/api-error.ts";
import { t, tHtml } from "../utils/i18n.ts";
import { ref, computed, onMounted } from "vue";
import { useApi } from "../composables/useApi.ts";
import { useModalView } from "../composables/useModalView.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { useToast } from "../composables/useToast.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { confirmIrreversible } from "../utils/confirm-irreversible.ts";
import IconKindField from "./IconKindField.vue";
import { TEXT_ICON_PREFIX, type WorkspaceIconKind } from "../utils/letter-icon.ts";
import { EP_COMMON_JOBS, workspaceApiPath } from "../utils/endpoints.ts";

// useModalView の各値は inject（default null はテスト用）。実行時は常に
// provide されるため non-null で扱う。
const modalView = useModalView();
const modalTitle = modalView.modalTitle!;
const viewState = modalView.viewState!;
const pushView = modalView.pushView!;
const popView = modalView.popView!;
const { apiPost, apiPut, apiDelete } = useApi();
const { confirm } = useConfirm();
const toast = useToast();
const workspaceStore = useWorkspaceStore();

const jobEntry = viewState.value.jobEntry;
// 既存ジョブのスコープは作成後に変更しない（別コレクションへの移動になるため）。
const isCommon = ref(!!viewState.value.isCommon);
const workspaceName = ref(viewState.value.workspaceName || "");
const workspaceOptions = computed(() => workspaceStore.allWorkspaces.filter((w) => w.exists !== false));
// Scope と Workspace 選択を1つの select に統合する。空文字列は「Common job」（Common の選び忘れで Workspace に紐づくミスを防ぐ）。
const scopeSelection = computed({
  get: () => (isCommon.value ? "" : workspaceName.value),
  set: (value) => {
    isCommon.value = value === "";
    if (value !== "") workspaceName.value = value;
  },
});
const initialForm = viewState.value.initialForm;

const NOTIFY_EXAMPLES = ["Do you want to proceed?", "esc to interrupt", "Press Enter", "1. Yes"];

const isNew = !jobEntry;

const form = ref(
  initialForm
    ? { ...initialForm }
    : jobEntry
      ? {
          label: jobEntry.job.label || "",
          command: jobEntry.job.command || "",
          icon: jobEntry.job.icon_image || "",
          icon_text: jobEntry.job.icon_text || "",
          icon_letters: !!jobEntry.job.icon_letters,
          icon_color: jobEntry.job.icon_color || "",
          confirm: jobEntry.job.confirm !== false,
          detached: !!jobEntry.job.detached,
          default: !!jobEntry.job.default,
          notify_phrase: jobEntry.job.notify_phrase || "",
        }
      : {
          label: "",
          command: "",
          icon: "",
          icon_text: "",
          icon_letters: true,
          icon_color: "",
          confirm: false,
          detached: false,
          default: false,
          notify_phrase: "",
        }
);

const saving = ref(false);
const formError = ref("");

function openIconPicker(kind: WorkspaceIconKind) {
  const current = form.value;
  const letters = current.icon_text ? `${TEXT_ICON_PREFIX}${current.icon_text}` : "";
  pushView("IconPicker", {
    currentIcon: kind === "letters" ? letters : current.icon,
    currentColor: current.icon_color,
    letterName: kind === "letters" ? current.label.trim() : null,
    job: true,
    onReturn: (result: { icon: string, color: string }, parentEntry?: { state: Record<string, any> }) => {
      if (parentEntry) parentEntry.state.initialForm = applyPick(current, kind, result);
    },
  });
}

function applyPick(current: Record<string, any>, kind: WorkspaceIconKind, { icon, color }: { icon: string, color: string }) {
  if (kind === "letters") {
    return { ...current, icon_text: icon.slice(TEXT_ICON_PREFIX.length), icon_letters: true, icon_color: color };
  }
  // 色は文字と共通。色を持たない画像・favicon では、今の色を残す。
  return { ...current, icon, icon_letters: !icon, icon_color: icon.startsWith("mdi-") ? color : current.icon_color };
}

onMounted(() => {
  modalTitle.value = isNew ? t("jobConfig.addTitle") : t("jobConfig.editTitle");
});

async function saveJob() {
  const f = form.value;
  if (!f.command.trim()) { formError.value = t("jobConfig.commandRequired"); return; }
  saving.value = true;
  formError.value = "";
  try {
    const baseUrl = isCommon.value ? EP_COMMON_JOBS : workspaceApiPath(workspaceName.value, "/jobs");
    const url = isNew ? baseUrl : `${baseUrl}/${encodeURIComponent(jobEntry.name)}`;
    const body = {
      label: f.label.trim(),
      command: f.command.trim(),
      icon: f.icon.trim(),
      icon_text: f.icon_text,
      icon_letters: f.icon_letters,
      icon_color: f.icon_color.trim(),
      confirm: f.confirm,
      detached: f.detached,
      default: isCommon.value && f.default,
      notify_phrase: f.notify_phrase.trim(),
    };
    const { ok, data } = isNew ? await apiPost(url, body) : await apiPut(url, body);
    if (!ok) {
      formError.value = extractApiError(data, t("common.saveFailed"));
    } else {
      popView(true);
      toast.success(t("jobConfig.saved", { label: f.label.trim() || jobEntry?.name || f.command.trim() }));
    }
  } catch (e) {
    formError.value = e.message || t("common.errorOccurred");
  } finally {
    saving.value = false;
  }
}

async function deleteJob() {
  if (isNew || !jobEntry) return;
  const label = jobEntry.job.label || jobEntry.name;
  if (!await confirmIrreversible(confirm, t("jobConfig.deleteConfirm", { label }))) return;
  const baseUrl = isCommon.value ? EP_COMMON_JOBS : workspaceApiPath(workspaceName.value, "/jobs");
  const url = `${baseUrl}/${encodeURIComponent(jobEntry.name)}`;
  const { ok, data } = await apiDelete(url, { errorMessage: t("common.deleteFailed") });
  if (ok) {
    popView(true);
    toast.info(t("jobConfig.deleted", { label }));
  } else if (data?.detail) {
    formError.value = data.detail;
  }
}
</script>

<style scoped>
.ws-delete-row {
  margin-top: 20px;
  padding-top: 16px;
  border-top: 1px solid var(--border);
}

.job-command-input {
  width: 100%;
  font-family: ui-monospace, "Menlo", "Consolas", monospace;
  resize: vertical;
  min-height: 64px;
  white-space: pre;
  overflow-wrap: normal;
  overflow-x: auto;
}

.job-command-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
  line-height: 1.4;
}

.job-command-hint code {
  font-family: ui-monospace, "Menlo", "Consolas", monospace;
  font-size: 11px;
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--bg-tertiary);
}


.job-label-note {
  font-size: 11px;
  color: var(--text-muted);
  font-weight: 400;
}

.job-section-divider {
  border-top: 1px solid var(--border);
  margin: 4px 0;
}

.notify-phrase-hint {
  font-size: 12px;
  color: var(--text-muted);
  margin-top: 2px;
  line-height: 1.6;
}
</style>

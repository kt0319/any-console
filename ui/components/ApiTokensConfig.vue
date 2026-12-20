<template>
  <div class="modal-scroll-body">
    <div class="settings-category-head">
      <span class="settings-category-title">{{ t("tokens.new") }}</span>
    </div>
    <div class="api-token-purposes" role="radiogroup" :aria-label="t('tokens.purposes')">
      <label
        v-for="scope in TOKEN_SCOPES"
        :key="scope"
        class="api-token-purpose"
        :class="{ active: openScope === scope }"
        :data-scope="scope"
      >
        <input v-model="openScope" type="radio" :value="scope" />
        <span class="api-token-purpose-text">
          <span class="api-token-purpose-label">{{ t(TOKEN_PURPOSES[scope].labelKey) }}</span>
          <span class="api-token-purpose-description">{{ t(TOKEN_PURPOSES[scope].descriptionKey) }}</span>
        </span>
      </label>
    </div>
    <div class="api-token-form">
      <label class="api-token-limit-row">
        <span class="ws-settings-label">{{ t("tokens.name") }}</span>
        <input
          v-model="newTokenName"
          type="text"
          class="form-input api-token-name"
          :placeholder="t('tokens.example', { name: TOKEN_PURPOSES[openScope].exampleName })"
          maxlength="80"
          @keydown.enter="(e) => runUnlessComposing(e, createApiToken)"
        />
      </label>
      <div v-if="openScope === 'manager'" class="settings-note" v-html="tHtml('tokens.directoryNote', { path: `${MANAGER_DIRECTORY_BASE}/${newTokenName.trim() || '<name>'}` })"></div>
      <div v-if="expiresEnabled || maxPerDayEnabled || workspacesEnabled" class="api-token-limits">
        <label v-if="expiresEnabled" class="api-token-limit-row">
          <span class="ws-settings-label">{{ t("tokens.expiresAt") }}</span>
          <input v-model="newTokenExpiresAt" type="datetime-local" class="form-input" />
        </label>
        <label v-if="maxPerDayEnabled" class="api-token-limit-row">
          <span class="ws-settings-label">{{ t("tokens.maxPerDayLabel") }}</span>
          <input v-model.number="newTokenMaxPerDay" type="number" min="0" step="1" class="form-input api-token-number" />
        </label>
        <div v-if="workspacesEnabled" class="api-token-limit-row">
          <span class="ws-settings-label">{{ t("tokens.workspaces") }}</span>
          <button type="button" class="form-input api-token-workspaces-btn" @click="workspaceDialogOpen = true">
            <span class="api-token-workspaces-summary">{{ workspacesSummary }}</span>
            <span class="mdi mdi-chevron-right" aria-hidden="true"></span>
          </button>
        </div>
      </div>
      <button type="button" class="primary api-token-create" :disabled="creatingToken || !newTokenName.trim() || !limitsValid || !nameUsable || !workspacesChosen" @click="createApiToken">
        {{ t(creatingToken ? TOKEN_PURPOSES[openScope].busyKey : TOKEN_PURPOSES[openScope].submitKey) }}
      </button>
    </div>

    <TokenWorkspacesDialog v-model="newTokenWorkspaces" v-model:open="workspaceDialogOpen" :names="workspaceNames" />
    <TokenWorkspacesDialog v-model="editingWorkspaces" v-model:open="editDialogOpen" :names="workspaceNames" />

    <div v-if="createdToken" class="api-token-created">
      <div v-if="createdToken.workspace" class="settings-note">{{ t("tokens.workspaceRegistered", { name: createdToken.workspace }) }}</div>
      <div v-if="createdToken.envFile" class="settings-note" v-html="tHtml('tokens.envSaved', { file: createdToken.envFile })"></div>
      <template v-if="createdToken.token">
      <div class="settings-note">{{ t("tokens.copyNow") }}</div>
      <div class="security-token-row">
        <input :value="createdToken.token" type="text" readonly class="security-token-input" :aria-label="t('tokens.newApiToken')" />
        <button
          type="button"
          class="icon-btn-square"
          :aria-label="t('tokens.copyToken')"
          :data-tooltip="t('tokens.copyToken')"
          @click="copyCreatedToken"
        >
          <span :class="['mdi', tokenCopied ? 'mdi-check' : 'mdi-content-copy']"></span>
        </button>
      </div>
      </template>
    </div>

    <div class="settings-category-head">
      <span class="settings-category-title">{{ t("tokens.current") }}</span>
    </div>
    <div v-if="apiTokensLoading" class="text-muted-center loading-dots">{{ t("common.loadingDots") }}</div>
    <template v-else>
      <div v-if="!apiTokens.length" class="settings-note">{{ t("tokens.none") }}</div>
      <SettingsEntryRow
        v-for="token in apiTokens"
        :key="token.id"
        :sub="tokenSub(token)"
      >
        <template #name>
          {{ token.name }}
          <span class="device-tag">{{ tokenPurposeLabel(token.scope) }}</span>
        </template>
        <template #action>
          <button
            v-if="hasWorkspaceScope(token.scope)"
            type="button"
            class="icon-btn-square"
            :aria-label="t('tokens.editWorkspaces')"
            :data-tooltip="t('tokens.editWorkspaces')"
            @click="startEditWorkspaces(token)"
          >
            <span class="mdi mdi-cog-outline"></span>
          </button>
          <button
            type="button"
            class="icon-btn-square danger"
            :aria-label="t('tokens.revoke')"
            :data-tooltip="t('tokens.revoke')"
            @click="revokeApiToken(token)"
          >
            <span class="mdi mdi-trash-can-outline"></span>
          </button>
        </template>
      </SettingsEntryRow>
    </template>
  </div>
</template>

<script setup lang="ts">
import { t, tHtml, tp, type MessageKey } from "../utils/i18n.ts";
import { ref, computed, onMounted, watch } from "vue";
import SettingsEntryRow from "./SettingsEntryRow.vue";
import { useApi } from "../composables/useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { EP_API_TOKENS, apiTokenPath, workspaceApiPath } from "../utils/endpoints.ts";
import { MANAGER_DIRECTORY_BASE } from "../utils/constants.ts";
import { formatClockDateTime, formatRelativeTime } from "../utils/format.ts";
import { useCopyFeedback } from "../composables/useCopyFeedback.ts";
import { runUnlessComposing } from "../utils/keyboard-event.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import TokenWorkspacesDialog from "./TokenWorkspacesDialog.vue";
import { useModalView } from "../composables/useModalView.ts";
import { useToast } from "../composables/useToast.ts";
import { useManagerWorkspaces } from "../composables/useManagerWorkspaces.ts";

// Tokens 画面（作成・一覧・失効）。設定モーダル配下でのみ使われるため provide 値は常に入っている（useModalView.ts 参照）。

const modalView = useModalView();
const pushView = modalView.pushView;
modalView.modalTitle!.value = t("settings.tokens");

const { apiGet, apiPost, apiPatch, apiDelete } = useApi();
const toast = useToast();
const { setTokens: setManagerTokens, setupResult } = useManagerWorkspaces();
const { confirm } = useConfirm();

// /api-tokens の1件分。max_per_day / allowed_workspaces / expires_at は direct スコープのみ。
type ApiToken = {
  id: string,
  name: string,
  scope: string,
  last_used?: number | null,
  max_per_day?: number,
  allowed_workspaces?: string[],
  expires_at?: number | null,
};

const workspaceStore = useWorkspaceStore();
const workspaceNames = computed<string[]>(() => workspaceStore.allWorkspaces.map((w) => w.name));
const DEFAULT_MAX_PER_DAY = 10;
type TokenScope = "dispatch" | "direct" | "manager";
const TOKEN_SCOPES: TokenScope[] = ["dispatch", "direct", "manager"];
// 画面には用途の言葉だけを出し、API の scope 名（dispatch / direct / manager）は内部に留める。
type TokenPurpose = { labelKey: MessageKey, descriptionKey: MessageKey, exampleName: string, submitKey: MessageKey, busyKey: MessageKey };
const TOKEN_PURPOSES: Record<TokenScope, TokenPurpose> = {
  dispatch: {
    labelKey: "tokens.purposeDispatch.label",
    descriptionKey: "tokens.purposeDispatch.description",
    exampleName: "github-actions",
    submitKey: "tokens.create",
    busyKey: "tokens.creating",
  },
  direct: {
    labelKey: "tokens.purposeDirect.label",
    descriptionKey: "tokens.purposeDirect.description",
    exampleName: "nightly-cron",
    submitKey: "tokens.create",
    busyKey: "tokens.creating",
  },
  manager: {
    labelKey: "tokens.purposeManager.label",
    descriptionKey: "tokens.purposeManager.description",
    exampleName: "workspace-manager",
    submitKey: "tokens.setUp",
    busyKey: "tokens.settingUp",
  },
};

function tokenPurposeLabel(scope: string): string {
  const purpose = TOKEN_PURPOSES[scope as TokenScope];
  return purpose ? t(purpose.labelKey) : scope;
}

const openScope = ref<TokenScope>("dispatch");
// どの入力が効く用途かは、ここで一括して決める（効かない入力は非活性にして、送信にも含めない）。
const expiresEnabled = computed(() => openScope.value !== "manager");
const maxPerDayEnabled = computed(() => openScope.value === "direct");
// トークン名がそのままディレクトリ名になるため、パスの区切りや相対指定になる名前は使えない。
const nameUsable = computed(() => {
  if (openScope.value !== "manager") return true;
  const name = newTokenName.value.trim();
  return !/[\\/]/.test(name) && name !== "." && name !== ".." && !name.startsWith("~");
});
const workspacesEnabled = computed(() => openScope.value === "direct" || openScope.value === "manager");
const newTokenMaxPerDay = ref<number>(DEFAULT_MAX_PER_DAY);
const newTokenExpiresAt = ref("");
const newTokenWorkspaces = ref<string[]>([]);
const workspaceDialogOpen = ref(false);
const SUMMARY_NAMES_MAX = 2;
const workspacesChosen = computed(() => openScope.value !== "manager" || newTokenWorkspaces.value.length > 0);
const workspacesSummary = computed(() => {
  const names = newTokenWorkspaces.value;
  if (!names.length) return t(openScope.value === "manager" ? "tokens.selectWorkspaces" : "tokens.allWorkspaces");
  return names.length <= SUMMARY_NAMES_MAX ? names.join(", ") : tp("tokens.workspacesCount", names.length);
});

const expiresAtEpoch = computed(() => {
  if (!newTokenExpiresAt.value) return null;
  const ms = new Date(newTokenExpiresAt.value).getTime();
  return Number.isNaN(ms) ? NaN : Math.floor(ms / 1000);
});
const limitsValid = computed(() => {
  const expires = expiresAtEpoch.value;
  const expiresOk = !expiresEnabled.value || expires === null || (!Number.isNaN(expires) && expires * 1000 > Date.now());
  const maxOk = !maxPerDayEnabled.value
    || (Number.isInteger(newTokenMaxPerDay.value) && newTokenMaxPerDay.value >= 0);
  return maxOk && expiresOk;
});

function tokenSub(token: ApiToken): string {
  const lastUsed = t("tokens.lastUsed", { when: token.last_used ? formatRelativeTime(token.last_used) : t("tokens.never") });
  const expires = token.expires_at
    ? t(token.expires_at * 1000 <= Date.now() ? "tokens.expired" : "tokens.expires", { when: formatClockDateTime(token.expires_at) })
    : t("tokens.noExpiry");
  if (token.scope !== "direct" && token.scope !== "manager") return token.expires_at ? `${expires} · ${lastUsed}` : lastUsed;
  const workspaces = token.allowed_workspaces?.length ? token.allowed_workspaces.join(", ") : t("tokens.allWorkspacesLowercase");
  if (token.scope === "manager") return `${t("tokens.workspacesList", { list: workspaces })} · ${lastUsed}`;
  const maxPerDay = token.max_per_day ?? DEFAULT_MAX_PER_DAY;
  const limit = maxPerDay === 0 ? t("tokens.unlimitedRuns") : t("tokens.maxPerDay", { count: maxPerDay });
  return `${limit} · ${t("tokens.workspacesList", { list: workspaces })} · ${expires} · ${lastUsed}`;
}

const apiTokens = ref<ApiToken[]>([]);
const apiTokensLoading = ref(true);
const newTokenName = ref("");
const creatingToken = ref(false);
const createdToken = ref<{ id: string, name: string, token: string | null, workspace: string | null, envFile: string | null } | null>(null);
const { copied: tokenCopied, copy: copyCreatedTokenText } = useCopyFeedback();

async function loadApiTokens() {
  apiTokensLoading.value = true;
  const res = await getWithRetry(apiGet, EP_API_TOKENS);
  apiTokens.value = res.ok && Array.isArray(res.data) ? res.data : [];
  if (res.ok) setManagerTokens(apiTokens.value);
  apiTokensLoading.value = false;
}

async function createApiToken() {
  const name = newTokenName.value.trim();
  const scope = openScope.value;
  if (!name || creatingToken.value || !limitsValid.value || !nameUsable.value || !workspacesChosen.value) return;
  const body: Record<string, unknown> = { name, scope };
  if (expiresEnabled.value && expiresAtEpoch.value !== null) body.expires_at = expiresAtEpoch.value;
  if (maxPerDayEnabled.value) body.max_per_day = newTokenMaxPerDay.value;
  if (workspacesEnabled.value && newTokenWorkspaces.value.length) body.allowed_workspaces = newTokenWorkspaces.value;
  if (scope === "manager") {
    startManagerSetup(name, body);
    return;
  }
  creatingToken.value = true;
  const { ok, data } = await apiPost(EP_API_TOKENS, body, { errorMessage: t("tokens.createFailed") });
  creatingToken.value = false;
  if (!ok) return;
  createdToken.value = { id: data.id, name: data.name, token: data.token, workspace: null, envFile: null };
  tokenCopied.value = false;
  resetForm();
  await loadApiTokens();
}

// 管理ワークスペースは、作業ディレクトリ（トークン名）を Add Workspace で登録してからトークンを発行する。
// 登録せずに戻った場合は、何も発行しない。発行に失敗したら、登録した分は取り消す。
function startManagerSetup(name: string, body: Record<string, unknown>) {
  pushView!("WorkspaceAdd", {
    initialPath: `${MANAGER_DIRECTORY_BASE}/${name}`,
    onReturn: async (added: unknown) => {
      if (typeof added !== "string") {
        toast.error(t("tokens.unknownWorkspace"));
        return;
      }
      // トークンは画面に出さず、登録したワークスペースの .env へサーバが書き込む。
      const { ok, data } = await apiPost(EP_API_TOKENS, { ...body, env_workspace: added }, { errorMessage: t("tokens.createFailed") });
      if (!ok) {
        await apiDelete(workspaceApiPath(added), { errorMessage: t("tokens.undoRegistrationFailed") });
        await workspaceStore.fetchWorkspaces();
        return;
      }
      setupResult.value = { id: data.id, name: data.name, token: null, workspace: added, envFile: data.env_file ?? null };
    },
  });
}

// Add Workspace から戻ったあとに、発行結果を表示する（戻ると画面が作り直されるため、画面の外の状態で受け取る）。
watch(setupResult, async (result) => {
  if (!result) return;
  setupResult.value = null;
  createdToken.value = result;
  tokenCopied.value = false;
  await loadApiTokens();
}, { immediate: true });

// 発行済みトークンのワークスペースの差し替え。ダイアログを閉じた時点で、変更があれば保存する。
const editingToken = ref<ApiToken | null>(null);
const editingWorkspaces = ref<string[]>([]);
const editDialogOpen = ref(false);

function hasWorkspaceScope(scope: string): boolean {
  return scope === "direct" || scope === "manager";
}

function startEditWorkspaces(token: ApiToken) {
  editingToken.value = token;
  editingWorkspaces.value = [...(token.allowed_workspaces ?? [])];
  editDialogOpen.value = true;
}

async function saveEditedWorkspaces() {
  const token = editingToken.value;
  editingToken.value = null;
  if (!token) return;
  const before = [...(token.allowed_workspaces ?? [])].sort().join("\n");
  const after = [...editingWorkspaces.value].sort().join("\n");
  if (before === after) return;
  const allowed = editingWorkspaces.value.length ? editingWorkspaces.value : null;
  const { ok } = await apiPatch(apiTokenPath(token.id), { allowed_workspaces: allowed }, { errorMessage: t("tokens.updateWorkspacesFailed") });
  if (ok) await loadApiTokens();
}

watch(editDialogOpen, (open) => {
  if (!open) saveEditedWorkspaces();
});

function resetForm() {
  newTokenName.value = "";
  resetScopeInputs();
}

function resetScopeInputs() {
  newTokenMaxPerDay.value = DEFAULT_MAX_PER_DAY;
  newTokenExpiresAt.value = "";
  newTokenWorkspaces.value = [];
}

// 用途を切り替えたら、前の用途の入力を持ち越さない。
watch(openScope, resetScopeInputs);

async function copyCreatedToken() {
  if (!createdToken.value?.token) return;
  await copyCreatedTokenText(createdToken.value.token);
}

async function revokeApiToken(token: ApiToken) {
  if (!await confirm(t("tokens.revokeConfirm", { name: token.name }))) return;
  const { ok } = await apiDelete(apiTokenPath(token.id), { errorMessage: t("common.revokeFailed") });
  if (!ok) return;
  if (createdToken.value?.id === token.id) createdToken.value = null;
  await loadApiTokens();
}

onMounted(() => {
  loadApiTokens();
  if (!workspaceStore.allWorkspaces.length) workspaceStore.fetchWorkspaces();
});
</script>

<style scoped>
.settings-category-head {
  margin: 24px 0 10px;
}

.device-tag {
  flex-shrink: 0;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--bg-primary);
}

.api-token-purposes {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 8px;
}

.api-token-purpose {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px;
  cursor: pointer;
}

.api-token-purpose input[type="radio"] {
  margin-top: 3px;
}

.api-token-purpose.active {
  background: var(--bg-secondary);
}

.api-token-purpose-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.api-token-purpose-label {
  font-weight: 600;
}

.api-token-purpose-description {
  font-size: 12px;
  color: var(--text-muted);
}

.api-token-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 8px;
}

.api-token-create {
  align-self: flex-end;
}

.api-token-form .settings-note code,
.api-token-created .settings-note code {
  overflow-wrap: anywhere;
}

.api-token-limits {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.api-token-limit-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.api-token-limit-row .form-input {
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
}

.api-token-name {
  flex: 1 1 12em;
}

.api-token-workspaces-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 10em;
  text-align: left;
  cursor: pointer;
}

.api-token-workspaces-summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.api-token-number {
  width: 6em;
}

.security-token-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
  margin-bottom: 4px;
}

.security-token-input {
  flex: 1;
  box-sizing: border-box;
  padding: 8px;
  font-size: 14px;
  font-family: monospace;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-primary);
  color: var(--text-primary);
}

.api-token-created {
  margin: 8px 0 4px;
  padding: 8px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
}
</style>

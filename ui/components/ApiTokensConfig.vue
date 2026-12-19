<template>
  <div class="modal-scroll-body">
    <div class="settings-category-head">
      <span class="settings-category-title">New token</span>
    </div>
    <div class="api-token-purposes" role="radiogroup" aria-label="What should this token do?">
      <label
        v-for="scope in TOKEN_SCOPES"
        :key="scope"
        class="api-token-purpose"
        :class="{ active: openScope === scope }"
        :data-scope="scope"
      >
        <input v-model="openScope" type="radio" :value="scope" />
        <span class="api-token-purpose-text">
          <span class="api-token-purpose-label">{{ TOKEN_PURPOSES[scope].label }}</span>
          <span class="api-token-purpose-description">{{ TOKEN_PURPOSES[scope].description }}</span>
        </span>
      </label>
    </div>
    <div class="api-token-form">
      <label class="api-token-limit-row">
        <span class="ws-settings-label">Token name</span>
        <input
          v-model="newTokenName"
          type="text"
          class="form-input api-token-name"
          :placeholder="`e.g. ${TOKEN_PURPOSES[openScope].exampleName}`"
          maxlength="80"
          @keydown.enter="(e) => runUnlessComposing(e, createApiToken)"
        />
      </label>
      <div v-if="openScope === 'orchestrator'" class="settings-note">
        The name is also the directory name: <code>{{ ORCHESTRATOR_DIRECTORY_BASE }}/{{ newTokenName.trim() || "&lt;name&gt;" }}</code>. Set up opens Add Workspace to confirm it, then saves the token to its <code>.env</code> (it is not shown).
      </div>
      <div v-if="expiresEnabled || maxPerDayEnabled || workspacesEnabled" class="api-token-limits">
        <label v-if="expiresEnabled" class="api-token-limit-row">
          <span class="ws-settings-label">Expires at (optional)</span>
          <input v-model="newTokenExpiresAt" type="datetime-local" class="form-input" />
        </label>
        <label v-if="maxPerDayEnabled" class="api-token-limit-row">
          <span class="ws-settings-label">Max runs per day (0 = unlimited)</span>
          <input v-model.number="newTokenMaxPerDay" type="number" min="0" step="1" class="form-input api-token-number" />
        </label>
        <div v-if="workspacesEnabled" class="api-token-limit-row">
          <span class="ws-settings-label">Workspaces</span>
          <button type="button" class="form-input api-token-workspaces-btn" @click="workspaceDialogOpen = true">
            <span class="api-token-workspaces-summary">{{ workspacesSummary }}</span>
            <span class="mdi mdi-chevron-right" aria-hidden="true"></span>
          </button>
        </div>
      </div>
      <button type="button" class="primary api-token-create" :disabled="creatingToken || !newTokenName.trim() || !limitsValid || !nameUsable" @click="createApiToken">
        {{ creatingToken ? TOKEN_PURPOSES[openScope].busyLabel : TOKEN_PURPOSES[openScope].submitLabel }}
      </button>
    </div>

    <TokenWorkspacesDialog v-model="newTokenWorkspaces" v-model:open="workspaceDialogOpen" :names="workspaceNames" />
    <TokenWorkspacesDialog v-model="editingWorkspaces" v-model:open="editDialogOpen" :names="workspaceNames" />

    <div v-if="createdToken" class="api-token-created">
      <div v-if="createdToken.workspace" class="settings-note">Workspace "{{ createdToken.workspace }}" was registered for the agent.</div>
      <div v-if="createdToken.envFile" class="settings-note">The token was saved to <code>{{ createdToken.envFile }}</code> and is not shown here.</div>
      <template v-if="createdToken.token">
      <div class="settings-note">Copy this token now — it will not be shown again.</div>
      <div class="security-token-row">
        <input :value="createdToken.token" type="text" readonly class="security-token-input" aria-label="New API token" />
        <button
          type="button"
          class="icon-btn-square"
          aria-label="Copy token"
          data-tooltip="Copy token"
          @click="copyCreatedToken"
        >
          <span :class="['mdi', tokenCopied ? 'mdi-check' : 'mdi-content-copy']"></span>
        </button>
      </div>
      </template>
    </div>

    <div class="settings-category-head">
      <span class="settings-category-title">Current tokens</span>
    </div>
    <div v-if="apiTokensLoading" class="text-muted-center loading-dots">Loading</div>
    <template v-else>
      <div v-if="!apiTokens.length" class="settings-note">No API tokens yet.</div>
      <SettingsEntryRow
        v-for="t in apiTokens"
        :key="t.id"
        :sub="tokenSub(t)"
      >
        <template #name>
          {{ t.name }}
          <span class="device-tag">{{ tokenPurposeLabel(t.scope) }}</span>
        </template>
        <template #action>
          <button
            v-if="hasWorkspaceScope(t.scope)"
            type="button"
            class="icon-btn-square"
            aria-label="Edit workspaces"
            data-tooltip="Edit workspaces"
            @click="startEditWorkspaces(t)"
          >
            <span class="mdi mdi-cog-outline"></span>
          </button>
          <button
            type="button"
            class="icon-btn-square danger"
            aria-label="Revoke API token"
            data-tooltip="Revoke API token"
            @click="revokeApiToken(t)"
          >
            <span class="mdi mdi-trash-can-outline"></span>
          </button>
        </template>
      </SettingsEntryRow>
    </template>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, computed, onMounted, watch } from "vue";
import SettingsEntryRow from "./SettingsEntryRow.vue";
import { useApi } from "../composables/useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { EP_API_TOKENS, apiTokenPath, workspaceApiPath } from "../utils/endpoints.ts";
import { ORCHESTRATOR_DIRECTORY_BASE } from "../utils/constants.ts";
import { formatClockDateTime, formatRelativeTime } from "../utils/format.ts";
import { useCopyFeedback } from "../composables/useCopyFeedback.ts";
import { runUnlessComposing } from "../utils/keyboard-event.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import TokenWorkspacesDialog from "./TokenWorkspacesDialog.vue";
import { useModalView } from "../composables/useModalView.ts";
import { useToast } from "../composables/useToast.ts";
import { useOrchestratorWorkspaces } from "../composables/useOrchestratorWorkspaces.ts";

// Tokens 画面（作成・一覧・失効）。設定モーダル配下でのみ使われるため provide 値は常に入っている（useModalView.ts 参照）。

const modalView = useModalView();
const pushView = modalView.pushView;
modalView.modalTitle!.value = t("settings.tokens");

const { apiGet, apiPost, apiPatch, apiDelete } = useApi();
const toast = useToast();
const { setTokens: setOrchestratorTokens, setupResult } = useOrchestratorWorkspaces();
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
type TokenScope = "dispatch" | "direct" | "orchestrator";
const TOKEN_SCOPES: TokenScope[] = ["dispatch", "direct", "orchestrator"];
// 画面には用途の言葉だけを出し、API の scope 名（dispatch / direct / orchestrator）は内部に留める。
const TOKEN_PURPOSES: Record<TokenScope, { label: string, description: string, exampleName: string, submitLabel: string, busyLabel: string }> = {
  dispatch: {
    label: "Ask me before running",
    description: "For CI and scripts. They can only add a request to the Dispatch queue; nothing runs until you approve it there.",
    exampleName: "github-actions",
    submitLabel: "Create",
    busyLabel: "Creating...",
  },
  direct: {
    label: "Run automatically",
    description: "For cron jobs and scripts. Starts an agent job right away in a new worktree session, skipping the Dispatch queue, within the limits below. Every run sends a push notification.",
    exampleName: "nightly-cron",
    submitLabel: "Create",
    busyLabel: "Creating...",
  },
  orchestrator: {
    label: "Manage workspaces",
    description: "For an agent running on this machine. It can start agent jobs without the Dispatch queue, read the open tabs and type into them, only in the workspaces below. No daily limit or expiry; revoke it when you no longer need it.",
    exampleName: "workspace-manager",
    submitLabel: "Set up manage workspaces",
    busyLabel: "Setting up...",
  },
};

function tokenPurposeLabel(scope: string): string {
  return TOKEN_PURPOSES[scope as TokenScope]?.label ?? scope;
}

const openScope = ref<TokenScope>("dispatch");
// どの入力が効く用途かは、ここで一括して決める（効かない入力は非活性にして、送信にも含めない）。
const expiresEnabled = computed(() => openScope.value !== "orchestrator");
const maxPerDayEnabled = computed(() => openScope.value === "direct");
// トークン名がそのままディレクトリ名になるため、パスの区切りや相対指定になる名前は使えない。
const nameUsable = computed(() => {
  if (openScope.value !== "orchestrator") return true;
  const name = newTokenName.value.trim();
  return !/[\\/]/.test(name) && name !== "." && name !== ".." && !name.startsWith("~");
});
const workspacesEnabled = computed(() => openScope.value === "direct" || openScope.value === "orchestrator");
const newTokenMaxPerDay = ref<number>(DEFAULT_MAX_PER_DAY);
const newTokenExpiresAt = ref("");
const newTokenWorkspaces = ref<string[]>([]);
const workspaceDialogOpen = ref(false);
const SUMMARY_NAMES_MAX = 2;
const workspacesSummary = computed(() => {
  const names = newTokenWorkspaces.value;
  if (!names.length) return "All workspaces";
  return names.length <= SUMMARY_NAMES_MAX ? names.join(", ") : `${names.length} workspaces`;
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

function tokenSub(t: ApiToken): string {
  const lastUsed = `Last used: ${t.last_used ? formatRelativeTime(t.last_used) : "Never"}`;
  const expires = t.expires_at
    ? `${t.expires_at * 1000 <= Date.now() ? "Expired" : "Expires"} ${formatClockDateTime(t.expires_at)}`
    : "No expiry";
  if (t.scope !== "direct" && t.scope !== "orchestrator") return t.expires_at ? `${expires} · ${lastUsed}` : lastUsed;
  const workspaces = t.allowed_workspaces?.length ? t.allowed_workspaces.join(", ") : "all";
  if (t.scope === "orchestrator") return `Workspaces: ${workspaces} · ${lastUsed}`;
  const maxPerDay = t.max_per_day ?? DEFAULT_MAX_PER_DAY;
  const limit = maxPerDay === 0 ? "Unlimited runs" : `Max ${maxPerDay}/day`;
  return `${limit} · Workspaces: ${workspaces} · ${expires} · ${lastUsed}`;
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
  if (res.ok) setOrchestratorTokens(apiTokens.value);
  apiTokensLoading.value = false;
}

async function createApiToken() {
  const name = newTokenName.value.trim();
  const scope = openScope.value;
  if (!name || creatingToken.value || !limitsValid.value || !nameUsable.value) return;
  const body: Record<string, unknown> = { name, scope };
  if (expiresEnabled.value && expiresAtEpoch.value !== null) body.expires_at = expiresAtEpoch.value;
  if (maxPerDayEnabled.value) body.max_per_day = newTokenMaxPerDay.value;
  if (workspacesEnabled.value && newTokenWorkspaces.value.length) body.allowed_workspaces = newTokenWorkspaces.value;
  if (scope === "orchestrator") {
    startOrchestratorSetup(name, body);
    return;
  }
  creatingToken.value = true;
  const { ok, data } = await apiPost(EP_API_TOKENS, body, { errorMessage: "Failed to create token" });
  creatingToken.value = false;
  if (!ok) return;
  createdToken.value = { id: data.id, name: data.name, token: data.token, workspace: null, envFile: null };
  tokenCopied.value = false;
  resetForm();
  await loadApiTokens();
}

// 司令塔は、作業ディレクトリ（トークン名）を Add Workspace で登録してからトークンを発行する。
// 登録せずに戻った場合は、何も発行しない。発行に失敗したら、登録した分は取り消す。
function startOrchestratorSetup(name: string, body: Record<string, unknown>) {
  pushView!("WorkspaceAdd", {
    initialPath: `${ORCHESTRATOR_DIRECTORY_BASE}/${name}`,
    onReturn: async (added: unknown) => {
      if (typeof added !== "string") {
        toast.error("Could not tell which workspace was added; no token was created");
        return;
      }
      // トークンは画面に出さず、登録したワークスペースの .env へサーバが書き込む。
      const { ok, data } = await apiPost(EP_API_TOKENS, { ...body, env_workspace: added }, { errorMessage: "Failed to create token" });
      if (!ok) {
        await apiDelete(workspaceApiPath(added), { errorMessage: "Failed to undo workspace registration" });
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
  return scope === "direct" || scope === "orchestrator";
}

function startEditWorkspaces(t: ApiToken) {
  editingToken.value = t;
  editingWorkspaces.value = [...(t.allowed_workspaces ?? [])];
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
  const { ok } = await apiPatch(apiTokenPath(token.id), { allowed_workspaces: allowed }, { errorMessage: "Failed to update workspaces" });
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

async function revokeApiToken(t: ApiToken) {
  if (!await confirm(`Revoke API token "${t.name}"? Workflows using it will stop working. This cannot be undone.`)) return;
  const { ok } = await apiDelete(apiTokenPath(t.id), { errorMessage: "Failed to revoke" });
  if (!ok) return;
  if (createdToken.value?.id === t.id) createdToken.value = null;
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

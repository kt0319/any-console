<template>
  <div class="setup-wizard">
    <div class="modal-scroll-body setup-body">
      <div v-if="loading" class="text-muted-center loading-dots">{{ t("common.loadingDots") }}</div>
      <template v-else-if="!status">
        <div class="form-message error">{{ t("setupWizard.loadFailed") }}</div>
        <button type="button" class="setup-action" @click="load">{{ t("setupWizard.retry") }}</button>
      </template>
      <template v-else>
        <div v-if="!onlyStep" class="setup-head">
          <span class="setup-progress" :aria-label="t('setupWizard.progressLabel', progress)">{{ t("setupWizard.progress", progress) }}</span>
          <h4 ref="headingEl" class="setup-heading" tabindex="-1">{{ t(`setupWizard.${step}.title`) }}</h4>
        </div>
        <component
          :is="STEP_VIEWS[step]"
          ref="stepView"
          :key="step"
          :status="status"
          v-bind="step === 'workspaces' ? { selectedPaths } : {}"
          @reload="reloadStatus"
          @add-path="openAddPath"
        />
      </template>
    </div>
    <div v-if="status" class="setup-footer">
      <button v-if="hasChanges && !onlyStep" type="button" class="setup-nav" :disabled="saving" @click="goNext">{{ t("setupWizard.skip") }}</button>
      <button type="button" class="primary setup-nav setup-nav-primary" :disabled="saving" @click="onPrimary">{{ primaryLabel }}</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, type Component } from "vue";
import { t } from "../utils/i18n.ts";
import { emit } from "../app-bridge.ts";
import { useApi } from "../composables/useApi.ts";
import { useModalView } from "../composables/useModalView.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { EP_SETUP_STATUS } from "../utils/endpoints.ts";
import { SETUP_STEPS, isClaudeDetected, type SetupStatus, type SetupStep, type SetupStepHandle } from "../utils/setup-steps.ts";
import SetupWorkspacesStep from "./SetupWorkspacesStep.vue";
import SetupAgentsStep from "./SetupAgentsStep.vue";
import SetupClaudeHooksStep from "./SetupClaudeHooksStep.vue";
import SetupTailscaleStep from "./SetupTailscaleStep.vue";
import SetupPhoneStep from "./SetupPhoneStep.vue";

const STEP_VIEWS: Record<SetupStep, Component> = {
  workspaces: SetupWorkspacesStep,
  agents: SetupAgentsStep,
  claudeHooks: SetupClaudeHooksStep,
  tailscale: SetupTailscaleStep,
  phone: SetupPhoneStep,
};

// useModalView の各値は inject（default null はテスト用）。実行時は常に
// provide されるため non-null で扱う。
const { modalTitle, viewState, pushView, updateViewState } = useModalView();
// スタート画面の一覧から開いたときは、その画面だけを出し、済んだら閉じる。
const onlyStep: SetupStep | undefined = viewState?.value?.onlyStep;
modalTitle!.value = t(onlyStep ? `setupWizard.${onlyStep}.title` : "setupWizard.title");

const { apiGet } = useApi();

const loading = ref(true);
const saving = ref(false);
const status = ref<SetupStatus | null>(null);
const index = ref(onlyStep ? SETUP_STEPS.indexOf(onlyStep) : 0);
const selectedPaths = ref<string[]>([]);
const stepView = ref<SetupStepHandle | null>(null);
const headingEl = ref<HTMLElement | null>(null);

// claude が無いサーバでは、順に進むときにフックの画面を挟まない。
const steps = computed(() => SETUP_STEPS.filter((name) =>
  !!onlyStep || name !== "claudeHooks" || !status.value || isClaudeDetected(status.value)));
const step = computed(() => steps.value[index.value]);
const isLast = computed(() => !!onlyStep || index.value === steps.value.length - 1);
const progress = computed(() => ({ step: index.value + 1, total: steps.value.length }));
const hasChanges = computed(() => !!stepView.value?.hasChanges);
const primaryLabel = computed(() => {
  if (saving.value) return t("common.saving");
  if (onlyStep) return hasChanges.value ? t("common.save") : t("common.close");
  if (isLast.value) return t("common.done");
  return hasChanges.value ? t("setupWizard.saveAndNext") : t("setupWizard.next");
});

async function fetchStatus() {
  const { ok, data } = await getWithRetry(apiGet, EP_SETUP_STATUS);
  return ok && data ? (data as SetupStatus) : null;
}

async function load() {
  loading.value = true;
  const loaded = await fetchStatus();
  if (loaded) {
    // パスの追加画面から戻ると作り直されるため、預けた続きから始める。
    const draft = viewState?.value?.setupDraft;
    index.value = draft?.index ?? index.value;
    selectedPaths.value = draft?.selectedPaths ?? [];
  }
  status.value = loaded;
  loading.value = false;
}

async function reloadStatus() {
  status.value = (await fetchStatus()) ?? status.value;
}

async function goTo(next: number) {
  index.value = next;
  await nextTick();
  headingEl.value?.focus();
}

function goNext() {
  if (isLast.value) emit("modal:close");
  else goTo(index.value + 1);
}

async function onPrimary() {
  if (!hasChanges.value) {
    goNext();
    return;
  }
  saving.value = true;
  try {
    if (!await stepView.value!.save()) return;
    selectedPaths.value = [];
    await reloadStatus();
  } finally {
    saving.value = false;
  }
  goNext();
}

function openAddPath(paths: string[]) {
  updateViewState!({ ...viewState?.value, setupDraft: { index: index.value, selectedPaths: paths } });
  pushView!("WorkspaceAdd");
}

// ヘッダーの「戻る」は、設定メニューではなく1つ前の画面へ戻す。1画面だけ開いたときは出さない。
const canGoBack = computed(() => !onlyStep && index.value > 0);
function handleBack() {
  if (!canGoBack.value) return false;
  if (!saving.value) goTo(index.value - 1);
  return true;
}

onMounted(load);
defineExpose({ handleBack, canGoBack });
</script>

<style>
@import "../styles/form-message.css";
</style>

<style scoped>
.setup-wizard {
  display: flex;
  flex: 1;
  flex-direction: column;
  width: 100%;
  max-width: 560px;
  min-height: 0;
  margin: 0 auto;
}

.setup-body {
  gap: 12px;
}

.setup-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 16px 4px 0;
}

.setup-progress {
  font-size: 12px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.setup-heading {
  font-size: 18px;
  font-weight: 700;
  color: var(--text-primary);
}

.setup-heading:focus {
  outline: none;
}

.setup-footer {
  display: flex;
  flex-shrink: 0;
  gap: 8px;
  padding: 12px 8px;
  border-top: 1px solid var(--border);
}

.setup-nav {
  min-height: 44px;
  white-space: nowrap;
}

.setup-nav-primary {
  flex: 1;
  width: auto;
}
</style>

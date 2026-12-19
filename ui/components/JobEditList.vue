<template>
  <div class="modal-scroll-body edit-jobs">
    <button type="button" class="list-outline-btn" @click="addJob">
      <span class="mdi mdi-plus" aria-hidden="true"></span> {{ t("jobEdit.add") }}
    </button>
    <div v-if="isLoading" class="workspace-list-empty loading-dots">{{ t("common.loadingDots") }}</div>
    <template v-else>
      <section v-for="category in categories" :key="category.key">
        <div class="ws-group-header">
          <button type="button" class="ws-group-toggle" :aria-expanded="!collapsedGroups.has(category.collapseKey)" @click="toggleGroup(category.collapseKey)">
            <span v-if="category.icon" v-html="renderIconStr(category.icon, category.iconColor, 16)"></span>
            <span class="ws-group-title">{{ category.title }}</span>
          </button>
          <span class="mdi ws-group-chevron" :class="collapsedGroups.has(category.collapseKey) ? 'mdi-chevron-right' : 'mdi-chevron-down'" aria-hidden="true" @click="toggleGroup(category.collapseKey)"></span>
        </div>
        <div v-for="job in category.jobs" v-show="!collapsedGroups.has(category.collapseKey)" :key="job.name" class="job-item-row hover-bg" :class="{ 'job-item-detached': job.detached }">
          <component :is="job.builtin ? 'div' : 'button'" :type="job.builtin ? undefined : 'button'" class="job-item" :class="{ 'edit-job-builtin': job.builtin }" @click="editJob(category.workspace, job)">
            <span class="job-item-icon" v-html="renderIconStr(job.icon || 'mdi-play', job.icon_color, 18)"></span>
            <span class="job-item-label">{{ job.label || job.name }}</span>
            <span v-if="job.default" class="job-default-badge" :data-tooltip="t('jobEdit.defaultTooltip')">{{ t("jobEdit.defaultBadge") }}</span>
          </component>
        </div>
      </section>
      <div v-if="categories.length === 0" class="workspace-list-empty">{{ t("jobEdit.none") }}</div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, onMounted, ref } from "vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useCollapsedWorkspaceGroups } from "../composables/useCollapsedWorkspaceGroups.ts";
import { useModalView } from "../composables/useModalView.ts";
import { useApi } from "../composables/useApi.ts";
import { useBusListener } from "../composables/useBusListener.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { EP_COMMON_JOBS, EP_JOBS_WORKSPACES } from "../utils/endpoints.ts";
import { emit } from "../app-bridge.ts";

interface Job {
  name: string;
  label?: string;
  icon?: string;
  icon_color?: string;
  command?: string;
  confirm?: boolean;
  detached?: boolean;
  default?: boolean;
  common?: boolean;
  builtin?: boolean;
}

// default null はテスト用。実行時は常に provide されるため non-null で扱う。
const modalView = useModalView();
const pushView = modalView.pushView!;
modalView.modalTitle!.value = t("settings.editJobs");
const GLOBAL_JOB_ICON = "mdi-earth";

const workspaceStore = useWorkspaceStore();
const { collapsedGroups, toggleGroup } = useCollapsedWorkspaceGroups();
const { apiGet } = useApi();

const jobsByWorkspace = ref<Record<string, Record<string, Omit<Job, "name">>>>({});
const globalJobsByName = ref<Record<string, Omit<Job, "name">>>({});
const isLoading = ref(true);

const customGlobalJobs = computed(() =>
  Object.entries(globalJobsByName.value)
    .filter(([name]) => name !== "terminal")
    .map(([name, job]) => ({ name, ...job }) as Job),
);

// デフォルトジョブが無いとき、ワークスペースのタップは素のターミナルを開く（SessionOpenHome.vue の tapWorkspace）。
const terminalJob = computed<Job>(() => ({
  name: "terminal",
  label: t("common.terminalJob"),
  icon: "mdi-console",
  builtin: true,
  default: !customGlobalJobs.value.some((job) => job.default),
}));

const globalJobs = computed(() => [terminalJob.value, ...customGlobalJobs.value]);

// 共通（Global）ジョブは /jobs/workspaces では全ワークスペースへ重複して含まれるため、
// ワークスペース単位にはワークスペース固有のジョブだけを出し、共通ジョブは別カテゴリで出す。
// ジョブがあるカテゴリだけ表示する。
const categories = computed(() => [
  { key: "global", collapseKey: "job:global", title: t("jobEdit.global"), icon: GLOBAL_JOB_ICON, iconColor: "", workspace: null as Record<string, any> | null, jobs: globalJobs.value },
  ...workspaceStore.allWorkspaces.map((workspace) => ({
    key: workspace.name,
    collapseKey: `job:${workspace.name}`,
    title: workspace.name as string,
    icon: (workspace.icon || "") as string,
    iconColor: (workspace.icon_color || "") as string,
    workspace: workspace as Record<string, any> | null,
    jobs: Object.entries(jobsByWorkspace.value[workspace.name] || {})
      .filter(([name, job]) => name !== "terminal" && !job.common)
      .map(([name, job]) => ({ name, ...job }) as Job),
  })),
].filter((category) => category.jobs.length > 0));

async function loadJobs() {
  try {
    const [workspaceJobs, commonJobs] = await Promise.all([
      getWithRetry(apiGet, EP_JOBS_WORKSPACES),
      getWithRetry(apiGet, EP_COMMON_JOBS),
    ]);
    if (workspaceJobs.ok) jobsByWorkspace.value = workspaceJobs.data;
    if (commonJobs.ok) globalJobsByName.value = commonJobs.data;
  } finally {
    isLoading.value = false;
  }
}

function addJob() {
  pushView("JobConfig", {
    workspaceName: "",
    isCommon: true,
    jobEntry: null,
    onReturn: () => emit("jobs:refresh"),
  });
}

function editJob(workspace: Record<string, any> | null, job: Job) {
  if (job.builtin) return;
  pushView("JobConfig", {
    workspaceName: workspace?.name ?? "",
    isCommon: !workspace,
    jobEntry: { name: job.name, job: { ...job, common: !workspace } },
    onReturn: () => emit("jobs:refresh"),
  });
}

useBusListener("jobs:refresh", loadJobs);

onMounted(loadJobs);
</script>

<style scoped>
.edit-job-builtin {
  cursor: default;
}
</style>

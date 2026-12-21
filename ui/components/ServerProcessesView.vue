<template>
  <div class="server-processes-view">
    <div class="settings-card-head">
      <span class="settings-card-title" v-html="tHtml('processes.on', { host: hostname })"></span>
      <span class="proc-col-heads">
        <span>CPU</span>
        <span>MEM</span>
      </span>
      <button type="button" class="settings-card-refresh" :disabled="isRefreshing" :aria-label="t('processes.refresh')" :data-tooltip="t('processes.refresh')" @click="refreshAll">
        <span class="mdi mdi-refresh" :class="{ spinning: isRefreshing }"></span>
      </button>
    </div>
    <div v-if="!hasDevServer" class="settings-item-desc">
      <span v-html="tHtml('processes.devServerNone')"></span>
    </div>
    <div v-if="processError" class="status-message error">{{ processError }}</div>
    <template v-else>
      <div v-for="row in rows" :key="row.key" class="proc-row">
        <span v-if="!(row.isDevServer && !row.isSelf)" class="proc-icon">
          <span v-if="row.isJob && row.icon" v-html="renderIconStr(row.icon, row.iconColor, 20)"></span>
          <span v-else-if="row.workspace" v-html="workspaceIconHtml(row.workspace)"></span>
          <span v-else class="mdi mdi-application-outline"></span>
        </span>
        <button
          v-if="row.isDevServer && !row.isSelf"
          type="button"
          class="proc-open"
          :class="{ 'proc-preview-on': row.proxyEnabled }"
          :aria-label="t('processes.open')"
          :data-tooltip="t('processes.open')"
          @click="openPreview(row)"
        >
          <span class="mdi mdi-server"></span>
        </button>
        <button
          v-if="row.isDevServer && row.proxyEnabled && !row.isSelf"
          type="button"
          class="proc-open proc-stop-preview"
          :aria-label="t('processes.stopPreview')"
          :data-tooltip="t('processes.stopPreview')"
          @click="stopDevServerPreview(row.port!)"
        >
          <span class="mdi mdi-stop-circle-outline"></span>
        </button>
        <span class="proc-main">
          <span class="proc-name">
            {{ row.name }}<span v-if="row.pid" class="proc-pid"> ({{ row.pid }})</span>
            <span v-if="row.isSelf" class="proc-self">{{ t("processes.thisConsole") }}</span>
          </span>
          <template v-if="row.isDevServer">
            <span v-if="row.workspace" class="proc-sub">{{ row.workspace }}</span>
            <span class="proc-sub">:{{ row.port }}<span v-if="row.proxyEnabled"> → :{{ row.proxyPort }}</span></span>
          </template>
          <span v-else-if="row.isJob && row.workspace" class="proc-sub">{{ row.workspace }}</span>
        </span>
        <span class="proc-vals">
          <span>{{ row.cpu !== undefined ? `${row.cpu.toFixed(1)}%` : "—" }}</span>
          <span>{{ row.mem !== undefined ? `${row.mem.toFixed(1)}%` : "—" }}</span>
        </span>
        <button
          type="button"
          class="proc-kill-btn commit-action-danger"
          :class="{ running: !!row.pid && killingPids.has(row.pid), 'proc-btn-hidden': !(row.pid && !row.isSelf) }"
          :disabled="!row.pid || (!!row.pid && killingPids.has(row.pid))"
          :aria-label="t('processes.kill')"
          :data-tooltip="t('processes.kill')"
          @click="row.pid && (row.isDevServer ? killDevServer(row) : killProcessRow(row.pid))"
        >
          <span class="mdi" :class="row.isDevServer ? 'mdi-delete-outline' : 'mdi-close'"></span>
        </button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { t, tHtml } from "../utils/i18n.ts";
import { ref, computed, onMounted, onBeforeUnmount } from "vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { usePreviewPorts } from "../composables/usePreviewPorts.ts";
import { useDevServerOpen } from "../composables/useDevServerOpen.ts";
import { useProcessKill } from "../composables/useProcessKill.ts";
import { useApi } from "../composables/useApi.ts";
import { EP_SYSTEM_PROCESSES, EP_TERMINAL_SESSIONS } from "../utils/endpoints.ts";
import { buildProcessRows, type CombinedRow, type JobEntry, type PortEntry, type ProcessEntry } from "../utils/process-rows.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { useModalView } from "../composables/useModalView.ts";

// dev server 行と job 行（/terminal/sessions の pane_pid と突き合わせ）を processes（CPU順）の元の位置に混ぜる。
// 同じプロセスが重複して載らないよう dev server に該当する pid は専用行にする。

const { modalTitle } = useModalView();
modalTitle!.value = t("settings.serverProcesses");

const { ports, start: startPolling, stop: stopPolling, fetchPorts } = usePreviewPorts();
const hasDevServer = computed(() => ports.value.some((p) => !p.is_self));

const workspaceStore = useWorkspaceStore();
const { confirmOpenDevServer, stopDevServerPreview } = useDevServerOpen();
const { killingPids, killProcess } = useProcessKill();
const hostname = location.hostname;

function workspaceIconHtml(name: string) {
  const ws = workspaceStore.allWorkspaces.find((w) => w.name === name);
  return renderIconStr(ws?.icon || "mdi-console", ws?.icon_color, 20);
}

// Server pill（TerminalPane）と同じ Open/Copy 選択の確認フローにする
async function openPreview(row: CombinedRow) {
  confirmOpenDevServer({ port: row.port, proxy_port: row.proxyPort, proxy_enabled: row.proxyEnabled, scheme: row.scheme });
}

function killDevServer(row: CombinedRow) {
  return killProcess(row.pid!, {
    confirmMessage: t("processes.killConfirmNamed", { pid: row.pid ?? "", name: row.name, port: row.port ?? "" }),
    refetch: refreshAll,
    isGone: () => !ports.value.some((port) => port.pid === row.pid),
  });
}


const { apiGet } = useApi();
const processes = ref<ProcessEntry[]>([]);
const jobs = ref<JobEntry[]>([]);
const processError = ref("");
const isRefreshing = ref(false);

async function loadProcesses() {
  const { ok, data } = await apiGet(EP_SYSTEM_PROCESSES, { errorMessage: t("processes.loadProcessesFailed") });
  if (ok) { processes.value = data; processError.value = ""; }
  else processError.value = t("processes.loadFailed");
}

// job_name 付きセッションの pane_pid を拾い、ジョブをプロセス一覧で判別できるようにする
async function loadJobs() {
  const { ok, data } = await apiGet(EP_TERMINAL_SESSIONS, { errorMessage: t("dispatch.loadJobsFailed") });
  if (!ok || !Array.isArray(data)) return;
  jobs.value = data
    .filter((s: Record<string, any>) => s.job_name && s.pid)
    .map((s: Record<string, any>) => ({
      pid: s.pid,
      workspace: s.workspace,
      jobLabel: s.job_label || s.job_name,
      icon: s.icon,
      iconColor: s.icon_color,
    }));
}

async function refreshAll() {
  if (isRefreshing.value) return;
  isRefreshing.value = true;
  try {
    await Promise.all([loadProcesses(), fetchPorts(), loadJobs()]);
  } finally {
    isRefreshing.value = false;
  }
}

function killProcessRow(pid: number) {
  return killProcess(pid, {
    confirmMessage: t("processes.killConfirm", { pid }),
    refetch: refreshAll,
    isGone: () => !processes.value.some((p) => p.pid === pid),
  });
}

const rows = computed<CombinedRow[]>(() =>
  buildProcessRows(processes.value, ports.value as PortEntry[], jobs.value));

onMounted(() => { startPolling(); loadProcesses(); loadJobs(); });
onBeforeUnmount(stopPolling);
</script>

<style scoped>
.server-processes-view {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
}

.proc-col-heads { display: flex; gap: 16px; width: 88px; justify-content: flex-end; font-size: 11px; color: var(--text-muted); font-variant-numeric: tabular-nums; }

/* dev server 行と通常プロセス行を同じ列構成で揃える */
.proc-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
}
.proc-row:last-child { border-bottom: none; }
.proc-icon {
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 20px;
}
.proc-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}
.proc-name {
  font-size: 13px;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.proc-pid { color: var(--text-muted); font-family: monospace; font-size: 11px; }
.proc-self {
  margin-left: 6px;
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 8px;
  background: var(--bg-tertiary);
  color: var(--text-muted);
}
.proc-sub {
  font-size: 11px;
  color: var(--accent);
  font-family: monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.proc-open {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  background: transparent;
  border: 1px solid var(--ink);
  border-radius: var(--radius);
  color: var(--ink);
  font-size: 20px;
  cursor: pointer;
  flex-shrink: 0;
}
.proc-open.proc-preview-on,
.proc-open.proc-stop-preview {
  border-color: var(--accent);
  color: var(--accent);
}
/* Kill が無い行でも右端が揃うよう DOM に残して幅だけ確保する。Open は dev server 行専用なので v-if で消す */
.proc-btn-hidden {
  visibility: hidden;
  pointer-events: none;
}
code {
  font-family: monospace;
  background: var(--bg-tertiary);
  padding: 1px 4px;
  border-radius: 4px;
  font-size: 12px;
}

.proc-vals { display: flex; gap: 16px; width: 88px; justify-content: flex-end; color: var(--text-primary); font-variant-numeric: tabular-nums; font-size: 12px; flex-shrink: 0; }
/* color/border-colorは.commit-action-danger（base.css）が担う。 */
.proc-kill-btn { position: relative; background: none; border: none; padding: 0; cursor: pointer; font-size: 16px; line-height: 1; flex-shrink: 0; }

.proc-kill-btn.running {
  pointer-events: none;
  color: transparent;
}
.proc-kill-btn.running > * {
  visibility: hidden;
}
.proc-kill-btn.running::after {
  content: "";
  position: absolute;
  inset: 0;
  margin: auto;
  width: 14px;
  height: 14px;
  border: 2px solid var(--error-bg-20);
  border-top-color: var(--error);
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
}
</style>

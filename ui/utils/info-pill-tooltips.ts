// Info Pills のツールチップ文言（純粋関数）。アイコンのみのボタンでも、ホバー時に現在の値（ブランチ名・変更行数・Dev Serverの接続先）がわかるようにする。

import { t } from "./i18n.ts";
import { firstCommitLine, formatStatusCounts } from "./git.ts";
import { isDockerContainerActive } from "./docker.ts";
import { devServerOrigin } from "./preview-url.ts";
import { dispatchBranchLabel, resolveDispatchJobLabel } from "./dispatch-request.ts";

export function branchTooltip({ branch = "", ahead = 0, behind = 0, hasUpstream = true, lastCommitMessage = null }: {
  branch?: string; ahead?: number; behind?: number; hasUpstream?: boolean; lastCommitMessage?: string | null;
}): string {
  const parts: string[] = [];
  if (ahead > 0) parts.push(t("pill.toPush", { count: ahead }));
  if (behind > 0) parts.push(t("pill.toPull", { count: behind }));
  if (!hasUpstream) parts.push(t("pill.noUpstream"));
  const head = parts.length ? `${t("pill.branches")}: ${branch} (${parts.join(", ")})` : `${t("pill.branches")}: ${branch}`;
  const commit = firstCommitLine(lastCommitMessage);
  return commit ? `${head}  ·  ${commit}` : head;
}

/** Filesピルはワークスペースピルと統合したため、ワークスペース名も併記する。 */
export function filesTooltip({ name = "", isGitRepo = false }: { name?: string; isGitRepo?: boolean }): string {
  const action = isGitRepo ? t("pill.browseFiles") : t("pill.browseFilesHere");
  return name ? `${name}  ·  ${action}` : action;
}

export function changesTooltip({ changedFiles = 0, insertions = 0, deletions = 0, statusCounts = {} }: {
  changedFiles?: number; insertions?: number; deletions?: number; statusCounts?: Record<string, number>;
}): string {
  const statuses = formatStatusCounts(statusCounts);
  return `${t("pill.changes")}: ${changedFiles}F${statuses ? ` ${statuses}` : ""} +${insertions} -${deletions}`;
}

export function devServerTooltip(entry: { scheme?: string; proxy_port?: number } | null | undefined, hostname: string): string {
  if (!entry) return t("pill.devServer");
  return `${t("pill.previewServer")}: ${devServerOrigin(entry, hostname)}`;
}

export function dockerTooltip(containers: { name?: string; state?: string }[]): string {
  if (!containers.length) return t("pill.docker");
  const active = containers.filter((c) => isDockerContainerActive(c.state));
  return active.length === 1
    ? `${t("pill.docker")}: ${active[0].name}`
    : `${t("pill.docker")}: ${t("pill.containersActive", { count: active.length })}`;
}

/**
 * job名（request.job はジョブ定義のキーのため allJobs で label に解決する）とブランチ名の両方を表示する。
 * どちらも無ければ "pending"（job id をそのまま出さない点は DispatchQueueRowBody.vue と同じ）。
 */
export function dispatchTooltip(
  items: { request: Record<string, any> }[],
  allJobs: Record<string, Record<string, { label?: string }>> = {},
): string {
  if (items.length === 1) {
    const request = items[0].request;
    const parts = [resolveDispatchJobLabel(request, allJobs), dispatchBranchLabel(request)].filter(Boolean);
    return parts.length ? `${t("pill.dispatch")}: ${parts.join("  ·  ")}` : `${t("pill.dispatch")}: ${t("pill.dispatchPending")}`;
  }
  return items.length ? `${t("pill.dispatch")}: ${t("pill.dispatchPendingCount", { count: items.length })}` : t("pill.dispatch");
}

export function issuesTooltip(count: number): string {
  return count > 0 ? `${t("pill.githubIssues")}: ${t("pill.issuesOpen", { count })}` : t("pill.githubIssues");
}

export function prsTooltip(pr: { number?: number; title?: string } | null | undefined): string {
  return pr ? `GitHub PR #${pr.number}: ${pr.title}` : t("pill.githubPRs");
}

export function actionsTooltip(run: { name?: string; status?: string; conclusion?: string } | null | undefined): string {
  if (!run) return t("pill.githubActions");
  return `${t("pill.githubActions")}: ${run.name} (${run.conclusion || run.status})`;
}

export const addPillTooltip = () => t("pill.addTooltip");

/** InfoPillRow の tooltips prop を一括で組み立てる。TerminalPane.vue と session-sidebar.ts が共用する。 */
export function buildInfoPillTooltips({
  name = "", isGitRepo = false,
  branch = "", ahead = 0, behind = 0, hasUpstream = true,
  changedFiles = 0, insertions = 0, deletions = 0, statusCounts = {},
  lastCommitMessage = null,
  devServerEntry = null, hostname = "",
  dockerContainers = [],
  issuesCount = 0,
  dispatchItems = [],
  dispatchAllJobs = {},
  branchPR = null, branchAction = null,
}: {
  name?: string; isGitRepo?: boolean;
  branch?: string; ahead?: number; behind?: number; hasUpstream?: boolean;
  changedFiles?: number; insertions?: number; deletions?: number; statusCounts?: Record<string, number>;
  lastCommitMessage?: string | null;
  devServerEntry?: any; hostname?: string;
  dockerContainers?: { name?: string; state?: string }[];
  issuesCount?: number;
  dispatchItems?: { request: Record<string, any> }[];
  dispatchAllJobs?: Record<string, Record<string, { label?: string }>>;
  branchPR?: any; branchAction?: any;
}): Record<string, string> {
  return {
    files: filesTooltip({ name, isGitRepo }),
    changes: changesTooltip({ changedFiles, insertions, deletions, statusCounts }),
    branch: branchTooltip({ branch, ahead, behind, hasUpstream, lastCommitMessage }),
    devserver: devServerTooltip(devServerEntry, hostname),
    docker: dockerTooltip(dockerContainers),
    issues: issuesTooltip(issuesCount),
    dispatch: dispatchTooltip(dispatchItems, dispatchAllJobs),
    prs: prsTooltip(branchPR),
    actions: actionsTooltip(branchAction),
    add: addPillTooltip(),
  };
}

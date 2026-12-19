import { t } from "./i18n.ts";
function summarizePrompt(text: string): string {
  if (!text) return "(no input)";
  const cleaned = text.replace(/\s+/g, " ").trim();
  return cleaned.length > 80 ? `${cleaned.slice(0, 80)}…` : cleaned;
}

interface ActionSummaryOptions {
  title: string;
  workspace?: string | null;
  worktree?: string | null;
  session?: string | null;
  job?: string | null;
  pane?: string | null;
  branch?: string | null;
  branchStatus?: "current" | "exists" | "missing" | "unknown" | null;
  createBranch?: boolean;
  baseBranch?: string | null;
  text?: string | null;
}

export function buildActionSummary(opts: ActionSummaryOptions): string {
  const lines: string[] = [];
  if (opts.workspace) lines.push(t("actionSummary.workspace", { value: opts.workspace }));
  if (opts.worktree) lines.push(t("actionSummary.worktree", { value: opts.worktree }));
  if (opts.session) lines.push(t("actionSummary.session", { value: opts.session }));
  if (opts.job && opts.job !== "terminal") lines.push(t("actionSummary.job", { value: opts.job }));
  if (opts.pane) lines.push(t("actionSummary.pane", { value: opts.pane }));
  if (opts.branch) {
    let note = "";
    if (opts.branchStatus === "current") note = t("actionSummary.branchAlreadyCurrent");
    else if (opts.branchStatus === "exists") note = t("actionSummary.branchCheckout");
    else if (opts.branchStatus === "missing") {
      if (opts.baseBranch) note = t("actionSummary.branchNewFrom", { base: opts.baseBranch });
      else if (opts.createBranch) note = t("actionSummary.branchNew");
      else note = t("actionSummary.branchMissingFail");
    } else if (opts.createBranch) note = t("actionSummary.branchCreateIfMissing");
    lines.push(t("actionSummary.branch", { value: opts.branch + note }));
  }
  if (opts.text) lines.push(t("actionSummary.input", { value: summarizePrompt(opts.text) }));
  return `${opts.title}\n\n${lines.join("\n")}`;
}

import { t, type MessageKey } from "./i18n.ts";

// pull/push/push-branch のラベルを過去形に統一する（branch peek の "Pushed"/"Pulled" と揃える）。
// useGitRemoteAction の PUSH_PULL_ACTIONS はこの3ラベルしか渡さない。
export type RemoteLabel = "Pull" | "Push" | "Push (set upstream)";
export type RemoteResultKind = "push" | "pull" | "none";

/** branch peekに出す pull/push 等の結果。headline は色付きの要約、detail は件名等の補足。 */
export interface RemoteResult {
  kind: RemoteResultKind;
  headline: string;
  detail: string;
  // 指定があれば、headline の文字の代わりにこのアイコンを出す（headline は読み上げ用に残す）。
  icon?: string;
}

const PAST_TENSE_KEY = { Pull: "remote.pulled", Push: "remote.pushed", "Push (set upstream)": "remote.pushed" } as const satisfies Record<RemoteLabel, MessageKey>;
// コミット0件は「実行はできたが変化なし」と伝わるよう Pulled/Pushed とは別の文言にする（新着を拾えなかった不具合と区別するため）。
const ZERO_COMMIT_KEY = {
  Pull: "remote.alreadyUpToDate",
  Push: "remote.nothingToPush",
  "Push (set upstream)": "remote.nothingToPush",
} as const satisfies Record<RemoteLabel, MessageKey>;

export function buildRemoteResult(
  label: RemoteLabel,
  data: { commits?: { count?: number, messages?: unknown[] } } | null | undefined,
): RemoteResult {
  const commits = data?.commits;
  const count = commits?.count || 0;
  if (count === 0) {
    return { kind: "none", headline: t(ZERO_COMMIT_KEY[label]), detail: "" };
  }
  const messages = Array.isArray(commits?.messages) ? commits.messages : [];
  const latestSubject = messages.length ? String(messages[0]).split("\n")[0] : undefined;
  return {
    kind: label === "Pull" ? "pull" : "push",
    headline: t(PAST_TENSE_KEY[label], { count }),
    detail: latestSubject ?? "",
  };
}

/** push/pull以外のgit操作（commit/stash/fetch）の完了をbranch peekに出すための結果。 */
export function buildActionResult(headline: string, detail = "", icon?: string): RemoteResult {
  return { kind: "none", headline, detail, ...(icon ? { icon } : {}) };
}

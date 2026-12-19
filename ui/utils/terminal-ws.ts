import { t } from "./i18n.ts";
export function buildWebSocketUrl(
  proto: string,
  host: string,
  sessionId: string,
  cols?: number | null,
  rows?: number | null,
): string {
  let url = `${proto}//${host}/terminal/ws/${sessionId}`;
  if (cols && rows) {
    url += `?cols=${cols}&rows=${rows}`;
  }
  return url;
}

// reason 例: "resume"（バックグラウンド復帰）/ "stale"（半開き接続の検知）/ "retry 2"（再試行回数）
export function buildReconnectLabel(reason: string | null | undefined): string {
  return reason ? t("terminal.reconnectingReason", { reason: translateReconnectReason(reason) }) : t("terminal.reconnecting");
}

function translateReconnectReason(reason: string): string {
  if (reason === "resume") return t("terminal.reconnectResume");
  if (reason === "stale") return t("terminal.reconnectStale");
  const retry = /^retry (\d+)$/.exec(reason);
  return retry ? t("terminal.reconnectRetry", { count: retry[1]! }) : reason;
}

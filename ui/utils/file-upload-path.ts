import { t } from "./i18n.ts";
// フォルダドロップ由来のrelativePath（例: "src/app.js"）を、既存の
// upload API（path=ディレクトリ, file=ファイル本体, ファイル名に"/"は不可）
// に渡せる形へ分解・合成するための純粋関数群。

import { LARGE_UPLOAD_WARN_BYTES, MAX_UPLOAD_BYTES, UPLOAD_FAILURE_TOAST_MAX } from "./constants.ts";
import { formatSize } from "./format.ts";
import { basename, dirname } from "./path.ts";

export function splitRelativePath(relativePath: string): { dir: string, name: string } {
  return { dir: dirname(relativePath), name: basename(relativePath) };
}

/** アップロード先ディレクトリとドロップされたファイルの相対ディレクトリを合成する。 */
export function resolveUploadTargetDir(baseUploadPath: string, relativeDir: string): string {
  if (!relativeDir) return baseUploadPath || "";
  return baseUploadPath ? `${baseUploadPath}/${relativeDir}` : relativeDir;
}

export type UploadFailure = { name: string, reason: string };

export function formatUploadFailures(failures: UploadFailure[]): string {
  const shown = failures.slice(0, UPLOAD_FAILURE_TOAST_MAX).map((f) => `${f.name} (${f.reason})`);
  const remaining = failures.length - shown.length;
  const list = shown.join("; ") + (remaining > 0 ? `; ${t("files.andMore", { count: remaining })}` : "");
  return t("files.uploadFailures", { count: failures.length, list });
}

/** アップロード済みのうち閾値以上の大きいファイルを列挙する警告文。無ければ null。 */
export function formatLargeUploadWarning(uploaded: { name: string, size: number }[]): string | null {
  const large = uploaded.filter((f) => f.size >= LARGE_UPLOAD_WARN_BYTES);
  if (large.length === 0) return null;
  const shown = large.slice(0, UPLOAD_FAILURE_TOAST_MAX).map((f) => `${f.name} (${formatSize(f.size)})`);
  const remaining = large.length - shown.length;
  return t("files.uploadLarge", { list: shown.join("; ") + (remaining > 0 ? `; ${t("files.andMore", { count: remaining })}` : "") });
}

/** サーバの上限を超えるファイルは送る前に弾く。送れるなら null。 */
export function uploadTooLargeReason(size: number): string | null {
  if (size <= MAX_UPLOAD_BYTES) return null;
  return t("files.tooLargeMax", { max: MAX_UPLOAD_BYTES / (1024 * 1024) });
}

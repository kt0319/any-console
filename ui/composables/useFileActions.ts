import { t } from "../utils/i18n.ts";
import { useAuthStore } from "../stores/auth.ts";
import { useApi } from "./useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { useWorkspace } from "./useWorkspace.ts";
import { useWorkspaceFile } from "./useWorkspaceFile.ts";
import { useToast } from "./useToast.ts";
import { emit } from "../app-bridge.ts";
import { LARGE_UPLOAD_WARN_BYTES } from "../utils/constants.ts";
import { formatSize } from "../utils/format.ts";
import { useConfirm } from "./useConfirm.ts";
import { confirmIrreversible } from "../utils/confirm-irreversible.ts";
import { usePrompt } from "./usePrompt.ts";
import { splitRelativePath, resolveUploadTargetDir, formatUploadFailures, formatLargeUploadWarning, uploadTooLargeReason, type UploadFailure } from "../utils/file-upload-path.ts";
import { basename, dirname } from "../utils/path.ts";
import { joinEntryPath } from "../utils/file-browser.ts";
import { workspaceFilesPath, terminalSessionFilesPath, terminalSessionMkdirPath, terminalSessionOpenPath, terminalSessionOpenPathMkdir, terminalSessionOpenPathUploadPath, terminalSessionRenamePath, terminalSessionUploadPath } from "../utils/endpoints.ts";

type DroppedEntry = { file: File, relativePath: string };

// アップロード先。ワークスペース未紐付けの素のターミナルは /terminal/sessions/{id}/…（セッションのcwd）。
type UploadTarget = {
  uploadEndpoint: string,
  listingPath: (dir: string) => string,
  reportSuccess: (count: number) => void,
};

export function useFileActions({ getCurrentPath, getFileContent, navigateToPath, getTerminalSessionId = () => "", getOpenPathSessionId = () => "" }: {
  getCurrentPath: () => string,
  getFileContent: () => unknown,
  navigateToPath: (path: string) => Promise<void>,
  getTerminalSessionId?: () => string,
  // パスプレビューで開いたディレクトリ（セッションの cwd の外も指す）へアップロードする時のセッション。
  getOpenPathSessionId?: () => string,
}) {
  const auth = useAuthStore();
  const { withWorkspace } = useWorkspace();
  const { apiGet, apiPost, wsEndpoint } = useApi();
  const { downloadWorkspaceFile, deleteWorkspaceFile } = useWorkspaceFile({ getTerminalSessionId });
  const { confirm } = useConfirm();
  const { prompt } = usePrompt();
  const toast = useToast();

  async function renameFile(src: string, dest: string, afterPath?: string) {
    const text = t("files.renamed", { name: basename(dest) });
    const sessionId = getTerminalSessionId();
    if (sessionId) {
      const { ok } = await apiPost(terminalSessionRenamePath(sessionId), { src, dest }, { errorMessage: t("files.rename") });
      if (!ok) return;
      toast.success(text);
      await navigateToPath(afterPath ?? getCurrentPath());
      return;
    }
    await withWorkspace(async (workspace) => {
      const { ok } = await apiPost(wsEndpoint(workspace, "rename"), { src, dest }, { errorMessage: t("files.rename") });
      if (!ok) return;
      emit("files:opDone", { wsName: workspace, text });
      await navigateToPath(afterPath ?? getCurrentPath());
    });
  }

  async function downloadFile(filePath: string) {
    await downloadWorkspaceFile(filePath);
  }

  // 開いているファイル／ブラウズ中ディレクトリはどちらも getCurrentPath() がフルパスを持つ。
  // Rename と Move は同じ renameFile API のため、フルパスを編集できる1操作に統合している。
  async function moveCurrentPath() {
    const filePath = getCurrentPath();
    if (!filePath) return;
    const destPath = await prompt({
      title: t("files.move"),
      message: t("files.enterDestination"),
      initialValue: filePath,
      placeholder: filePath,
    });
    if (!destPath || destPath === filePath) return;
    await renameFile(filePath, destPath, dirname(filePath));
  }

  async function createDirectory() {
    const name = (await prompt({ title: t("files.newFolder"), message: t("files.enterFolderName"), placeholder: t("files.folderNamePlaceholder") }))?.trim();
    if (!name) return;
    const dir = getCurrentPath();
    const path = joinEntryPath(dir, name);
    const options = { errorMessage: t("files.createFolderFailed") };
    const text = t("files.created", { name });
    const openPathSessionId = getOpenPathSessionId();
    const sessionId = openPathSessionId || getTerminalSessionId();
    if (sessionId) {
      const endpoint = openPathSessionId ? terminalSessionOpenPathMkdir(sessionId) : terminalSessionMkdirPath(sessionId);
      const { ok } = await apiPost(endpoint, { path }, options);
      if (!ok) return;
      toast.success(text);
      await navigateToPath(dir);
      return;
    }
    await withWorkspace(async (workspace) => {
      const { ok } = await apiPost(wsEndpoint(workspace, "mkdir"), { path }, options);
      if (!ok) return;
      emit("files:opDone", { wsName: workspace, text });
      await navigateToPath(dir);
    });
  }

  async function deleteCurrentPath() {
    const filePath = getCurrentPath();
    if (!filePath) return;
    const fileName = basename(filePath);
    if (!await confirmIrreversible(confirm, t("files.deleteConfirm", { name: fileName }))) return;
    const ok = await deleteWorkspaceFile(filePath, { errorMessage: t("common.deleteFailed") });
    if (ok) await navigateToPath(dirname(filePath));
  }

  const normalizedName = (f: File) => (f.name || "").normalize("NFC");

  async function fetchExistingNames(target: UploadTarget, uploadPath: string) {
    const listing = await getWithRetry(apiGet, target.listingPath(uploadPath));
    const names = new Set<string>();
    if (listing.ok && listing.data?.entries) {
      for (const e of listing.data.entries) names.add(e.name);
    }
    return names;
  }

  async function resolveUploadTargets(files: File[], existing: Set<string>) {
    const all = Array.from(files);
    const conflicts = all.filter((f) => existing.has(normalizedName(f)));
    if (conflicts.length === 0) return { targets: all, overwrite: false, skippedCount: 0 };

    const names = conflicts.map(normalizedName);
    const list = names.slice(0, 5).join(", ") + (names.length > 5 ? `, ${t("files.andMore", { count: names.length - 5 })}` : "");
    const overwrite = (await confirm(t("files.overwriteConfirm", { list }))) === true;
    if (overwrite) return { targets: all, overwrite: true, skippedCount: 0 };
    return {
      targets: all.filter((f) => !existing.has(normalizedName(f))),
      overwrite: false,
      skippedCount: conflicts.length,
    };
  }

  /** 成功時は null、失敗時は理由（サーバの detail、無ければ HTTP ステータス）を返す。 */
  async function uploadOne(target: UploadTarget, uploadPath: string, file: File, overwrite: boolean): Promise<string | null> {
    const tooLarge = uploadTooLargeReason(file.size);
    if (tooLarge) return tooLarge;
    const formData = new FormData();
    formData.append("path", uploadPath);
    formData.append("file", file);
    if (overwrite) formData.append("overwrite", "true");
    const pendingKey = file.size >= LARGE_UPLOAD_WARN_BYTES ? `upload:${uploadPath}/${file.name}` : null;
    if (pendingKey) toast.showPending(t("files.uploading", { name: file.name, size: formatSize(file.size) }), pendingKey);
    try {
      const res = await auth.apiFetch(target.uploadEndpoint, { method: "POST", body: formData });
      if (!res) return t("files.unauthorized");
      if (res.ok) return null;
      const body = await res.json().catch(() => null);
      return body?.detail || `HTTP ${res.status}`;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    } finally {
      if (pendingKey) toast.dismiss(pendingKey);
    }
  }

  function emitUploadResult(target: UploadTarget, successCount: number, failures: UploadFailure[], skippedCount: number) {
    if (successCount > 0) target.reportSuccess(successCount);
    if (failures.length > 0) toast.error(formatUploadFailures(failures));
    if (skippedCount > 0) toast.error(t("files.skipped", { count: skippedCount }));
  }

  // entries: { file: File, relativePath: string }[]。フォルダのドロップ時は relativePath に階層（例: "src/app.js"）が入る。
  // サブディレクトリ内のファイルは上書き確認の対象にせずアップロードする（衝突チェックは直下ファイルのみ）。
  async function uploadDroppedFiles(entries: DroppedEntry[]) {
    if (entries.length === 0) return;
    const openPathSessionId = getOpenPathSessionId();
    if (openPathSessionId) {
      await uploadToTarget({
        uploadEndpoint: terminalSessionOpenPathUploadPath(openPathSessionId),
        listingPath: (dir) => terminalSessionOpenPath(openPathSessionId, dir),
        reportSuccess: (count) => toast.success(t("files.uploaded", { count })),
      }, entries);
      return;
    }
    const sessionId = getTerminalSessionId();
    if (sessionId) {
      await uploadToTarget({
        uploadEndpoint: terminalSessionUploadPath(sessionId),
        listingPath: (dir) => terminalSessionFilesPath(sessionId, dir),
        reportSuccess: (count) => toast.success(t("files.uploaded", { count })),
      }, entries);
      return;
    }
    await withWorkspace((workspace) => uploadToTarget({
      uploadEndpoint: wsEndpoint(workspace, "upload"),
      listingPath: (dir) => workspaceFilesPath(workspace, dir),
      reportSuccess: (count) => emit("files:opDone", { wsName: workspace, text: t("files.uploaded", { count }) }),
    }, entries));
  }

  async function uploadToTarget(target: UploadTarget, entries: DroppedEntry[]) {
    const uploadPath = getUploadDirPath();
    const flatEntries = entries.filter((e) => !splitRelativePath(e.relativePath).dir);
    const nestedEntries = entries.filter((e) => splitRelativePath(e.relativePath).dir);

    const existing = flatEntries.length > 0 ? await fetchExistingNames(target, uploadPath) : new Set<string>();
    const { targets, overwrite, skippedCount } = flatEntries.length > 0
      ? await resolveUploadTargets(flatEntries.map((e) => e.file), existing)
      : { targets: [], overwrite: false, skippedCount: 0 };

    let successCount = 0;
    const failures: UploadFailure[] = [];
    const uploaded: { name: string, size: number }[] = [];
    for (const file of targets) {
      const reason = await uploadOne(target, uploadPath, file, overwrite);
      if (reason === null) {
        successCount += 1;
        uploaded.push({ name: file.name, size: file.size });
      } else failures.push({ name: file.name, reason });
    }
    for (const entry of nestedEntries) {
      const { dir } = splitRelativePath(entry.relativePath);
      const targetDir = resolveUploadTargetDir(uploadPath, dir);
      const reason = await uploadOne(target, targetDir, entry.file, false);
      if (reason === null) {
        successCount += 1;
        uploaded.push({ name: entry.relativePath, size: entry.file.size });
      } else failures.push({ name: entry.relativePath, reason });
    }

    emitUploadResult(target, successCount, failures, skippedCount);
    const largeWarning = formatLargeUploadWarning(uploaded);
    if (largeWarning) toast.warning(largeWarning);
    await navigateToPath(uploadPath);
  }

  function getUploadDirPath() {
    const cur = getCurrentPath();
    if (!getFileContent()) {
      return cur || "";
    }
    return dirname(cur);
  }

  return {
    downloadFile,
    moveCurrentPath, deleteCurrentPath, createDirectory,
    uploadDroppedFiles,
  };
}

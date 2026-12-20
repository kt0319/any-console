<template>
  <BaseDialog class="path-preview-overlay" :visible="!!path" :z-index="DIALOG_Z_INDEX_TOP" @dismiss="close">
    <div
      class="path-preview-dialog dialog-box"
      :class="{ 'path-preview-dialog-image': isImage, 'path-preview-drop-active': isDropActive }"
      :data-drop-label="t('files.dropToUpload')"
      role="dialog"
      aria-modal="true"
      :aria-label="dialogTitle"
      @dragenter="onDragEnter"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDropFiles"
    >
      <DialogCloseButton @close="close" />
      <div class="dialog-title dialog-title-closable path-preview-title" @click="close">{{ dialogTitle }}</div>
      <DialogCopyField :value="path" :label="t('common.pathLabel')" />
      <div class="path-preview-body" :class="{ 'path-preview-body-image': isImage }">
        <ul v-if="directory" class="path-preview-entries">
          <FileItem label=".." data-type="dir" :icon-html="renderFileIcon({ type: 'dir' })" @click="openPath(parentPath)" />
          <FileItem
            v-for="entry in directory.entries"
            :key="entry.name"
            :label="entry.name"
            :data-type="entry.type"
            :icon-html="renderFileIcon(entry)"
            :size-text="entrySizeText(entry)"
            :mtime-text="formatRelativeTime(entry.mtime)"
            @click="openPath(childPath(entry.name))"
          />
        </ul>
        <FileTextViewer v-else-if="fileContent" :fileContent="fileContent" :fileName="path" allow-table v-model:zoom="imageZoom" />
        <div v-else class="path-preview-loading">{{ t("common.loading") }}</div>
      </div>
      <div class="dialog-buttons path-preview-buttons">
        <div v-if="isImage" class="path-preview-zoom">
          <button
            type="button"
            class="icon-btn-square"
            :aria-label="t('files.zoomOut')"
            :data-tooltip="t('files.zoomOut')"
            :disabled="imageZoom <= IMAGE_ZOOM_MIN"
            @click="imageZoom = stepZoom(imageZoom, -1)"
          ><span class="mdi mdi-minus"></span></button>
          <button
            type="button"
            class="path-preview-zoom-label"
            :aria-label="t('files.resetZoom')"
            :data-tooltip="t('files.resetZoom')"
            :disabled="imageZoom === 1"
            @click="imageZoom = 1"
          >{{ zoomLabel }}</button>
          <button
            type="button"
            class="icon-btn-square"
            :aria-label="t('files.zoomIn')"
            :data-tooltip="t('files.zoomIn')"
            :disabled="imageZoom >= IMAGE_ZOOM_MAX"
            @click="imageZoom = stepZoom(imageZoom, 1)"
          ><span class="mdi mdi-plus"></span></button>
        </div>
        <TerminalLinkSwitcher :value="requestedLink" />
        <button v-if="filesPath" type="button" class="dialog-btn path-preview-open-files" :aria-label="t('files.openInFiles')" :data-tooltip="t('files.openInFiles')" @click="openInFiles">
          <span class="mdi mdi-folder-open-outline" aria-hidden="true"></span>
        </button>
        <button v-if="directory" type="button" class="dialog-btn path-preview-new-folder" :aria-label="t('files.newFolder')" :data-tooltip="t('files.newFolder')" @click="createDirectory">
          <span class="mdi mdi-folder-plus-outline" aria-hidden="true"></span>
        </button>
        <button v-if="!directory" type="button" class="dialog-btn dialog-btn-ok path-preview-download" :aria-label="t('files.download')" :data-tooltip="t('files.download')" :disabled="!fileContent" @click="download">
          <span class="mdi mdi-download" aria-hidden="true"></span>
        </button>
      </div>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { DIALOG_Z_INDEX_TOP, IMAGE_ZOOM_MAX, IMAGE_ZOOM_MIN } from "../utils/constants.ts";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import BaseDialog from "./BaseDialog.vue";
import DialogCloseButton from "./DialogCloseButton.vue";
import DialogCopyField from "./DialogCopyField.vue";
import FileTextViewer from "./FileTextViewer.vue";
import FileItem from "./FileItem.vue";
import TerminalLinkSwitcher from "./TerminalLinkSwitcher.vue";
import { useTerminalLinkNav } from "../composables/useTerminalLinkNav.ts";
import { usePrompt } from "../composables/usePrompt.ts";
import { useToast } from "../composables/useToast.ts";
import { renderFileIcon } from "../utils/file-icon.ts";
import { entrySizeText } from "../utils/file-browser.ts";
import { formatRelativeTime } from "../utils/format.ts";
import { useApi } from "../composables/useApi.ts";
import { useBusListener } from "../composables/useBusListener.ts";
import { useWorkspaceFile } from "../composables/useWorkspaceFile.ts";
import { useFileActions } from "../composables/useFileActions.ts";
import { useFileDragDrop } from "../composables/useFileDragDrop.ts";
import { stepZoom } from "../utils/pinch-zoom.ts";
import { useTerminalStore } from "../stores/terminal.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { emit } from "../app-bridge.ts";
import { terminalSessionOpenPath, terminalSessionOpenPathDownload, terminalSessionOpenPathMkdir } from "../utils/endpoints.ts";
import { imageSourceOf, withMediaUrl } from "../utils/media-preview.ts";

const { apiGet, apiPost } = useApi();
const { prompt } = usePrompt();
const toast = useToast();
const { downloadTerminalOpenedPath } = useWorkspaceFile();
const terminalStore = useTerminalStore();
const workspaceStore = useWorkspaceStore();
const path = ref("");
const requestedLink = ref("");
const filesPath = ref<{ workspace: string, path: string, directory: boolean } | null>(null);
// 切り替え対象がある間は Files へ移らず、このダイアログでプレビューする。
let stayInPreview = false;
const linkNav = useTerminalLinkNav();
const sessionId = ref("");
const fileContent = ref<Record<string, any> | null>(null);
const directory = ref<{ entries: { name: string, type: "file" | "dir", size?: number, count?: number, mtime?: number }[] } | null>(null);
const imageZoom = ref(1);
const zoomLabel = computed(() => `${Math.round(imageZoom.value * 100)}%`);
const isDirectory = computed(() => !!directory.value);
const dialogTitle = computed(() => (isDirectory.value ? t("files.previewDirectory") : t("files.previewFile")));
const parentPath = computed(() => path.value.replace(/\/[^/]*\/?$/, "") || "/");
const isImage = computed(() => !!imageSourceOf(fileContent.value));

const { uploadDroppedFiles } = useFileActions({
  getCurrentPath: () => path.value,
  getFileContent: () => fileContent.value,
  navigateToPath: openPath,
  getOpenPathSessionId: () => sessionId.value,
});
const { isDropActive, onDragEnter, onDragOver, onDragLeave, onDropFiles, setupWindowListeners, cleanupWindowListeners } = useFileDragDrop({
  uploadFn: (entries) => (directory.value ? uploadDroppedFiles(entries) : undefined),
  isDiffMode: () => false,
});

function download() {
  return downloadTerminalOpenedPath(sessionId.value, path.value);
}

function childPath(name: string) {
  return `${path.value.replace(/\/$/, "")}/${name}`;
}

async function createDirectory() {
  const name = (await prompt({ title: t("files.newFolder"), message: t("files.enterFolderName"), placeholder: t("files.folderNamePlaceholder") }))?.trim();
  const dir = path.value;
  if (!name || !dir) return;
  const { ok } = await apiPost(terminalSessionOpenPathMkdir(sessionId.value), { path: childPath(name) }, { errorMessage: t("files.createFolderFailed") });
  if (!ok) return;
  toast.success(t("files.created", { name }));
  await openPath(dir);
}

function openInFiles() {
  const target = filesPath.value;
  if (!target) return;
  close();
  workspaceStore.selectedWorkspace = target.workspace;
  emit("git:openFileModal", target.directory
    ? { pane: "files", dirPath: target.path }
    : { pane: "files", filePath: target.path });
}

function close() {
  stayInPreview = false;
  filesPath.value = null;
  path.value = "";
  fileContent.value = null;
  directory.value = null;
  imageZoom.value = 1;
}

async function openPath(requested: string) {
  path.value = requested;
  fileContent.value = null;
  directory.value = null;
  filesPath.value = null;
  imageZoom.value = 1;
  const { ok, data } = await apiGet(terminalSessionOpenPath(sessionId.value, requested), { errorMessage: t("files.openPathFailed", { path: requested }) });
  if (path.value !== requested) return;
  if (!ok) {
    close();
    return;
  }
  const workspace = terminalStore.openTabs.find((t) => t.sessionId === sessionId.value)?.workspace;
  if (workspace && data?.workspace_path) {
    await linkNav.ready();
    if (path.value !== requested) return;
    stayInPreview ||= linkNav.count.value > 1 && linkNav.currentValue.value === requestedLink.value;
    filesPath.value = { workspace, path: data.workspace_path, directory: !!data.directory };
    if (!stayInPreview) {
      openInFiles();
      return;
    }
  }
  if (data?.directory) {
    path.value = data.path;
    directory.value = data;
    return;
  }
  fileContent.value = withMediaUrl(data, terminalSessionOpenPathDownload(sessionId.value, requested));
}

// プレビューはバーに重ならないので、バーを操作したら閉じる。pointerup にするのは、
// キーボードバーのキーは click が出ず、タブバーのスクロールでは pointercancel になって閉じないため。
function closeOnBarPointerUp(e: PointerEvent) {
  if (path.value && (e.target as Element).closest(".tab-bar, .active-tab-title, .keyboard-bar")) close();
}
onMounted(() => {
  document.addEventListener("pointerup", closeOnBarPointerUp, true);
  setupWindowListeners();
});
onBeforeUnmount(() => {
  document.removeEventListener("pointerup", closeOnBarPointerUp, true);
  cleanupWindowListeners();
});

useBusListener("terminal:path", ({ path: requested, sessionId: requestedSessionId }) => {
  sessionId.value = requestedSessionId;
  requestedLink.value = requested;
  return openPath(requested);
});

// 切り替えで URL 側へ移る時は閉じる。
useBusListener("terminal:url", () => close());
</script>

<style scoped>
.path-preview-title {
  cursor: pointer;
}

.path-preview-download,
.path-preview-open-files,
.path-preview-new-folder {
  margin-left: auto;
}

.path-preview-open-files ~ .path-preview-download,
.path-preview-open-files ~ .path-preview-new-folder,
.link-switcher ~ .dialog-btn {
  margin-left: 0;
}

/* ズーム・切り替え・操作ボタンをスマホ幅でも1行に収める */
.path-preview-buttons {
  gap: 6px;
  align-items: center;
}

.path-preview-buttons .dialog-btn {
  flex-shrink: 0;
  width: 36px;
  min-width: 36px;
  min-height: 36px;
  padding: 0;
  justify-content: center;
}

/* タイトルバー・タブバー・キーボードバーに重ねないよう、.content-area 内に収める */
.path-preview-overlay.dialog-overlay {
  position: absolute;
  padding: 8px;
  container-type: size;
}

.path-preview-dialog {
  --path-preview-chrome-height: 190px;
  width: 100%;
  max-height: 100%;
  box-sizing: border-box;
}

.path-preview-dialog.path-preview-drop-active::after {
  content: attr(data-drop-label);
  position: absolute;
  inset: 12px;
  border: 2px dashed var(--accent);
  border-radius: var(--radius);
  background: color-mix(in srgb, var(--success) 8%, transparent);
  color: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 16px;
  pointer-events: none;
  z-index: 2;
}

.path-preview-zoom {
  display: flex;
  align-items: center;
  gap: 4px;
}

.path-preview-zoom .icon-btn-square:disabled {
  opacity: 0.4;
}

.path-preview-zoom-label {
  flex-shrink: 0;
  min-width: 44px;
  min-height: 36px;
  padding: 0 4px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.path-preview-zoom-label:disabled {
  opacity: 0.4;
  cursor: default;
}

.path-preview-body {
  flex: 0 1 auto;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  padding: 6px;
}

/* 画像は枠・背景・余白をなくし、画面いっぱいに表示する */
.path-preview-dialog-image {
  padding: 6px;
  gap: 6px;
}

.path-preview-dialog-image .dialog-title {
  padding: 13px 38px 0 8px;
  margin-bottom: 8px;
}

.path-preview-body-image {
  display: flex;
  overflow: hidden;
  border: none;
  background: transparent;
  padding: 0;
}

/* ダイアログの高さが内容で決まるため、画像の上限はパス行とボタン行を除いた画面高さで与える */
.path-preview-body-image :deep(.file-content-image-wrap) {
  padding: 0;
  max-height: calc(100cqh - var(--path-preview-chrome-height));
}

/* 縦中央寄せは align-items:center ではなく auto マージンで行う（center だと拡大して枠より
   高くなった画像の上側が、スクロールで届かない領域にはみ出す） */
.path-preview-body-image :deep(.file-content-image) {
  margin: auto;
  max-height: calc(100cqh - var(--path-preview-chrome-height));
  border: none;
  border-radius: 0;
  background: transparent;
}

.path-preview-body-image :deep(.file-content-image.file-content-image-zoomed) {
  max-width: none;
  max-height: none;
}

.path-preview-entries {
  list-style: none;
  margin: 0;
  padding: 0;
}

.path-preview-loading {
  color: var(--text-muted);
  font-size: 13px;
  padding: 8px;
}
</style>

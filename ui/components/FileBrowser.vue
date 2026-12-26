<template>
  <div
    class="file-browser"
    :class="{ 'file-browser-drop-active': isDropActive }"
    :data-drop-label="t('files.dropToUpload')"
    @dragenter="onDragEnter"
    @dragover="onDragOver"
    @dragleave="onDragLeave"
    @drop="onDropFiles"
  >
    <div class="file-browser-header">
      <button class="file-browser-crumb" @click="onCrumbClick('')">{{ rootLabel }}</button>
      <template v-for="(seg, i) in displayPathSegments" :key="i">
        <span class="file-browser-crumb-sep">/</span>
        <button
          v-if="props.diffFile || i < displayPathSegments.length - 1"
          class="file-browser-crumb"
          :class="{ 'file-browser-crumb-current-action': props.diffFile && i === displayPathSegments.length - 1 }"
          @click="onCrumbClick(displayPathSegments.slice(0, i + 1).join('/'))"
        >{{ seg }}</button>
        <span v-else class="file-browser-crumb-current">{{ seg }}</span>
      </template>
      <span v-if="props.diffFile" class="file-browser-crumb-badge">{{ t("files.diffBadge") }}</span>
      <span v-if="showHistory" class="file-browser-crumb-badge">{{ t("files.historyBadge") }}</span>
      <span ref="actionsEl" class="file-browser-header-actions" :style="fadeStyle" @scroll="updateScrollFade">
        <input v-if="!props.diffFile && !fileContent && !showHistory" ref="uploadInputEl" type="file" multiple class="file-browser-upload-input" @change="onUploadInputChange">
        <button
          v-for="action in headerActions"
          :key="action.ariaLabel"
          type="button"
          class="file-browser-header-btn"
          :class="{ 'file-browser-header-btn-delete': action.danger }"
          :aria-label="action.ariaLabel"
          :data-tooltip="action.tooltip || action.ariaLabel"
          @click="action.onClick"
        ><span class="mdi" :class="action.icon" aria-hidden="true"></span> {{ action.label }}</button>
      </span>
    </div>

    <template v-if="diffFile">
      <div v-if="diffNewFileContent" class="diff-viewer-pane">
        <FileTextViewer :fileContent="diffNewFileContent" :fileName="diffFile" />
      </div>
      <div v-else class="diff-viewer-pane">
        <div class="diff-content" v-html="diffHtml"></div>
      </div>
    </template>

    <template v-else>
      <div :class="{ 'file-content-message': isFileBrowserLoading, 'loading-dots': isFileBrowserLoading }" role="status" aria-live="polite">{{ isFileBrowserLoading ? t("common.loadingDots") : "" }}</div>
      <div :class="{ 'file-content-message': fileBrowserError }" role="alert">{{ fileBrowserError }}</div>

      <template v-if="!isFileBrowserLoading && !fileBrowserError">
        <FileHistoryPane v-if="showHistory" :filePath="currentPath" />

        <template v-else-if="!fileContent">
          <ul class="file-browser-list">
            <FileItem
              v-if="currentPath"
              label=".."
              data-type="dir"
              :icon-html="renderFileIcon({ type: 'dir' })"
              @click="navigateToPath(dirname(currentPath))"
            />
            <template v-for="entry in visibleEntries" :key="entry.name">
              <FileItem
                :gitignored="entry.gitignored"
                :data-type="entry.type"
                :label="entry.name"
                :icon-html="renderFileIcon(entry)"
                :size-text="entrySizeText(entry)"
                :mtime-text="formatRelativeTime(entry.mtime)"
                @click="onEntryClick(entry)"
              />
            </template>
          </ul>
          <div v-if="entries.length === 0" class="file-content-message">{{ t("files.noFiles") }}</div>
        </template>

        <FileTextViewer v-else :fileContent="fileContent" :fileName="currentPath" allow-table />
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, ref, toRef, watch, onMounted, onBeforeUnmount, type ComputedRef } from "vue";
import FileTextViewer from "./FileTextViewer.vue";
import FileHistoryPane from "./FileHistoryPane.vue";
import FileItem from "./FileItem.vue";
import { dirname } from "../utils/path.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useFileDragDrop } from "../composables/useFileDragDrop.ts";
import { useFileActions } from "../composables/useFileActions.ts";
import { useEditorIntegration } from "../composables/useEditorIntegration.ts";
import { useFileDiff } from "../composables/useFileDiff.ts";
import { useFileBrowserNav } from "../composables/useFileBrowserNav.ts";
import { useFileBrowserCrumbs } from "../composables/useFileBrowserCrumbs.ts";
import { useFileEntryMenu } from "../composables/useFileEntryMenu.ts";
import { useDiffFileHeaderActions } from "../composables/useDiffFileHeaderActions.ts";
import { useShowGitignored } from "../composables/useShowGitignored.ts";
import { useScrollFade } from "../composables/useScrollFade.ts";
import { storeToRefs } from "pinia";
import { useLayoutStore } from "../stores/layout.ts";
import { renderFileIcon } from "../utils/file-icon.ts";
import { formatRelativeTime } from "../utils/format.ts";
import { entrySizeText } from "../utils/file-browser.ts";

const workspaceStore = useWorkspaceStore();

const props = defineProps({
  diffFile: { type: String, default: "" },
  diffMessage: { type: String, default: "" },
  diffIsWorkingTree: { type: Boolean, default: false },
  diffCommitHash: { type: String, default: "" },
  rootLabel: { type: String, default: "" },
  terminalSessionId: { type: String, default: "" },
});

interface FileEntry {
  name: string;
  type: "file" | "dir";
  gitignored?: boolean;
  mtime?: number;
  [key: string]: any;
}

const {
  currentPath, entries, fileContent,
  isLoading: isFileBrowserLoading, errorMessage: fileBrowserError, showHistory,
  navigateToPath, openFile, toggleHistory,
} = useFileBrowserNav({ getTerminalSessionId: () => props.terminalSessionId });
const uploadInputEl = ref<HTMLInputElement | null>(null);
const actionsEl = ref<HTMLElement | null>(null);
const { fadeStyle, updateScrollFade } = useScrollFade(actionsEl);
const { showGitignored } = useShowGitignored(toRef(workspaceStore, "selectedWorkspace"));

const {
  downloadFile,
  moveCurrentPath, deleteCurrentPath, createDirectory,
  uploadDroppedFiles,
} = useFileActions({
  getCurrentPath: () => currentPath.value,
  getFileContent: () => fileContent.value,
  navigateToPath: (path) => navigateToPath(path),
  getTerminalSessionId: () => props.terminalSessionId,
});

const {
  editorUrlTemplate, fetchEditorSettings,
  openInEditor,
} = useEditorIntegration();

// vscode:// 等はモバイルでは開けないためボタンを出さない（useEditorIntegration.openInEditor参照）。
const { isTabBarAtBottom: isMobile } = storeToRefs(useLayoutStore());
const showEditorButton = computed(() => !!editorUrlTemplate.value && !isMobile.value);

const {
  diffHtml, diffNewFileContent,
} = useFileDiff({
  getDiffFile: () => props.diffFile,
  getDiffMessage: () => props.diffMessage,
  getDiffCommitHash: () => props.diffCommitHash,
});

const {
  githubUrl: diffGitHubUrl, openGitHub: openDiffFileGitHub, openEditor: openDiffFileInEditor,
  browseToFolder: browseToDiffFolder,
  discard: discardDiffFile, deleteFile: deleteDiffFile,
} = useDiffFileHeaderActions({
  filePath: computed(() => props.diffFile),
  isWorkingTree: computed(() => props.diffIsWorkingTree),
  commitHash: computed(() => props.diffCommitHash),
  editorUrlTemplate,
  openInEditor,
});

const {
  isDropActive,
  onDragEnter, onDragOver, onDragLeave, onDropFiles,
  onUploadInputChange,
  setupWindowListeners, cleanupWindowListeners,
} = useFileDragDrop({
  uploadFn: (files) => uploadDroppedFiles(files),
  isDiffMode: () => !!props.diffFile,
});

const visibleEntries = computed<FileEntry[]>(() => {
  const all = entries.value as FileEntry[];
  if (showGitignored.value) return all;
  return all.filter((e) => !e.gitignored);
});
const rootLabel = computed(() => props.rootLabel || workspaceStore.selectedWorkspace || t("files.root"));

const {
  displayPathSegments: rawDisplayPathSegments, onCrumbClick,
} = useFileBrowserCrumbs({
  getDiffFile: () => props.diffFile,
  currentPath, fileContent,
  navigateToPath, openFile,
});
const displayPathSegments = rawDisplayPathSegments as ComputedRef<string[]>;

const {
  openDirInEditor,
  openFileGitHubUrl, openCurrentFileGitHub, openCurrentFileInEditor,
  onEntryClick,
} = useFileEntryMenu({
  currentPath, entries, fileContent,
  navigateToPath, openFile,
  editorUrlTemplate, openInEditor,
});

// 表示モードごとに重複するヘッダーボタンを配列化して v-for で描画する。
interface HeaderAction {
  icon: string;
  label: string;
  ariaLabel: string;
  tooltip?: string;
  danger?: boolean;
  onClick: () => void | Promise<void>;
}

const editorAction = (onClick: () => void | Promise<void>): HeaderAction => ({ icon: "mdi-file-edit-outline", label: t("files.editor"), ariaLabel: t("files.openInEditor"), onClick });
const githubAction = (onClick: () => void | Promise<void>): HeaderAction => ({ icon: "mdi-github", label: "GitHub", ariaLabel: "GitHub", onClick });
const moveAction = (): HeaderAction => ({ icon: "mdi-file-move-outline", label: t("files.move"), ariaLabel: t("files.moveLabel"), onClick: moveCurrentPath });
const deleteAction = (onClick: () => void | Promise<void>): HeaderAction => ({ icon: "mdi-delete-outline", label: t("common.delete"), ariaLabel: t("common.delete"), danger: true, onClick });

const headerActions = computed<HeaderAction[]>(() => {
  if (props.diffFile) {
    return [
      { icon: "mdi-folder-open-outline", label: t("files.showInFiles"), ariaLabel: t("files.showInFiles"), onClick: browseToDiffFolder },
      ...(showEditorButton.value ? [editorAction(openDiffFileInEditor)] : []),
      ...(diffGitHubUrl.value ? [githubAction(openDiffFileGitHub)] : []),
      ...(props.diffIsWorkingTree
        ? [
            { icon: "mdi-undo", label: t("files.discard"), ariaLabel: t("files.discard"), danger: true, onClick: discardDiffFile },
            deleteAction(deleteDiffFile),
          ]
        : []),
    ];
  }
  if (fileContent.value || showHistory.value) {
    return [
      {
        icon: showHistory.value ? "mdi-file-document-outline" : "mdi-history",
        label: showHistory.value ? t("files.showFile") : t("files.history"),
        ariaLabel: showHistory.value ? t("files.showFile") : t("files.showHistory"),
        onClick: toggleHistory,
      },
      ...(showEditorButton.value ? [editorAction(openCurrentFileInEditor)] : []),
      { icon: "mdi-download", label: t("files.download"), ariaLabel: t("files.download"), onClick: () => downloadFile(currentPath.value) },
      ...(openFileGitHubUrl.value ? [githubAction(openCurrentFileGitHub)] : []),
      moveAction(),
      deleteAction(deleteCurrentPath),
    ];
  }
  return [
    {
      icon: showGitignored.value ? "mdi-eye-outline" : "mdi-eye-off-outline",
      label: showGitignored.value ? t("files.hideIgnored") : t("files.showIgnored"),
      ariaLabel: showGitignored.value ? t("files.hideIgnoredLabel") : t("files.showIgnoredLabel"),
      onClick: () => { showGitignored.value = !showGitignored.value; },
    },
    ...(showEditorButton.value ? [editorAction(openDirInEditor)] : []),
    { icon: "mdi-folder-plus-outline", label: t("files.newFolder"), ariaLabel: t("files.newFolder"), onClick: createDirectory },
    { icon: "mdi-upload", label: t("files.upload"), ariaLabel: t("files.uploadFiles"), onClick: () => uploadInputEl.value?.click() },
    { icon: "mdi-download", label: t("files.download"), ariaLabel: t("files.downloadFolder"), tooltip: t("files.downloadFolderTooltip"), onClick: () => downloadFile(currentPath.value) },
    ...(currentPath.value
      ? [
          moveAction(),
          deleteAction(deleteCurrentPath),
        ]
      : []),
  ];
});

onMounted(() => {
  setupWindowListeners();
  fetchEditorSettings();
});

onBeforeUnmount(() => {
  cleanupWindowListeners();
});

const fileBrowserEmit = defineEmits(["state"]);

watch(
  [currentPath, fileContent, showHistory],
  () => {
    fileBrowserEmit("state", {
      atRoot: !currentPath.value,
      fileOpen: !!(fileContent.value || showHistory.value),
    });
  },
  { immediate: true },
);

// 親フォルダを一覧に読み込んでからファイルを開く（パンくずで親へ戻れるようにするため）。
async function openFileAt(path: string) {
  await navigateToPath(dirname(path));
  currentPath.value = path;
  await openFile(path);
}

defineExpose({ load: () => navigateToPath(""), navigateToPath, openFileAt });
</script>

<style scoped>
.file-browser {
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 0;
  background: transparent;
  font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  font-size: 13px;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.file-browser-header {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px 8px 4px;
  font-size: 12px;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.file-browser.file-browser-drop-active::after {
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

.file-browser-crumb {
  background: none;
  border: none;
  color: var(--accent);
  font-size: 12px;
  padding: 1px 3px;
  cursor: pointer;
  font-family: inherit;
}

.file-browser-crumb-sep {
  color: var(--text-muted);
}

.file-browser-crumb-current {
  color: var(--text-primary);
  padding: 1px 3px;
}

.file-browser-crumb-current-action {
  display: inline-flex;
  align-items: center;
  padding: 1px 3px;
  border: none;
  background: transparent;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
}

.file-browser-upload-input {
  display: none;
}

.file-browser-header-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-muted);
  font-size: 12px;
  padding: 4px 10px;
  cursor: pointer;
  line-height: 1;
  flex-shrink: 0;
  white-space: nowrap;
}

.file-browser-header-btn .mdi {
  font-size: 16px;
}

.file-browser-header-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  flex-shrink: 0;
}

@media (max-width: 768px) {
  .file-browser-header-actions {
    flex-basis: 100%;
    margin-left: 0;
    margin-top: 4px;
    flex-wrap: nowrap;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
  }

  .file-browser-header-actions::-webkit-scrollbar {
    display: none;
  }
}

.file-browser-header-btn-delete {
  color: var(--error);
  border-color: var(--error);
}


.file-browser-crumb-badge {
  margin-left: 4px;
  display: inline-flex;
  align-items: center;
  min-height: 16px;
  padding: 0 6px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  color: var(--text-muted);
  font-size: 9px;
  line-height: 1.2;
  white-space: nowrap;
}

.file-browser-list {
  list-style: none;
  margin: 0;
  padding: 0;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  -webkit-overflow-scrolling: touch;
}


.diff-viewer-pane {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

.diff-content {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow: auto;
  min-width: 0;
  background: transparent;
  padding: 12px;
  min-height: 100px;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  font-size: 11px;
  line-height: 1.5;
}

</style>

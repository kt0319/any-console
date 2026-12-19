<template>
  <div class="file-viewer">
    <div v-if="imageSource" class="file-content-image-box">
      <div
        ref="imageWrapEl"
        class="file-content-image-wrap"
        @touchstart="onImageTouchStart"
        @touchmove="onImageTouchMove"
        @wheel="onImageWheel"
      >
        <img
          :src="imageSource"
          class="file-content-image"
          :class="{ 'file-content-image-zoomed': zoom !== 1 }"
          :style="zoom !== 1 ? { width: `${zoom * 100}%` } : undefined"
          @click="toggleZoom"
        />
      </div>
    </div>
    <div v-else-if="fileContent.audio && fileContent.data_url" class="file-content-audio-box">
      <audio :src="fileContent.data_url" class="file-content-audio" controls preload="metadata" :aria-label="fileName || t('files.audioPreview')"></audio>
    </div>
    <div v-else-if="fileContent.video && fileContent.media_url" class="file-content-video-box">
      <video :src="fileContent.media_url" class="file-content-video" controls playsinline preload="metadata" :aria-label="fileName || t('files.videoPreview')"></video>
    </div>
    <div v-else-if="fileContent.binary" class="file-content-message">{{ t("files.binary", { size: formatSize(fileContent.size) }) }}</div>
    <div v-else-if="fileContent.too_large" class="file-content-message">{{ t("files.tooLarge", { size: formatSize(fileContent.size) }) }}</div>
    <div v-else-if="showTable && table" class="csv-viewer">
      <div class="csv-toolbar">
        <button type="button" class="csv-mode-btn" :class="{ active: tableMode }" :aria-pressed="tableMode" @click="tableMode = true">{{ t("files.csvTable") }}</button>
        <button type="button" class="csv-mode-btn" :class="{ active: !tableMode }" :aria-pressed="!tableMode" @click="tableMode = false">{{ t("files.csvRaw") }}</button>
        <span v-if="table.truncated" class="csv-note">{{ t("files.csvTruncated", { count: CSV_TABLE_MAX_ROWS }) }}</span>
      </div>
      <div v-if="tableMode" class="csv-scroll">
        <table class="csv-table">
          <thead>
            <tr><th v-for="(cell, c) in table.rows[0]" :key="c" :class="{ 'csv-num': numeric[c] }">{{ cell }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="(row, r) in table.rows.slice(1)" :key="r">
              <td v-for="(cell, c) in row" :key="c" :class="{ 'csv-num': numeric[c] }">{{ cell }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <pre v-else ref="codeEl" class="file-content-viewer"><table class="line-table"><tr v-for="(line, i) in highlightedLines" :key="i"><td class="line-num">{{ i + 1 }}</td><td class="line-content" v-html="line"></td></tr></table></pre>
    </div>
    <pre v-else ref="codeEl" class="file-content-viewer"><table class="line-table"><tr v-for="(line, i) in highlightedLines" :key="i"><td class="line-num">{{ i + 1 }}</td><td class="line-content" v-html="line"></td></tr></table></pre>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, nextTick, ref, watch } from "vue";
import { imageSourceOf } from "../utils/media-preview.ts";
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import json from "highlight.js/lib/languages/json";
import yaml from "highlight.js/lib/languages/yaml";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import xml from "highlight.js/lib/languages/xml";
import markdown from "highlight.js/lib/languages/markdown";
import sql from "highlight.js/lib/languages/sql";
import ini from "highlight.js/lib/languages/ini";
import dockerfile from "highlight.js/lib/languages/dockerfile";

hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("python", python);
hljs.registerLanguage("json", json);
hljs.registerLanguage("yaml", yaml);
hljs.registerLanguage("bash", bash);
hljs.registerLanguage("css", css);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("markdown", markdown);
hljs.registerLanguage("sql", sql);
hljs.registerLanguage("ini", ini);
hljs.registerLanguage("dockerfile", dockerfile);
import { nextTapZoom, pinchDistance, pinchZoom, wheelZoom } from "../utils/pinch-zoom.ts";
import { escapeHtml } from "../utils/escape-html.ts";
import { formatSize } from "../utils/format.ts";
import { delimiterOfFileName, numericColumns, parseDelimited } from "../utils/csv-table.ts";
import { CSV_TABLE_MAX_ROWS } from "../utils/constants.ts";

const props = defineProps({
  fileContent: { type: Object, required: true },
  fileName: { type: String, default: "" },
  // 差分表示では行がずれるため、表にするのはファイルのプレビューだけ。
  allowTable: { type: Boolean, default: false },
});

const zoom = defineModel<number>("zoom", { default: 1 });

const imageWrapEl = ref<HTMLElement | null>(null);
let pinchStartZoom = 1;
let pinchStartDistance = 0;

// 拡大率の変更後も、指（カーソル）の下にあった画像上の点が動かないようスクロール位置を補正する。
async function applyZoom(next: number, focalX: number, focalY: number) {
  const wrap = imageWrapEl.value;
  if (!wrap || next === zoom.value) return;
  const ratioX = (wrap.scrollLeft + focalX) / wrap.scrollWidth;
  const ratioY = (wrap.scrollTop + focalY) / wrap.scrollHeight;
  zoom.value = next;
  await nextTick();
  wrap.scrollLeft = ratioX * wrap.scrollWidth - focalX;
  wrap.scrollTop = ratioY * wrap.scrollHeight - focalY;
}

function pinchFocal(wrap: HTMLElement, a: Touch, b: Touch) {
  const rect = wrap.getBoundingClientRect();
  return { x: (a.clientX + b.clientX) / 2 - rect.left, y: (a.clientY + b.clientY) / 2 - rect.top };
}

function onImageTouchStart(e: TouchEvent) {
  if (e.touches.length !== 2) return;
  pinchStartZoom = zoom.value;
  pinchStartDistance = pinchDistance(e.touches[0], e.touches[1]);
}

function onImageTouchMove(e: TouchEvent) {
  const wrap = imageWrapEl.value;
  if (!wrap || e.touches.length !== 2) return;
  e.preventDefault();
  const { x, y } = pinchFocal(wrap, e.touches[0], e.touches[1]);
  void applyZoom(pinchZoom(pinchStartZoom, pinchStartDistance, pinchDistance(e.touches[0], e.touches[1])), x, y);
}

function onImageWheel(e: WheelEvent) {
  const wrap = imageWrapEl.value;
  if (!wrap || !e.ctrlKey) return;
  e.preventDefault();
  const rect = wrap.getBoundingClientRect();
  void applyZoom(wheelZoom(zoom.value, e.deltaY), e.clientX - rect.left, e.clientY - rect.top);
}

function toggleZoom() {
  zoom.value = nextTapZoom(zoom.value);
}

const imageSource = computed(() => imageSourceOf(props.fileContent));

const tableMode = ref(true);
const delimiter = computed(() => (props.allowTable ? delimiterOfFileName(props.fileName) : null));
const table = computed(() => {
  const content = props.fileContent?.content;
  if (delimiter.value == null || content == null) return null;
  const parsed = parseDelimited(String(content), delimiter.value, CSV_TABLE_MAX_ROWS + 1);
  return parsed.rows.length > 0 ? parsed : null;
});
const showTable = computed(() => table.value != null);
const numeric = computed(() => (table.value ? numericColumns(table.value.rows) : []));

const codeEl = ref<HTMLElement | null>(null);
const highlightedLines = ref<string[]>([]);

function highlight() {
  const content = props.fileContent?.content;
  if (content == null) { highlightedLines.value = []; return; }
  const raw = String(content);
  if (!hljs) {
    highlightedLines.value = raw.split("\n").map(escapeHtml);
    return;
  }
  const ext = props.fileName.split(".").pop();
  const lang = ext && hljs.getLanguage(ext) ? ext : null;
  let html;
  if (lang) {
    html = hljs.highlight(raw, { language: lang }).value;
  } else {
    html = hljs.highlightAuto(raw).value;
  }
  highlightedLines.value = html.split("\n");
}

watch(() => props.fileContent, () => { zoom.value = 1; highlight(); }, { immediate: true });
</script>

<style scoped>
.file-viewer {
  display: flex;
  flex: 1;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
}

.file-content-viewer {
  display: block;
  flex: 1;
  min-height: 0;
  min-width: 0;
  margin: 0;
  font-family: "SF Mono", "Fira Code", "Cascadia Code", monospace;
  font-size: 11px;
  line-height: 1.5;
  background: transparent;
  color: var(--text-primary);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  overflow-y: auto;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
}

.csv-viewer {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
}

.csv-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 0 6px;
}

.csv-mode-btn {
  padding: 2px 10px;
  font-size: 11px;
  color: var(--text-muted);
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.csv-mode-btn.active {
  color: var(--text-primary);
  border-color: var(--text-muted);
}

.csv-note {
  font-size: 11px;
  color: var(--text-muted);
}

.csv-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
}

.csv-table {
  border-collapse: separate;
  border-spacing: 0;
  font-family: "SF Mono", "Fira Code", "Cascadia Code", monospace;
  font-size: 11px;
  line-height: 1.5;
}

.csv-table th,
.csv-table td {
  padding: 2px 10px;
  white-space: pre;
  text-align: left;
  border-bottom: 1px solid var(--border);
  border-right: 1px solid var(--border);
}

.csv-table th {
  position: sticky;
  top: 0;
  background: var(--bg-secondary);
  font-weight: 600;
}

.csv-table .csv-num {
  text-align: right;
}

.line-table {
  border-collapse: collapse;
  width: 100%;
}

.line-num {
  user-select: none;
  text-align: right;
  padding-right: 10px;
  color: var(--text-muted);
  opacity: 0.5;
  vertical-align: top;
  white-space: nowrap;
  width: 1px;
}

.line-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.file-content-image-box {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.file-content-audio-box {
  padding: 12px 0;
}

.file-content-audio {
  width: 100%;
}

.file-content-video-box {
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 12px 0;
  justify-content: center;
  align-items: flex-start;
}

.file-content-video {
  width: 100%;
  max-height: calc(100dvh - 200px);
}

.file-content-image-wrap {
  display: flex;
  flex: 1;
  min-height: 0;
  padding: 12px 0 0;
  overflow: auto;
  -webkit-overflow-scrolling: touch;
  touch-action: pan-x pan-y;
}

.file-content-image {
  margin: 0 auto;
  cursor: zoom-in;
  max-width: 100%;
  max-height: calc(100dvh - 200px);
  object-fit: contain;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
}


.file-content-image-zoomed {
  max-width: none;
  max-height: none;
  flex-shrink: 0;
  cursor: zoom-out;
}

.file-content-viewer :deep(code.hljs) {
  background: transparent;
  padding: 0;
}
</style>

<template>
  <div class="select-copy-pane">
    <div class="textarea-scroll-wrapper">
      <textarea
        ref="textareaEl"
        class="terminal-select-textarea"
        :value="displayText"
        readonly
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
      ></textarea>
    </div>
    <div class="format-options">
      <label class="format-option format-option-all"><input type="checkbox" v-model="allChecked"> {{ t("selectCopy.allFormats") }}</label>
      <label class="format-option"><input type="checkbox" v-model="format.stripLeading"> {{ t("selectCopy.stripLeading") }}</label>
      <label class="format-option"><input type="checkbox" v-model="format.joinWrapped"> {{ t("selectCopy.joinWrapped") }}</label>
      <label class="format-option"><input type="checkbox" v-model="format.breakLines"> {{ t("selectCopy.breakLines") }}</label>
      <label class="format-option"><input type="checkbox" v-model="format.tidy"> {{ t("selectCopy.tidy") }}</label>
    </div>
    <div class="copy-row">
      <button type="button" class="primary copy-full-btn" @mousedown.prevent @click="copySelection">
        <span class="mdi mdi-content-copy"></span> {{ t("files.copyText") }}
      </button>
      <button type="button" class="copy-full-btn" @mousedown.prevent @click="copyTrimmed(removeAllWhitespace)">
        <span class="mdi mdi-content-copy"></span> {{ t("files.copyWithTrim") }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, reactive, computed } from "vue";
import { useTerminalStore } from "../stores/terminal.ts";
import { getFullBufferLines } from "../utils/terminal-buffer-text.ts";
import { copyText } from "../utils/clipboard.ts";
import { applyFormat, removeAllWhitespace } from "../utils/auto-format.ts";
import { useToast } from "../composables/useToast.ts";

const FORMAT_KEYS = ["stripLeading", "joinWrapped", "breakLines", "tidy"] as const;

const terminalStore = useTerminalStore();
const toast = useToast();
const textareaEl = ref<HTMLTextAreaElement | null>(null);
const original = ref("");
const filledLines = ref<boolean[]>([]);

const format = reactive({ stripLeading: false, joinWrapped: false, breakLines: false, tidy: false });
const allChecked = computed({
  get: () => FORMAT_KEYS.every((k) => format[k]),
  set: (v) => { for (const k of FORMAT_KEYS) format[k] = v; },
});
const displayText = computed(() => applyFormat(original.value, format, filledLines.value));

function refresh() {
  const tab = terminalStore.activeTab;
  const lines = getFullBufferLines(tab?.term);
  original.value = lines.map((l) => l.text).join("\n");
  filledLines.value = lines.map((l) => l.filled);
}

defineExpose({ refresh });

// selectionchange は iOS Safari で発火が不安定なため、ボタンは常に有効にして押下時の選択有無を見る。
function currentSelection(): string {
  const el = textareaEl.value;
  if (!el || el.selectionStart === el.selectionEnd) return "";
  return el.value.slice(el.selectionStart, el.selectionEnd);
}

async function copyAndNotify(text: string) {
  const ok = await copyText(text);
  if (ok) toast.success(t("selectCopy.copied"));
  else toast.error(t("selectCopy.copyFailed"));
}

async function copySelection() {
  const target = currentSelection();
  if (!target) { toast.error(t("selectCopy.selectFirst")); return; }
  await copyAndNotify(target);
}

async function copyTrimmed(transform: (text: string) => string) {
  const target = currentSelection();
  if (!target) { toast.error(t("selectCopy.selectFirst")); return; }
  await copyAndNotify(transform(target));
}
</script>

<style scoped>
.select-copy-pane {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  padding: 8px;
  gap: 0;
}

.format-options {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  padding-top: 8px;
  flex-shrink: 0;
}

.copy-row {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.copy-full-btn {
  flex: 1;
  width: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.copy-full-btn .mdi {
  font-size: 18px;
}

.format-option {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  font-size: 13px;
  color: var(--text-muted);
  cursor: pointer;
  user-select: none;
}

.format-option-all {
  width: 100%;
  font-weight: 600;
}

.format-option input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: var(--accent, currentColor);
}

.textarea-scroll-wrapper {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius);
}

.terminal-select-textarea {
  width: 100%;
  height: 100%;
  resize: none;
  padding: 12px;
  background: var(--bg-primary);
  color: var(--text-primary);
  border: none;
  outline: none;
  font-family: "Hack Nerd Font", "SFMono-Regular", ui-monospace, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.4;
  white-space: pre-wrap;
  word-break: break-all;
  overflow-y: auto;
  -webkit-overflow-scrolling: touch;
  box-sizing: border-box;
  user-select: text;
  -webkit-user-select: text;
  -webkit-touch-callout: default;
}

.terminal-select-textarea::selection {
  background: var(--accent);
  color: var(--bg-primary);
}
</style>

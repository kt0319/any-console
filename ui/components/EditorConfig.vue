<template>
  <div class="modal-scroll-body">
    <div class="settings-section-label">{{ t("editor.preset") }}</div>
    <div class="editor-preset-row">
      <button
        v-for="preset in EDITOR_PRESETS"
        :key="preset.label"
        type="button"
        class="editor-preset-btn"
        :class="{ active: urlTemplate === preset.template }"
        @click="urlTemplate = preset.template"
      >{{ preset.label }}</button>
      <button
        type="button"
        class="editor-preset-btn editor-preset-clear"
        :class="{ active: urlTemplate === '' }"
        @click="urlTemplate = ''"
      >{{ t("editor.none") }}</button>
    </div>

    <div class="settings-section-label">{{ t("editor.urlTemplate") }}</div>
    <textarea
      ref="textareaRef"
      v-model="urlTemplate"
      class="editor-url-template-input"
      rows="2"
      placeholder="zed://ssh/{user}@{host}{workspace_path}"
    />

    <div class="editor-template-chips">
      <button
        v-for="v in TEMPLATE_VARS"
        :key="v"
        type="button"
        class="editor-template-chip"
        @click="insertVar(v)"
      >{{ v }}</button>
    </div>

    <div class="settings-section-label">{{ t("editor.preview") }}</div>
    <div class="editor-url-preview">{{ previewUrl }}</div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, computed, watch, onMounted } from "vue";
import { useApi } from "../composables/useApi.ts";
import { EP_SETTINGS_EDITOR, EP_SYSTEM_INFO } from "../utils/endpoints.ts";
import { EDITOR_CONFIG_DEBOUNCE_MS } from "../utils/constants.ts";
import { useModalView } from "../composables/useModalView.ts";

const { modalTitle } = useModalView();
modalTitle!.value = t("settings.editor");

const { apiGet, apiPut } = useApi();

const EDITOR_PRESETS = [
  { label: "Zed", template: "zed://ssh/{user}@{host}{workspace_path}" },
  { label: "VS Code", template: "vscode://vscode-remote/ssh-remote+{host}{workspace_path}" },
  { label: "Cursor", template: "cursor://vscode-remote/ssh-remote+{host}{workspace_path}" },
];
const TEMPLATE_VARS = ["{user}", "{host}", "{workspace}", "{workspace_path}"];

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const urlTemplate = ref("");
const editorUser = ref("");
const editorHost = ref("");

const previewUrl = computed(() => {
  const tmpl = urlTemplate.value.trim();
  if (!tmpl) return "(Editor button hidden)";
  return tmpl
    .replace(/\{user\}/g, editorUser.value || "user")
    .replace(/\{host\}/g, editorHost.value || "host")
    .replace(/\{workspace\}/g, "example-workspace")
    .replace(/\{workspace_path\}/g, "/home/user/example-workspace");
});

function insertVar(v: string) {
  const ta = textareaRef.value;
  if (!ta) return;
  const start = ta.selectionStart;
  const end = ta.selectionEnd;
  const before = urlTemplate.value.slice(0, start);
  const after = urlTemplate.value.slice(end);
  urlTemplate.value = before + v + after;
  const pos = start + v.length;
  ta.focus();
  requestAnimationFrame(() => ta.setSelectionRange(pos, pos));
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
watch(urlTemplate, (val) => {
  if (saveTimer != null) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const url_template = val.trim();
    await apiPut(EP_SETTINGS_EDITOR, { url_template });
  }, EDITOR_CONFIG_DEBOUNCE_MS);
});

async function loadEditorConfig() {
  try {
    const { ok, data } = await apiGet(EP_SYSTEM_INFO);
    if (ok) {
      if (data.user) editorUser.value = data.user;
      if (data.hostname) editorHost.value = data.hostname;
    }
  } catch {}
  try {
    const { ok, data } = await apiGet(EP_SETTINGS_EDITOR);
    if (ok) {
      urlTemplate.value = data.url_template || "";
    }
  } catch {}
}

onMounted(loadEditorConfig);
</script>

<style scoped>
.settings-section-label {
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 6px;
}

.editor-preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 12px;
}

.editor-preset-btn {
  padding: 6px 14px;
  font-size: 14px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-secondary);
  color: var(--text-primary);
  cursor: pointer;
}

.editor-preset-btn.active {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--on-accent);
}

.editor-url-template-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px;
  font-size: 14px;
  font-family: monospace;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--bg-primary);
  color: var(--text-primary);
  resize: vertical;
  margin-bottom: 8px;
}

.editor-template-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 12px;
}

.editor-template-chip {
  padding: 4px 10px;
  font-size: 12px;
  font-family: monospace;
  border: 1px solid var(--border);
  border-radius: 12px;
  background: var(--bg-secondary);
  color: var(--text-primary);
  cursor: pointer;
}

.editor-url-preview {
  padding: 8px;
  font-size: 13px;
  font-family: monospace;
  color: var(--text-muted);
  word-break: break-all;
}
</style>

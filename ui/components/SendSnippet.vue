<template>
  <div class="modal-scroll-body">
    <form class="snippet-add" @submit.prevent="onAdd">
      <input
        v-model="newCommand"
        class="snippet-input"
        type="text"
        :placeholder="t('send.addSnippetPlaceholder')"
      />
      <button type="submit" class="snippet-add-btn" :disabled="!newCommand.trim()" :aria-label="t('send.addSnippet')" :data-tooltip="t('send.addSnippet')">
        <span class="mdi mdi-plus"></span>
      </button>
    </form>

    <div class="snippet-list">
      <div v-for="(snippet, idx) in snippets" :key="idx" class="snippet-row">
        <button type="button" class="snippet-command" @click="onInsert(snippet.command)">{{ snippet.command }}</button>
        <button type="button" class="snippet-delete" @click="onDelete(idx)" :aria-label="t('send.deleteSnippet')" :data-tooltip="t('send.deleteSnippet')">
          <span class="mdi mdi-trash-can-outline"></span>
        </button>
      </div>
      <div v-if="snippets.length === 0" class="snippet-empty">{{ t("send.noSnippets") }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, computed } from "vue";
import { useInputStore } from "../stores/input.ts";
import { emit as bridgeEmit } from "../app-bridge.ts";
import { useEmbeddedPanel } from "../composables/useEmbeddedPanel.ts";
import { useSnippetPersist } from "../composables/useSnippetPersist.ts";

// embedded の意味・タイトル設定・閉じ方の切替えは useEmbeddedPanel.ts 参照（SendHistory.vue と共通）。
const props = defineProps({
  embedded: { type: Boolean, default: false },
});
const emit = defineEmits(["close"]);

const { closePanel } = useEmbeddedPanel({ embedded: props.embedded, title: t("send.snippetTitle"), emit });
const inputStore = useInputStore();
const { addSnippet, deleteSnippet } = useSnippetPersist();

// snippetsCache は追加順（先頭が一番最初に追加＝最初に使ったもの）。
// 使用しても並び替えない（addSnippet が末尾へ push するだけ）。
const snippets = computed(() => inputStore.snippetsCache ? [...inputStore.snippetsCache] : []);

const newCommand = ref("");

function onAdd() {
  const command = newCommand.value.trim();
  if (!command) return;
  addSnippet("", command);
  newCommand.value = "";
}

function onDelete(idx: number) {
  deleteSnippet(idx);
}

function onInsert(command: string) {
  bridgeEmit("keyboard:setDraft", { command });
  closePanel();
}
</script>

<style scoped>
.snippet-add {
  display: flex;
  gap: 8px;
  margin-bottom: 16px;
}

.snippet-input {
  flex: 1;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-primary);
  font-size: 14px;
  outline: none;
}

.snippet-add-btn {
  flex-shrink: 0;
  width: 36px;
  height: 36px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--accent);
  border-radius: var(--radius);
  background: transparent;
  color: var(--accent);
  cursor: pointer;
}

.snippet-add-btn:disabled {
  border-color: var(--line-soft);
  color: var(--line-soft);
  cursor: not-allowed;
}

/* 一覧（.snippet-list / -row / -command / -delete / -empty）の見た目は
   ui/styles/command-list.css（グローバル）で SendHistory.vue と共用する。 */
</style>

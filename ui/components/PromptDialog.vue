<template>
  <BaseDialog :visible="visible" :z-index="DIALOG_Z_INDEX_PROMPT" initial-focus="none" @dismiss="onCancel">
    <div class="prompt-dialog dialog-box" style="--dialog-width: 420px" role="dialog" aria-modal="true" :aria-label="title || t('prompt.inputDialog')">
      <DialogCloseButton @close="onCancel" />
      <div v-if="title" class="dialog-title dialog-title-closable">{{ title }}</div>
      <p v-if="message" class="prompt-message" :class="{ 'dialog-title-closable': !title }">{{ message }}</p>
      <input
        ref="inputEl"
        v-model="value"
        class="form-input prompt-input"
        :type="inputType"
        :aria-label="title || message || t('prompt.input')"
        :placeholder="placeholder"
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck="false"
        @keydown.enter="(e) => runUnlessComposing(e, onSubmit)"
        @keydown.esc="(e) => runUnlessComposing(e, onCancel)"
      />
      <div class="dialog-buttons">
        <button class="dialog-btn dialog-btn-ok" :disabled="value.length === 0" @click="onSubmit">{{ confirmLabel }}</button>
      </div>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { DIALOG_Z_INDEX_PROMPT } from "../utils/constants.ts";
import { ref, watch, nextTick } from "vue";
import BaseDialog from "./BaseDialog.vue";
import DialogCloseButton from "./DialogCloseButton.vue";
import { usePrompt } from "../composables/usePrompt.ts";
import { runUnlessComposing } from "../utils/keyboard-event.ts";

const {
  visible,
  title,
  message,
  value,
  placeholder,
  confirmLabel,
  inputType,
  selectOnOpen,
  onSubmit,
  onCancel,
} = usePrompt();

const inputEl = ref<HTMLInputElement | null>(null);

// 入力ダイアログは端末種別に関わらず入力欄へ直接フォーカスする
watch(visible, async (nextVisible) => {
  if (!nextVisible) return;
  await nextTick();
  inputEl.value?.focus();
  if (selectOnOpen.value) inputEl.value?.select?.();
});
</script>

<style scoped>
.prompt-message {
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 0;
}

.prompt-input {
  min-height: 40px;
  font-size: 14px;
}
</style>

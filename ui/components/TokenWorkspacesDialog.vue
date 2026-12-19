<template>
  <BaseDialog :visible="open" initial-focus="none" @dismiss="open = false">
    <div class="token-workspaces-dialog dialog-box" style="--dialog-width: 360px" role="dialog" aria-modal="true" :aria-label="t('tokenWorkspaces.label')">
      <DialogCloseButton @close="open = false" />
      <div class="dialog-title dialog-title-closable">{{ t("tokenWorkspaces.title") }}</div>
      <div class="settings-note">{{ t("tokenWorkspaces.hint") }}</div>
      <input
        v-if="names.length > SEARCH_MIN_COUNT"
        v-model="query"
        class="form-input"
        type="text"
        :aria-label="t('tokenWorkspaces.filterLabel')"
        :placeholder="t('tokenWorkspaces.filterPlaceholder')"
        autocomplete="off"
      />
      <div class="token-workspaces-list">
        <label v-for="name in visibleNames" :key="name" class="form-check-label">
          <input v-model="selected" type="checkbox" :value="name" /> {{ name }}
        </label>
        <div v-if="!visibleNames.length" class="token-workspaces-empty">{{ t("tokenWorkspaces.noMatch") }}</div>
      </div>
      <div class="token-workspaces-buttons">
        <button type="button" class="dialog-btn" :disabled="!selected.length" @click="selected = []">{{ t("common.clear") }}</button>
        <span class="token-workspaces-spacer"></span>
        <button type="button" class="dialog-btn dialog-btn-ok" @click="open = false">{{ t("common.done") }}</button>
      </div>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, ref, watch } from "vue";
import BaseDialog from "./BaseDialog.vue";
import DialogCloseButton from "./DialogCloseButton.vue";

// 件数が少ないうちは絞り込み欄が邪魔になるため、多いときだけ出す。
const SEARCH_MIN_COUNT = 8;

const props = defineProps({
  names: { type: Array as () => string[], required: true },
});

const open = defineModel<boolean>("open", { default: false });
const selected = defineModel<string[]>({ default: () => [] });
const query = ref("");

const visibleNames = computed(() => {
  const q = query.value.trim().toLowerCase();
  return q ? props.names.filter((n) => n.toLowerCase().includes(q)) : props.names;
});

watch(open, (isOpen) => {
  if (isOpen) query.value = "";
});
</script>

<style scoped>
.token-workspaces-dialog {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.token-workspaces-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 50vh;
  overflow-y: auto;
}

.token-workspaces-empty {
  font-size: 13px;
  color: var(--text-muted);
}

.token-workspaces-buttons {
  display: flex;
  gap: 8px;
  align-items: center;
}

.token-workspaces-spacer {
  flex: 1;
}
</style>

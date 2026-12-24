<template>
  <div class="ws-icon-field">
    <div class="ws-icon-field-modes" role="radiogroup" :aria-label="t('workspaceIcon.label')">
      <label v-for="option in MODES" :key="option" class="ws-icon-field-mode">
        <input type="radio" :name="groupName" :value="option" :checked="mode === option" @change="onModeChange(option)" />
        {{ t(option === "letters" ? "workspaceIcon.letters" : "workspaceIcon.icon") }}
      </label>
    </div>
    <button type="button" class="icon-select-btn" @click="emit('pick', mode)">
      <span class="icon-select-preview">
        <span v-html="renderIconStr(preview, color, 18)"></span>
        <span class="icon-select-label">{{ t(mode === "letters" ? "workspaceIcon.editLetters" : "workspaceIcon.editIcon") }}</span>
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import { t } from "../utils/i18n.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { effectiveWorkspaceIcon, type WorkspaceIconKind } from "../utils/letter-icon.ts";

const MODES: WorkspaceIconKind[] = ["letters", "icon"];

const props = defineProps({
  icon: { type: String, default: "" },
  text: { type: String, default: "" },
  letters: { type: Boolean, default: false },
  color: { type: String, default: "" },
  name: { type: String, default: "" },
});

const emit = defineEmits<{
  pick: [kind: WorkspaceIconKind],
  change: [letters: boolean],
}>();

const groupName = useId();
const mode = computed<WorkspaceIconKind>(() => (props.letters || !props.icon ? "letters" : "icon"));
const preview = computed(() => (!props.name && mode.value === "letters" ? "mdi-console" : effectiveWorkspaceIcon(props)));

function onModeChange(next: WorkspaceIconKind) {
  if (next === "letters") emit("change", true);
  else if (props.icon) emit("change", false);
  else emit("pick", "icon");
}
</script>

<style scoped>
.ws-icon-field {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 8px;
}

.ws-icon-field-modes {
  display: flex;
  gap: 16px;
}

.ws-icon-field-mode {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}

.icon-select-preview :deep(.mdi) {
  font-size: 18px;
  vertical-align: middle;
}

.icon-select-preview :deep(.favicon-icon) {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
}
</style>

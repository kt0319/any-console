<template>
  <BaseDialog :visible="visible" :z-index="DIALOG_Z_INDEX_RAISED" @dismiss="close">
    <div class="commit-dialog dialog-box" role="dialog" aria-modal="true" :aria-label="t('git.commit')">
      <DialogCloseButton :disabled="submitting" @close="close" />
      <div class="dialog-title dialog-title-closable">{{ t("git.commit") }}</div>
      <textarea
        v-model="commitMessage"
        class="form-input commit-dialog-textarea"
        :placeholder="t('git.commitMessagePlaceholder')"
        rows="5"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
      ></textarea>
      <div v-if="error" class="form-error">{{ error }}</div>
      <div class="dialog-buttons">
        <button type="button" class="dialog-btn dialog-btn-ok" :disabled="!commitMessage.trim() || submitting" @click="submit">{{ t("git.commit") }}</button>
      </div>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref } from "vue";
import BaseDialog from "./BaseDialog.vue";
import DialogCloseButton from "./DialogCloseButton.vue";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { useApi } from "../composables/useApi.ts";
import { buildActionResult } from "../utils/git-remote.ts";
import { emit } from "../app-bridge.ts";
import { DIALOG_Z_INDEX_RAISED } from "../utils/constants.ts";
import { extractApiError } from "../utils/api-error.ts";

const { apiCommand, wsEndpoint } = useApi();
const workspaceStore = useWorkspaceStore();

const visible = ref(false);
const commitMessage = ref("");
const error = ref("");
const submitting = ref(false);

function open() {
  error.value = "";
  visible.value = true;
}

function close() {
  if (submitting.value) return;
  visible.value = false;
}

async function submit() {
  const msg = commitMessage.value.trim();
  if (!msg || submitting.value) return;

  const workspace = workspaceStore.selectedWorkspace;
  if (!workspace) {
    error.value = t("git.noWorkspace");
    return;
  }

  submitting.value = true;
  error.value = "";

  try {
    const { ok, data } = await apiCommand(wsEndpoint(workspace, "commit"), { message: msg });
    if (ok) {
      emit("git:actionResult", { wsName: workspace, result: buildActionResult(t("git.committed"), msg.split("\n")[0]) });
      commitMessage.value = "";
      visible.value = false;
      emit("git:historyInvalidated");
    } else {
      error.value = extractApiError(data, t("git.commitFailed"));
    }
  } catch (e) {
    error.value = e.message;
  } finally {
    submitting.value = false;
  }
}

defineExpose({ open });
</script>

<style scoped>
.commit-dialog-textarea {
  width: 100%;
  box-sizing: border-box;
  resize: none;
  font-family: inherit;
  line-height: 1.4;
}

.form-error {
  color: var(--error);
  font-size: 12px;
}
</style>

<template>
  <BaseDialog :visible="!!terminalUrl" :z-index="DIALOG_Z_INDEX_TOP" @dismiss="terminalUrl = ''">
    <div class="dialog-box" style="--dialog-width: 480px" role="dialog" aria-modal="true" :aria-label="title">
      <DialogCloseButton @close="terminalUrl = ''" />
      <div class="dialog-title dialog-title-closable">{{ title }}</div>
      <DialogCopyField :value="terminalUrl" label="URL" />
      <div class="dialog-buttons url-action-buttons">
        <TerminalLinkSwitcher :value="terminalUrl" />
        <button class="dialog-btn dialog-btn-ok" @click="doUrlOpen">
          <span class="mdi mdi-open-in-new"></span>Open
        </button>
      </div>
    </div>
  </BaseDialog>
</template>

<script setup lang="ts">
import { DIALOG_Z_INDEX_TOP } from "../utils/constants.ts";
import { ref } from "vue";
import BaseDialog from "./BaseDialog.vue";
import DialogCloseButton from "./DialogCloseButton.vue";
import DialogCopyField from "./DialogCopyField.vue";
import TerminalLinkSwitcher from "./TerminalLinkSwitcher.vue";
import { useBusListener } from "../composables/useBusListener.ts";
import { openExternal } from "../utils/open-external.ts";

const DEFAULT_TITLE = "Open URL";
const terminalUrl = ref("");
const title = ref(DEFAULT_TITLE);

function doUrlOpen() {
  openExternal(terminalUrl.value);
  terminalUrl.value = "";
}

// 切り替えでパス側へ移る時は閉じる。
useBusListener("terminal:path", () => {
  terminalUrl.value = "";
});

useBusListener("terminal:url", ({ uri, title: requestedTitle }) => {
  terminalUrl.value = uri;
  title.value = requestedTitle ?? DEFAULT_TITLE;
});
</script>

<style scoped>
.url-action-buttons {
  align-items: center;
}
</style>

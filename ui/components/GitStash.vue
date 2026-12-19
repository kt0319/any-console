<template>
  <div class="git-stash-pane-wrapper pane-fill">
    <div class="modal-scroll-body" ref="stashListEl">
      <div v-if="isStashListLoading" class="text-muted-center loading-dots">{{ t("common.loadingDots") }}</div>
      <div v-else-if="stashEntries.length === 0" class="text-muted-center">{{ t("stash.noEntries") }}</div>
      <div v-for="entry in stashEntries" :key="entry.ref" class="stash-entry">
        <div class="stash-entry-info">
          <span class="stash-entry-ref">{{ entry.ref }}</span>
          <span class="stash-entry-msg">{{ entry.message }}</span>
          <span v-if="entry.time" class="stash-entry-time">{{ entry.time }}</span>
        </div>
        <div class="stash-entry-actions">
          <button type="button" class="commit-action-item" :disabled="popping" @click="stashPop(entry)">{{ t("stash.pop") }}</button>
          <button type="button" class="commit-action-item commit-action-danger" :disabled="popping" @click="stashDrop(entry)">{{ t("stash.drop") }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref } from "vue";
import { useApi } from "../composables/useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { confirmIrreversible } from "../utils/confirm-irreversible.ts";
import { useWorkspace } from "../composables/useWorkspace.ts";
import { emit as bridgeEmit } from "../app-bridge.ts";
import { setStashCache, invalidateStashCache, type StashEntry } from "../composables/useStashCache.ts";

const emit = defineEmits(["count"]);
const { apiGet, apiCommand, wsEndpoint } = useApi();
const { confirm } = useConfirm();
const { withWorkspace } = useWorkspace();

const stashEntries = ref<StashEntry[]>([]);
const isStashListLoading = ref(false);
const stashListEl = ref<HTMLElement | null>(null);
// Pop中は一覧がズレる（popしたエントリが消える）ため、連打での多重popや
// 入れ替わり後の誤ったエントリへのDropを防ぐためPop/Drop両方をブロックする。
const popping = ref(false);

async function loadStashList() {
  await withWorkspace(async (workspace) => {
    isStashListLoading.value = true;
    try {
      const { ok, data } = await getWithRetry(apiGet, wsEndpoint(workspace, "stash-list"));
      if (!ok) return;
      const result = data.entries || [];
      stashEntries.value = result;
      setStashCache(workspace, result);
      emit("count", result.length);
    } catch (e) {
      console.error("stash list load failed:", e);
    } finally {
      isStashListLoading.value = false;
    }
  });
}

async function stashPop(entry: StashEntry) {
  if (popping.value) return;
  popping.value = true;
  try {
    await withWorkspace(async (workspace) => {
      const { ok } = await apiCommand(wsEndpoint(workspace, "stash-pop-ref"), { stash_ref: entry.ref }, { errorMessage: t("stash.popFailed") });
      if (!ok) return;
      invalidateStashCache(workspace);
      await loadStashList();
      bridgeEmit("git:historyInvalidated");
    });
  } finally {
    popping.value = false;
  }
}

async function stashDrop(entry: StashEntry) {
  if (!await confirmIrreversible(confirm, t("stash.dropConfirm", { ref: entry.ref }))) return;
  await withWorkspace(async (workspace) => {
    const { ok } = await apiCommand(wsEndpoint(workspace, "stash-drop"), { stash_ref: entry.ref }, { errorMessage: t("stash.dropFailed") });
    if (!ok) return;
    invalidateStashCache(workspace);
    await loadStashList();
  });
}

defineExpose({ load: loadStashList });
</script>

<style scoped>

.stash-entry {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  font-size: 12px;
}

.stash-entry:last-child {
  border-bottom: none;
}

.stash-entry-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.stash-entry-ref {
  color: var(--warning);
  font-weight: 600;
  font-size: 11px;
}

.stash-entry-msg {
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.stash-entry-time {
  color: var(--text-muted);
  font-size: 11px;
}

.stash-entry-actions {
  display: flex;
  gap: 4px;
  flex-shrink: 0;
}

</style>

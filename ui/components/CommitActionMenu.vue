<template>
  <span ref="actionsEl" class="file-browser-header-actions" :style="fadeStyle" @scroll="updateScrollFade">
    <button type="button" class="file-browser-header-btn" :aria-label="t('commitMenu.copyHash')" :data-tooltip="t('commitMenu.copyHash')" @click="$emit('copy-hash')"><span class="mdi mdi-content-copy" aria-hidden="true"></span> {{ t("commitMenu.copyHash") }}</button>
    <button type="button" class="file-browser-header-btn" aria-label="Cherry-pick" data-tooltip="Cherry-pick" @click="$emit('exec', { action: 'cherry-pick' })"><span class="mdi mdi-content-duplicate" aria-hidden="true"></span> Cherry-pick</button>
    <button type="button" class="file-browser-header-btn" aria-label="Revert" data-tooltip="Revert" @click="$emit('exec', { action: 'revert' })"><span class="mdi mdi-undo" aria-hidden="true"></span> Revert</button>
    <button type="button" class="file-browser-header-btn" :aria-label="t('commitMenu.createBranch')" :data-tooltip="t('commitMenu.createBranch')" @click="$emit('exec', { action: 'branch' })"><span class="mdi mdi-source-branch-plus" aria-hidden="true"></span> Branch</button>
    <button
      v-for="b in branches"
      :key="'merge-' + b"
      type="button"
      class="file-browser-header-btn"
      :aria-label="t('commitMenu.merge', { branch: b })"
      :data-tooltip="t('commitMenu.merge', { branch: b })"
      @click="$emit('exec', { action: 'merge', branch: b })"
    ><span class="mdi mdi-source-merge" aria-hidden="true"></span> {{ t("commitMenu.mergeLabel") }} <span class="file-browser-header-btn-branch">{{ b }}</span></button>
    <button
      v-for="b in branches"
      :key="'rebase-' + b"
      type="button"
      class="file-browser-header-btn"
      :aria-label="t('commitMenu.rebaseOnto', { branch: b })"
      :data-tooltip="t('commitMenu.rebaseOnto', { branch: b })"
      @click="$emit('exec', { action: 'rebase', branch: b })"
    ><span class="mdi mdi-source-branch-sync" aria-hidden="true"></span> {{ t("commitMenu.rebaseOntoLabel") }} <span class="file-browser-header-btn-branch">{{ b }}</span></button>
    <button type="button" class="file-browser-header-btn" :aria-label="t('commitMenu.reset')" :data-tooltip="t('commitMenu.resetTooltip')" @click="$emit('exec', { action: 'reset' })"><span class="mdi mdi-restore" aria-hidden="true"></span> {{ t("commitMenu.reset") }}</button>
  </span>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, type PropType } from "vue";
import { useScrollFade } from "../composables/useScrollFade.ts";

defineProps({
  branches: { type: Array as PropType<string[]>, default: () => [] },
});

defineEmits(["exec", "copy-hash"]);

const actionsEl = ref<HTMLElement | null>(null);
const { fadeStyle, updateScrollFade } = useScrollFade(actionsEl);
</script>

<style scoped>
.file-browser-header-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
  flex-wrap: wrap;
}

@media (max-width: 768px) {
  .file-browser-header-actions {
    width: 100%;
    margin-top: 4px;
    flex-wrap: nowrap;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
  }

  .file-browser-header-actions::-webkit-scrollbar {
    display: none;
  }
}

.file-browser-header-btn {
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-muted);
  font-size: 12px;
  padding: 4px 10px;
  cursor: pointer;
  line-height: 1;
  flex-shrink: 0;
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}

.file-browser-header-btn .mdi {
  font-size: 16px;
}

/* origin/feature/xxx のような長いブランチ名でボタンが間延びしないよう、
   ブランチ名部分だけ省略表示する（全体はaria-label/data-tooltipで確認可）。 */
.file-browser-header-btn-branch {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: inline-block;
  vertical-align: bottom;
}

@media (hover: hover) and (pointer: fine) {
  .file-browser-header-btn:hover {
    background: var(--bg-hover);
  }
}
</style>

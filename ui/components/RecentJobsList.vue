<template>
  <div class="recent-jobs-list">
    <button
      v-for="recent in visibleRecentJobs"
      :key="recent.key"
      type="button"
      class="recent-jobs-item hover-bg"
      :class="{ 'is-detached-tab': recent.jobDetached }"
      @click="onItemClick(recent)"
    >
      <span class="recent-jobs-item-icons">
        <span v-if="recent.wsIcon" v-html="renderIconStr(recent.wsIcon, recent.wsIconColor, 16)"></span>
      </span>
      <span class="recent-jobs-item-label">
        <span class="recent-jobs-item-ws">{{ recent.workspace }}</span>
        <span v-if="recent.jobLabel || recent.jobName" class="recent-jobs-item-sep">|</span>
        <span class="recent-jobs-item-name">{{ recent.jobLabel || recent.jobName }}</span>
      </span>
      <span
        v-if="!editMode && showPinToggle"
        class="recent-jobs-item-pin hover-bg-text"
        :class="{ pinned: recent.pinned }"
        role="button"
        tabindex="0"
        :aria-label="recent.pinned ? t('recentJobs.unpin') : t('recentJobs.pin')"
        :data-tooltip="recent.pinned ? t('recentJobs.unpin') : t('recentJobs.pin')"
        @click.stop="togglePin(recent.key)"
        @keydown.enter.space.stop.prevent="togglePin(recent.key)"
      ><span class="mdi" :class="recent.pinned ? 'mdi-pin' : 'mdi-pin-outline'"></span></span>
      <span
        v-else-if="editMode"
        class="recent-jobs-item-pin recent-jobs-item-delete hover-bg-text"
        role="button"
        tabindex="0"
        :aria-label="t('recentJobs.removeRecent')"
        :data-tooltip="t('recentJobs.removeRecent')"
        @click.stop="removeRecent(recent)"
        @keydown.enter.space.stop.prevent="removeRecent(recent)"
      ><span class="mdi mdi-delete-outline"></span></span>
    </button>
    <button
      v-if="hasMoreRecentJobs"
      type="button"
      class="recent-jobs-more list-outline-btn"
      @click="showMore"
    >
      <span class="mdi mdi-chevron-down"></span>
      {{ t("recentJobs.more") }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { computed, ref } from "vue";
import { useRecentJobs } from "../composables/useRecentJobs.ts";
import { useConfirm } from "../composables/useConfirm.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { RECENT_JOBS_MAX, RECENT_JOBS_PAGE_SIZE } from "../utils/constants.ts";

const props = defineProps({
  // "pinned": ピン留めのみ。"recent": 非ピン留めのみ（上限RECENT_JOBS_MAX件）。
  variant: { type: String, default: "recent" },
  editMode: { type: Boolean, default: false },
  showPinToggle: { type: Boolean, default: true },
  max: { type: Number, default: null },
});

const { recentJobs, runRecentJob, togglePin, removeRecentJob } = useRecentJobs();
const { confirm } = useConfirm();

// 編集モード中は削除アイコンのタップ位置ずれでジョブが起動しないよう、行クリックを無効にする。
function onItemClick(recent: (typeof recentJobs.value)[number]) {
  if (props.editMode) return;
  runRecentJob(recent);
}

async function removeRecent(recent: (typeof recentJobs.value)[number]) {
  const label = recent.jobLabel || recent.jobName;
  if (!await confirm(t("recentJobs.removeConfirm", { label: `${recent.workspace} | ${label}` }))) return;
  await removeRecentJob(recent.key);
}

// Recentは初期表示RECENT_JOBS_PAGE_SIZE件、「More」で同数ずつ追加表示する（Lessは設けない）。Pinnedはページングしない。
const visibleCount = ref(RECENT_JOBS_PAGE_SIZE);
const unpinnedRecentJobs = computed(() => recentJobs.value.filter((j) => !j.pinned).slice(0, RECENT_JOBS_MAX));
const hasMoreRecentJobs = computed(() => props.variant === "recent" && unpinnedRecentJobs.value.length > visibleCount.value);
const visibleRecentJobs = computed(() => {
  if (props.variant === "pinned") {
    const pinned = recentJobs.value.filter((j) => j.pinned);
    return props.max != null ? pinned.slice(0, props.max) : pinned;
  }
  return unpinnedRecentJobs.value.slice(0, visibleCount.value);
});
function showMore() {
  visibleCount.value += RECENT_JOBS_PAGE_SIZE;
}
</script>

<style scoped>
.recent-jobs-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
}

.recent-jobs-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 48px;
  padding: 8px 12px 4px 12px;
  background: transparent;
  border: none;
  border-radius: var(--radius);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  box-sizing: border-box;
}


.recent-jobs-item.is-detached-tab {
  opacity: 0.6;
}

.recent-jobs-item-icons {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  width: 20px;
  margin-right: 4px;
  justify-content: center;
}

.recent-jobs-item-label {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.recent-jobs-item-ws {
  color: var(--text-muted);
}

.recent-jobs-item-sep {
  color: var(--border);
  flex-shrink: 0;
}

.recent-jobs-item-name {
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
}

.recent-jobs-item-pin {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  margin-left: 4px;
  padding: 0;
  background: transparent;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-muted);
  font-size: 14px;
  cursor: pointer;
}

.recent-jobs-item-pin.pinned {
  color: var(--accent);
}

.recent-jobs-item-delete {
  color: var(--error);
  border-color: var(--error);
}

@media (hover: hover) and (pointer: fine) {
  .recent-jobs-item-delete:hover {
    background: var(--error-bg-20, color-mix(in srgb, var(--error) 15%, transparent));
  }
}
</style>

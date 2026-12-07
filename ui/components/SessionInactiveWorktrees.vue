<template>
  <li v-for="wt in worktrees" :key="wt.name" class="session-sidebar-li session-sidebar-li-pending session-group">
    <span class="session-sidebar-row1" @click="emit('open', wt)">
      <button type="button" class="session-sidebar-item">
        <SessionRowContent :item="{ label: worktreeBranchLabel(wt.worktree_branch || wt.branch), isWorktree: true, inGroup: true, dirty: wt.clean === false }" dim />
      </button>
    </span>
  </li>
</template>

<script setup lang="ts">
import type { PropType } from "vue";
import SessionRowContent from "./SessionRowContent.vue";
import { worktreeBranchLabel } from "../utils/worktree.ts";

defineProps({
  worktrees: { type: Array as PropType<Record<string, any>[]>, required: true },
});

const emit = defineEmits<{ open: [ws: Record<string, any>] }>();
</script>

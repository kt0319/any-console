<template>
  <div class="modal-scroll-body">
    <div class="settings-note sidebar-settings-device-note">
      <span class="mdi mdi-cellphone-cog" aria-hidden="true"></span>
      {{ t("sidebar.deviceOnly") }}
    </div>
    <div class="settings-item">
      <span class="settings-item-label">{{ t("sidebar.activeWorkspaces") }}</span>
      <span class="settings-note">{{ t("sidebar.activeWorkspacesNote", { minutes: ACTIVE_WORKSPACE_VISIBLE_MINUTES }) }}</span>
      <div class="sidebar-settings-workspaces">
        <label class="form-check-label">
          <input type="checkbox" :checked="prefs.activeWorkspaceNames === null" @change="setAll(($event.target as HTMLInputElement).checked)" /> {{ t("sidebar.allWorkspaces") }}
        </label>
        <label v-for="ws in baseWorkspaces" :key="ws.name" class="form-check-label sidebar-settings-workspace">
          <input type="checkbox" :checked="isTarget(ws.name)" @change="toggle(ws.name, ($event.target as HTMLInputElement).checked)" />
          <span v-html="renderIconStr(ws.icon || 'mdi-console', ws.icon_color, 18)"></span>
          {{ ws.name }}
        </label>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted } from "vue";
import { t } from "../utils/i18n.ts";
import { useModalView } from "../composables/useModalView.ts";
import { useSidebarPrefs } from "../composables/useSidebarPrefs.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { activeWorkspaceTargets, toggleActiveWorkspace } from "../utils/sidebar-prefs.ts";
import { renderIconStr } from "../utils/render-icon.ts";
import { ACTIVE_WORKSPACE_VISIBLE_MS } from "../utils/constants.ts";

const { modalTitle } = useModalView();
modalTitle!.value = t("settings.sidebar");

const prefs = useSidebarPrefs();
const workspaceStore = useWorkspaceStore();

const ACTIVE_WORKSPACE_VISIBLE_MINUTES = ACTIVE_WORKSPACE_VISIBLE_MS / 60_000;

const baseWorkspaces = computed(() => workspaceStore.allWorkspaces.filter((w) => !w.worktree));
const workspaceNames = computed<string[]>(() => baseWorkspaces.value.map((w) => w.name));

const targetNames = computed(() => new Set(activeWorkspaceTargets(prefs.value, workspaceNames.value)));

function isTarget(name: string): boolean {
  return targetNames.value.has(name);
}

function setAll(checked: boolean) {
  prefs.value = { activeWorkspaceNames: checked ? null : [] };
}

function toggle(name: string, checked: boolean) {
  prefs.value = toggleActiveWorkspace(prefs.value, workspaceNames.value, name, checked);
}

onMounted(() => {
  if (!workspaceStore.allWorkspaces.length) void workspaceStore.fetchWorkspaces();
});
</script>

<style scoped>
.sidebar-settings-device-note {
  display: flex;
  align-items: center;
  gap: 6px;
}

.sidebar-settings-workspaces {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}

.sidebar-settings-workspace {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 8px 8px 8px 20px;
  cursor: pointer;
}
</style>

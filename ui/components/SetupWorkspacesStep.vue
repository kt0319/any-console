<template>
  <div class="setup-step">
    <p class="setup-desc">{{ t("setupWizard.workspaces.description") }}</p>
    <div v-if="loading" class="text-muted-center loading-dots">{{ t("setupWizard.workspaces.scanning") }}</div>
    <template v-else>
      <div v-if="loadError" class="form-message error">{{ loadError }}</div>
      <p v-else-if="!repositories.length" class="setup-desc">{{ t("setupWizard.workspaces.empty") }}</p>
      <div v-else class="setup-options">
        <label
          v-for="repo in repositories"
          :key="repo.path"
          class="setup-option"
          :class="{ 'setup-option-disabled': repo.registered }"
        >
          <input v-if="repo.registered" type="checkbox" checked disabled />
          <input v-else v-model="selected" type="checkbox" :value="repo.path" />
          <span class="setup-option-copy">
            <span class="setup-option-name">{{ repo.name }}</span>
            <span class="setup-option-sub">{{ repo.path }}</span>
          </span>
          <span v-if="repo.registered" class="setup-option-sub">{{ t("workspaceAdd.registered") }}</span>
        </label>
      </div>
      <div class="setup-actions">
        <button type="button" class="setup-action" @click="emit('addPath', selected)">
          <span class="mdi mdi-plus"></span>
          {{ t("setupWizard.workspaces.addByPath") }}
        </button>
        <button type="button" class="setup-action" @click="load">
          <span class="mdi mdi-refresh"></span>
          {{ t("setupWizard.workspaces.rescan") }}
        </button>
      </div>
      <div v-if="skippedFolders" class="setup-note">
        <span class="mdi mdi-information-outline"></span>
        <span>{{ t("setupWizard.workspaces.skippedFolders", { folders: skippedFolders }) }}</span>
      </div>
      <p v-if="status.workspaces.registered" class="settings-note">
        {{ t("setupWizard.workspaces.registeredCount", { registered: status.workspaces.registered }) }}
      </p>
      <div v-if="saveError" class="form-message error">{{ saveError }}</div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { t } from "../utils/i18n.ts";
import { useApi } from "../composables/useApi.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";
import { extractApiError } from "../utils/api-error.ts";
import { EP_SETUP_REPOSITORIES, EP_SETUP_WORKSPACES } from "../utils/endpoints.ts";
import type { SetupStatus } from "../utils/setup-steps.ts";

const props = defineProps<{ status: SetupStatus, selectedPaths: string[] }>();
const emit = defineEmits<{ addPath: [paths: string[]], reload: [] }>();

const { apiGet, apiPost } = useApi();
const workspaceStore = useWorkspaceStore();

const loading = ref(true);
const loadError = ref("");
const saveError = ref("");
const repositories = ref<{ name: string, path: string, registered: boolean }[]>([]);
const skippedFolders = ref("");
const selected = ref([...props.selectedPaths]);

async function load() {
  loading.value = true;
  loadError.value = "";
  const { ok, data } = await apiGet(EP_SETUP_REPOSITORIES);
  loading.value = false;
  if (!ok) {
    loadError.value = extractApiError(data, t("setupWizard.workspaces.scanFailed"));
    return;
  }
  repositories.value = data.repositories;
  skippedFolders.value = data.skipped_folders.join(" / ");
  const selectable = new Set(repositories.value.filter((r) => !r.registered).map((r) => r.path));
  selected.value = selected.value.filter((path) => selectable.has(path));
}

async function save() {
  saveError.value = "";
  const { ok, data } = await apiPost(EP_SETUP_WORKSPACES, { paths: selected.value });
  if (!ok) {
    saveError.value = extractApiError(data, t("common.saveFailed"));
    return false;
  }
  await workspaceStore.fetchWorkspaces();
  return true;
}

onMounted(load);
defineExpose({ hasChanges: computed(() => selected.value.length > 0), save });
</script>

<template>
  <div class="setup-step">
    <div class="setup-note">
      <span class="mdi mdi-information-outline"></span>
      <span>{{ status.tailscale.serve_url ? t("setupWizard.phone.needsTailscale") : t("setupWizard.phone.sameNetwork") }}</span>
    </div>
    <div v-if="loading" class="text-muted-center loading-dots">{{ t("common.loadingDots") }}</div>
    <p v-else-if="!authRequired" class="setup-desc">{{ t("setupWizard.phone.authDisabled") }}</p>
    <PairDeviceConfig v-else class="setup-pair" />
  </div>
</template>

<script setup lang="ts">
import { onMounted, provide, ref } from "vue";
import { t } from "../utils/i18n.ts";
import { useApi } from "../composables/useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { EP_SETTINGS_AUTH } from "../utils/endpoints.ts";
import type { SetupStatus } from "../utils/setup-steps.ts";
import PairDeviceConfig from "./PairDeviceConfig.vue";

defineProps<{ status: SetupStatus }>();
const { apiGet } = useApi();

// PairDeviceConfig は設定の1画面として、題名を変え、完了すると前の画面へ戻る。ここでは部品として使うため効かせない。
provide("modalTitle", ref(""));
provide("popView", () => {});

const loading = ref(true);
const authRequired = ref(true);

onMounted(async () => {
  const { ok, data } = await getWithRetry(apiGet, EP_SETTINGS_AUTH);
  if (ok) authRequired.value = !!data.auth_required;
  loading.value = false;
});

defineExpose({ hasChanges: false, save: async () => true });
</script>

<style scoped>
.setup-pair {
  flex: none;
  overflow: visible;
}
</style>

<template>
  <div class="pair-screen fullscreen-center">
    <div class="pair-box">
      <h2>any-console</h2>
      <div class="pair-claim-status" v-if="claiming">
        <span class="mdi mdi-loading spin"></span>
        {{ t("login.signingIn") }}
      </div>
      <template v-else-if="errorMessage">
        <div class="pair-claim-status pair-claim-error">
          <span class="mdi mdi-alert-circle-outline"></span>
          {{ errorMessage }}
        </div>
        <button type="button" class="primary" @click="goToTokenLogin">{{ t("pair.enterTokenInstead") }}</button>
      </template>
      <div class="pair-claim-status pair-claim-success" v-else>
        <span class="mdi mdi-check-circle"></span>
        {{ t("pair.signedIn") }}
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from "../utils/i18n.ts";
import { ref, onMounted } from "vue";
import { useAuthStore } from "../stores/auth.ts";
import { homeUrlAfterPairing } from "../utils/pairing.ts";

const props = defineProps({
  pairingId: { type: String, required: true },
  pairingToken: { type: String, required: true },
});

const auth = useAuthStore();
const claiming = ref(true);
const errorMessage = ref("");

function goToTokenLogin() {
  // クエリ・/pair パスを消して通常のトークン入力ログインへ戻す。replaceなのは、hrefへの代入だと履歴に /pair/... が残りBackで消費済みリンクへ戻るため。
  window.location.replace("/");
}

onMounted(async () => {
  if (!props.pairingToken) {
    claiming.value = false;
    errorMessage.value = t("pair.missingCode");
    return;
  }
  // claimPairing の戻りは成功形（ok/deviceId/name）と失敗形（ok/error）のユニオン。ok と error だけ使うため共通形で受ける。
  const result: { ok: boolean; error?: string } = await auth.claimPairing(props.pairingId, props.pairingToken);
  claiming.value = false;
  if (!result.ok) {
    errorMessage.value = result.error || t("login.pairingFailed");
    return;
  }
  // cookie発行済み。pairingToken付きURLを履歴・共有スクショに残さないよう replace で遷移する（hrefへの代入だとBackで消費済みリンクへ戻り「期限切れ」になる）。
  window.location.replace(homeUrlAfterPairing(props.pairingId));
});
</script>

<style scoped>
.pair-box {
  background: var(--bg-secondary);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 32px;
  width: 100%;
  max-width: 360px;
  text-align: center;
}
.pair-box h2 {
  font-size: 18px;
  margin-bottom: 20px;
  color: var(--accent);
}
.pair-claim-status {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 14px;
  color: var(--text-primary);
  margin-bottom: 16px;
}
.pair-claim-status .mdi {
  font-size: 20px;
}
.pair-claim-error {
  color: var(--error);
}
.pair-claim-success {
  color: var(--success);
}
</style>

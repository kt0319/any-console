import { emit } from "../app-bridge.ts";
import { EP_SETUP_STATUS } from "../utils/endpoints.ts";
import { SETUP_QUERY } from "../utils/pairing.ts";
import { isSetupDone } from "../utils/setup-steps.ts";
import { useApi } from "./useApi.ts";

/** サインイン用リンクから来たとき（ScreenPair.vue が付けるクエリ）、まだ何も登録していなければ初回設定を開く。 */
export function useSetupAutoOpen() {
  const { apiGet } = useApi();

  async function openIfRequested() {
    if (!new URLSearchParams(location.search).has(SETUP_QUERY)) return;
    history.replaceState({}, "", location.pathname);
    const { ok, data } = await apiGet(EP_SETUP_STATUS);
    if (ok && !isSetupDone(data)) emit("settings:open", { view: "SetupWizard" });
  }

  return { openIfRequested };
}

import { computed, ref } from "vue";
import { useApi } from "./useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { EP_API_TOKENS } from "../utils/endpoints.ts";
import { orchestratorWorkspaceNames } from "../utils/session-sidebar.ts";

type ApiTokenLike = { scope?: string, allowed_workspaces?: string[], expires_at?: number | null };

// トークン一覧はモジュール単一状態にして、サイドバーと Settings > API Tokens で共有する。
const tokens = ref<ApiTokenLike[]>([]);

export function useOrchestratorWorkspaces() {
  const { apiGet } = useApi();

  const names = computed(() => orchestratorWorkspaceNames(tokens.value, Math.floor(Date.now() / 1000)));

  async function load() {
    const res = await getWithRetry(apiGet, EP_API_TOKENS);
    if (res.ok && Array.isArray(res.data)) tokens.value = res.data;
  }

  /** Settings > API Tokens が取得済みの一覧で更新する（作成・失効の直後に二重取得しない）。 */
  function setTokens(list: ApiTokenLike[]) {
    tokens.value = list;
  }

  return { names, load, setTokens };
}

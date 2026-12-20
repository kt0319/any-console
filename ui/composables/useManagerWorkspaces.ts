import { computed, ref } from "vue";
import { useApi } from "./useApi.ts";
import { getWithRetry } from "../utils/api-retry.ts";
import { EP_API_TOKENS } from "../utils/endpoints.ts";
import { managerWorkspaceNames } from "../utils/session-sidebar.ts";
import { useWorkspaceStore } from "../stores/workspace.ts";

type ApiTokenLike = { scope?: string, name?: string, allowed_workspaces?: string[], expires_at?: number | null };

// トークン一覧はモジュール単一状態にして、サイドバーと Settings > Tokens で共有する。
const tokens = ref<ApiTokenLike[]>([]);

type SetupResult = { id: string, name: string, token: string | null, workspace: string | null, envFile: string | null };

// Set up は Add Workspace 画面へ遷移して戻るため、発行結果は画面の外（ここ）で受け渡す。
const setupResult = ref<SetupResult | null>(null);

export function useManagerWorkspaces() {
  const { apiGet } = useApi();

  const workspaceStore = useWorkspaceStore();
  const baseWorkspaceNames = computed(() => workspaceStore.allWorkspaces.filter((w) => !w.worktree).map((w) => w.name as string));
  const names = computed(() => managerWorkspaceNames(tokens.value, Math.floor(Date.now() / 1000), baseWorkspaceNames.value));

  async function load() {
    const res = await getWithRetry(apiGet, EP_API_TOKENS);
    if (res.ok && Array.isArray(res.data)) tokens.value = res.data;
  }

  /** Settings > Tokens が取得済みの一覧で更新する（作成・失効の直後に二重取得しない）。 */
  function setTokens(list: ApiTokenLike[]) {
    tokens.value = list;
  }

  return { names, load, setTokens, setupResult };
}

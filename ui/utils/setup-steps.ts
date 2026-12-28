export type SetupAgent = { command: string, label: string, detected: boolean, registered: boolean, default: boolean };

export type SetupTailscale = {
  installed: boolean,
  hostname?: string | null,
  serve_url?: string | null,
  suggested_https_port?: number | null,
};

/** `GET /setup/status` の応答。 */
export type SetupStatus = {
  workspaces: { registered: number },
  agents: SetupAgent[],
  claude_hooks: { installed: boolean, settings_path: string | null },
  tailscale: SetupTailscale,
};

/** 初回設定の各画面が、親（SetupWizard.vue）へ公開するもの。 */
export type SetupStepHandle = {
  /** 保存する選択があるか。無ければ「保存して次へ」の代わりに「次へ」だけを出す。 */
  hasChanges: boolean,
  /** 成功なら true。失敗の理由は各画面が表示する。 */
  save: () => Promise<boolean>,
};

export const SETUP_STEPS = ["workspaces", "agents", "claudeHooks", "tailscale", "phone"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export function isClaudeDetected(status: SetupStatus): boolean {
  return status.agents.some((agent) => agent.command === "claude" && agent.detected);
}

/** 初回設定を自動で開くかの判定。飛ばせる項目が残っていても、ワークスペースが1つあれば使い始められる。 */
export function isSetupDone(status: SetupStatus): boolean {
  return status.workspaces.registered > 0;
}

/** スタート画面の一覧に出す、画面ごとの状態。対象が無く、することの無い画面は出さない（スマホの分は認証の状態で決まり、ここには無い）。 */
export function setupStepState(status: SetupStatus, step: Exclude<SetupStep, "phone">, page: { isLocal: boolean, isHttps: boolean }) {
  switch (step) {
    case "workspaces":
      return { eligible: true, done: isSetupDone(status) };
    case "agents":
      // 見つかったものをあえて全部は登録しない人もいるため、1つあれば済みとする。
      return {
        eligible: status.agents.some((agent) => agent.detected),
        done: status.agents.some((agent) => agent.detected && agent.registered),
      };
    case "claudeHooks":
      return { eligible: status.claude_hooks.installed || isClaudeDetected(status), done: status.claude_hooks.installed };
    case "tailscale":
      // Tailscale 以外で HTTPS にしている環境も、済みとする。
      return {
        eligible: status.tailscale.installed || !page.isLocal,
        done: !!status.tailscale.serve_url || page.isHttps,
      };
  }
}

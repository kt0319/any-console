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

/** 飛ばせる項目が残っていても、ワークスペースが1つあれば使い始められる。 */
export function isSetupDone(status: SetupStatus): boolean {
  return status.workspaces.registered > 0;
}

/** 開いたときに出す画面の番号。サーバの状態で済みと分かる画面は飛ばし、すべて済みなら最初から見せる。 */
export function firstPendingStep(status: SetupStatus): number {
  const done = [
    status.workspaces.registered > 0,
    status.agents.every((agent) => !agent.detected || agent.registered),
    status.claude_hooks.installed || !isClaudeDetected(status),
    !!status.tailscale.serve_url || !status.tailscale.installed,
  ];
  return Math.max(0, done.indexOf(false));
}

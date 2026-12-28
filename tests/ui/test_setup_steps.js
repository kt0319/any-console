import { describe, it, expect } from "vitest";
import { isSetupDone, setupStepState } from "../../ui/utils/setup-steps.ts";

function status({ registered = 0, agents = [], hooks = false, tailscale = { installed: false } } = {}) {
  return {
    workspaces: { registered },
    agents,
    claude_hooks: { installed: hooks, settings_path: "/home/u/.claude/settings.json" },
    tailscale,
  };
}
const claude = { command: "claude", label: "Claude Code", detected: true, registered: false, default: false };

describe("setupStepState", () => {
  const LAN = { isLocal: false, isHttps: false };
  const LOCAL = { isLocal: true, isHttps: false };

  it("ワークスペースは、1つあれば済みとする", () => {
    expect(setupStepState(status(), "workspaces", LAN)).toEqual({ eligible: true, done: false });
    expect(setupStepState(status({ registered: 1 }), "workspaces", LAN)).toEqual({ eligible: true, done: true });
  });

  it("エージェントは、見つかったものが1つでも登録されていれば済みとし、見つからなければ出さない", () => {
    const codex = { ...claude, command: "codex" };
    expect(setupStepState(status({ agents: [claude, codex] }), "agents", LAN)).toEqual({ eligible: true, done: false });
    expect(setupStepState(status({ agents: [{ ...claude, registered: true }, codex] }), "agents", LAN))
      .toEqual({ eligible: true, done: true });
    expect(setupStepState(status({ agents: [{ ...claude, detected: false }] }), "agents", LAN).eligible).toBe(false);
  });

  it("フックは、claude が見つからなければ出さない", () => {
    expect(setupStepState(status({ agents: [claude] }), "claudeHooks", LAN)).toEqual({ eligible: true, done: false });
    expect(setupStepState(status({ hooks: true }), "claudeHooks", LAN)).toEqual({ eligible: true, done: true });
    expect(setupStepState(status(), "claudeHooks", LAN).eligible).toBe(false);
  });

  it("Tailscale は、公開済みか、別の方法で HTTPS なら済みとし、localhost で未導入なら出さない", () => {
    const installed = { installed: true, serve_url: null };
    expect(setupStepState(status({ tailscale: installed }), "tailscale", LOCAL)).toEqual({ eligible: true, done: false });
    expect(setupStepState(status({ tailscale: { ...installed, serve_url: "https://h.example.ts.net" } }), "tailscale", LOCAL).done).toBe(true);
    expect(setupStepState(status(), "tailscale", { isLocal: false, isHttps: true })).toEqual({ eligible: true, done: true });
    expect(setupStepState(status(), "tailscale", LAN)).toEqual({ eligible: true, done: false });
    expect(setupStepState(status(), "tailscale", LOCAL).eligible).toBe(false);
  });
});

describe("isSetupDone", () => {
  it("ワークスペースが1つでもあれば、済みとする", () => {
    expect(isSetupDone(status())).toBe(false);
    expect(isSetupDone(status({ registered: 1, agents: [claude] }))).toBe(true);
  });
});

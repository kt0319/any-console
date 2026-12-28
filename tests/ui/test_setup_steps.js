import { describe, it, expect } from "vitest";
import { firstPendingStep, isSetupDone } from "../../ui/utils/setup-steps.ts";

function status({ registered = 0, agents = [], hooks = false, tailscale = { installed: false } } = {}) {
  return {
    workspaces: { registered },
    agents,
    claude_hooks: { installed: hooks, settings_path: "/home/u/.claude/settings.json" },
    tailscale,
  };
}
const claude = { command: "claude", label: "Claude Code", detected: true, registered: false, default: false };

describe("firstPendingStep", () => {
  it("ワークスペースが無ければ、最初の画面から始める", () => {
    expect(firstPendingStep(status({ agents: [claude] }))).toBe(0);
  });

  it("済んだ画面の次から続ける", () => {
    expect(firstPendingStep(status({ registered: 1, agents: [claude] }))).toBe(1);
    expect(firstPendingStep(status({ registered: 1, agents: [{ ...claude, registered: true }] }))).toBe(2);
    expect(firstPendingStep(status({
      registered: 1, agents: [{ ...claude, registered: true }], hooks: true,
      tailscale: { installed: true, serve_url: null },
    }))).toBe(3);
  });

  it("サーバに無いものの画面は、済みとみなす", () => {
    expect(firstPendingStep(status({
      registered: 1, agents: [{ ...claude, detected: false }], tailscale: { installed: true, serve_url: null },
    }))).toBe(3);
  });

  it("すべて済みなら、最初の画面から見せる", () => {
    expect(firstPendingStep(status({ registered: 1 }))).toBe(0);
  });
});

describe("isSetupDone", () => {
  it("ワークスペースが1つでもあれば、済みとする", () => {
    expect(isSetupDone(status())).toBe(false);
    expect(isSetupDone(status({ registered: 1, agents: [claude] }))).toBe(true);
  });
});

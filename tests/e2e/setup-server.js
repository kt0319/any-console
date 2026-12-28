/**
 * 初回設定の E2E 用に、HOME ごと隔離したサーバを起動する。
 * 共用の使い捨てサーバは実際の HOME を使うため、フックの登録（~/.claude/settings.json）を試せない。
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { expect } from "@playwright/test";

const FAKE_TAILSCALE = `case "$*" in
  "status --json") echo '{"Self":{"DNSName":"home-server.example.ts.net."}}' ;;
  "serve status --json") cat "$HOME/serve.json" ;;
  "serve --bg --https="*)
    front=\${3#--https=}
    printf '{"TCP":{"%s":{"HTTPS":true}},"Web":{"home-server.example.ts.net:%s":{"Handlers":{"/":{"Proxy":"%s"}}}}}' "$front" "$front" "$4" > "$HOME/serve.json" ;;
  *) exit 1 ;;
esac`;

const OTHER_APP_ON_443 = {
  TCP: { 443: { HTTPS: true } },
  Web: { "home-server.example.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } },
};

function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function writeCommand(home, name, body) {
  fs.writeFileSync(path.join(home, "bin", name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
}

/** Git リポジトリ2つ、claude と codex、443 を別のアプリが使う Tailscale がある環境を作る。 */
export async function startFreshServer(home) {
  fs.mkdirSync(path.join(home, "bin"), { recursive: true });
  for (const name of ["blog", "todo-app"]) fs.mkdirSync(path.join(home, "src", name, ".git"), { recursive: true });
  writeCommand(home, "claude", "exit 0");
  writeCommand(home, "codex", "exit 0");
  writeCommand(home, "tailscale", FAKE_TAILSCALE);
  fs.writeFileSync(path.join(home, "serve.json"), JSON.stringify(OTHER_APP_ON_443));

  const port = await freePort();
  const bin =
    process.env.ANY_CONSOLE_E2E_BIN ||
    path.join(process.cwd(), "server", "target", "release", "any-console-server");
  const env = {
    HOME: home,
    PATH: `${path.join(home, "bin")}:/usr/bin:/bin:/usr/sbin:/sbin`,
    ANY_CONSOLE_PROJECT_ROOT: process.cwd(),
    ANY_CONSOLE_DATA_DIR: path.join(home, "data"),
    ANY_CONSOLE_TMUX_PREFIX: `${process.env.ANY_CONSOLE_E2E_TMUX_PREFIX || "e2e-"}setup-`,
  };
  const cli = (...args) => execFileSync(bin, args, { env, encoding: "utf8" }).trim();
  fs.mkdirSync(env.ANY_CONSOLE_DATA_DIR);
  cli("config", "set-bind", "127.0.0.1", String(port));
  cli("auth", "ensure-token");

  const child = spawn(bin, [], { env, stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  await expect(async () => {
    expect((await fetch(`${base}/auth/pairing/none/status`)).ok).toBe(true);
  }).toPass({ timeout: 15_000 });

  return {
    signInLink: () => base + cli("auth", "setup-link"),
    async stop() {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill();
      await exited;
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

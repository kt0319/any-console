// iOS シミュレータの本物の Mobile Safari で、主要画面の表示を確認する。使い方と前提は tests/AGENTS.md。
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT_DIR = path.join(ROOT, "ios-results");
const SERVER_BIN = path.join(ROOT, "server/target/release/any-console-server");
const TOKEN = "ios-ephemeral-token";
const WORKSPACE = "sample-app";
const WAIT_MS = 30_000;
const SESSION_ATTEMPTS = 3;
const SAFARI_WARMUP_MS = 20_000;
// CI の初回起動は、safaridriver が応答するまで時間がかかる。
const DRIVER_WAIT_MS = 180_000;
// ステータスバーの直下に操作部品が張り付かないことを確認する余白。
const MIN_TOP_GAP_PX = 8;

const freePort = () => new Promise((resolve) => {
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

// fetch は Host ヘッダを差し替えられないので http を使う（ペアリングは localhost 宛ての開始を拒否する）。
function request(url, { method = "GET", body, headers = {}, timeout = 240_000 } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { "Content-Type": "application/json", ...headers }, timeout }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => {
        if (res.statusCode >= 400) reject(new Error(`${method} ${url}: ${res.statusCode} ${text.slice(0, 500)}`));
        else resolve(text ? JSON.parse(text) : null);
      });
    });
    req.on("timeout", () => req.destroy(new Error(`${method} ${url}: timeout`)));
    req.on("error", reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

async function waitFor(label, check, timeout = WAIT_MS) {
  const deadline = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (e) {
      lastError = e;
    }
    await sleep(500);
  }
  throw new Error(`timed out: ${label}${lastError ? ` (${lastError.message})` : ""}`);
}

function pickDevice() {
  const { devices } = JSON.parse(execFileSync("xcrun", ["simctl", "list", "devices", "available", "-j"], { encoding: "utf8" }));
  const runtimes = Object.keys(devices).filter((id) => id.includes(".iOS-"))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (const runtime of runtimes.reverse()) {
    const phone = devices[runtime].find((d) => /^iPhone \d+ Pro$/.test(d.name))
      ?? devices[runtime].find((d) => /^iPhone \d+/.test(d.name));
    if (phone) return { ...phone, runtime };
  }
  throw new Error("no available iPhone simulator");
}

async function startServer(dir, port) {
  const workspace = path.join(dir, WORKSPACE);
  const dataDir = path.join(dir, "data");
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: workspace });
  fs.writeFileSync(path.join(dataDir, "auth.json"), JSON.stringify({ token: TOKEN }));
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify({
    __global__: { config_version: 1, host: "127.0.0.1", port },
    w1: { name: WORKSPACE, path: workspace },
  }));
  const log = fs.openSync(path.join(OUT_DIR, "server.log"), "w");
  return spawn(SERVER_BIN, [], {
    stdio: ["ignore", log, log],
    env: { ...process.env, ANY_CONSOLE_DATA_DIR: dataDir, ANY_CONSOLE_PROJECT_ROOT: ROOT, ANY_CONSOLE_TMUX_PREFIX: `ios${process.pid}-` },
  });
}

async function createSession(driver, udid) {
  const capabilities = {
    alwaysMatch: { browserName: "safari", platformName: "iOS", "safari:useSimulator": true, "safari:deviceUDID": udid },
  };
  // 起動直後のシミュレータは、接続に失敗することがある。
  for (let attempt = 1; ; attempt++) {
    try {
      const { value } = await request(`${driver}/session`, { method: "POST", body: { capabilities } });
      return `${driver}/session/${value.sessionId}`;
    } catch (e) {
      if (attempt >= SESSION_ATTEMPTS) throw e;
      console.log(`session attempt ${attempt} failed: ${e.message}`);
      await sleep(10_000);
    }
  }
}

function browser(session, udid) {
  const js = async (script, ...args) =>
    (await request(`${session}/execute/sync`, { method: "POST", body: { script, args } })).value;
  return {
    js,
    open: (url) => request(`${session}/url`, { method: "POST", body: { url } }),
    async shot(name) {
      await sleep(1500);
      execFileSync("xcrun", ["simctl", "io", udid, "screenshot", path.join(OUT_DIR, `${name}.png`)], { stdio: "ignore" });
    },
    visible: (css) => waitFor(css, () => js(
      "return [...document.querySelectorAll(arguments[0])].some((e) => e.getClientRects().length)", css)),
    click: (css) => waitFor(`click ${css}`, () => js(
      `const el = [...document.querySelectorAll(arguments[0])].filter((e) => e.getClientRects().length).pop();
       el?.click(); return !!el;`, css)),
    clickText: (text) => waitFor(`click "${text}"`, () => js(
      `const el = [...document.querySelectorAll("body *")].filter((e) => e.getClientRects().length
         && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim() === arguments[0])).pop();
       el?.click(); return !!el;`, text)),
  };
}

async function run(page, app) {
  const api = (route, options = {}) => request(app + route, {
    ...options, headers: { Authorization: `Bearer ${TOKEN}`, ...options.headers },
  });

  const { url } = await api("/auth/pairing/start", { method: "POST", body: {}, headers: { Host: `192.0.2.1:${new URL(app).port}` } });
  const { pathname, search } = new URL(url);
  await page.open(app + pathname + search);
  await sleep(5000);
  await api("/run", { method: "POST", body: { job: "terminal", workspace: WORKSPACE } });
  await page.open(`${app}/`);

  // 端末の言語で文言が変わるので、英語に固定する。
  await page.js("localStorage.setItem('any_console_locale', 'en')");
  await page.open(`${app}/`);
  await page.visible(".tab-bar .letter-icon");
  await page.shot("1-tab");

  await page.click(".mdi-cog");
  await page.clickText("Edit Workspaces");
  await page.clickText(WORKSPACE);
  await page.visible(".icon-kind-field");
  await page.shot("2-edit");

  await page.click("input[value=icon]");
  await page.visible(".icon-picker-mode-row");
  await page.shot("3-icon-picker");
  const top = await page.js("return document.querySelector('.icon-picker-mode-row').getBoundingClientRect().top");
  if (top < MIN_TOP_GAP_PX) throw new Error(`icon picker controls touch the top edge: top=${top}px`);
  console.log(`icon picker top=${top}px`);

  // サイドバーは開いた状態が保存されてタブバーが隠れるので、最後に確認する。
  await page.open(`${app}/`);
  await page.click(".mdi-menu");
  await page.visible(".session-sidebar-list .letter-icon");
  await page.shot("4-sidebar");
}

fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "any-console-ios-"));
const device = pickDevice();
console.log(`device: ${device.name} (${device.runtime})`);
const port = await freePort();
const driverPort = await freePort();
const app = `http://127.0.0.1:${port}`;
const driver = `http://localhost:${driverPort}`;
let server, driverProc, session, page;
try {
  server = await startServer(dir, port);
  await waitFor("server", () => request(`${app}/auth/check`, { headers: { Authorization: `Bearer ${TOKEN}` } }));
  if (device.state !== "Booted") execFileSync("xcrun", ["simctl", "boot", device.udid]);
  execFileSync("xcrun", ["simctl", "bootstatus", device.udid], { stdio: "inherit", timeout: 600_000 });
  driverProc = spawn("safaridriver", ["-p", String(driverPort)], { stdio: "inherit" });
  driverProc.on("exit", (code, signal) => console.log(`safaridriver exited: code=${code} signal=${signal}`));
  const startedAt = Date.now();
  await waitFor("safaridriver", () => request(`${driver}/status`, { timeout: 5000 }), DRIVER_WAIT_MS);
  console.log(`safaridriver ready: ${Date.now() - startedAt}ms`);
  // 一度も Safari を開いていないシミュレータは、safaridriver の接続が時間切れになる。
  execFileSync("xcrun", ["simctl", "openurl", device.udid, `${app}/`]);
  await sleep(SAFARI_WARMUP_MS);
  session = await createSession(driver, device.udid);
  page = browser(session, device.udid);
  await run(page, app);
  console.log("ok");
} catch (e) {
  await page?.shot("failed").catch(() => {});
  console.error(e.stack || e.message);
  process.exitCode = 1;
} finally {
  if (session) await request(session, { method: "DELETE" }).catch(() => {});
  driverProc?.kill();
  server?.kill();
  const sessions = (() => {
    try { return execFileSync("tmux", ["ls", "-F", "#{session_name}"], { encoding: "utf8" }).split("\n"); } catch { return []; }
  })();
  for (const name of sessions.filter((n) => n.startsWith(`ios${process.pid}-`))) {
    execFileSync("tmux", ["kill-session", "-t", `=${name}`]);
  }
  if (device.state !== "Booted") execFileSync("xcrun", ["simctl", "shutdown", device.udid]);
  fs.rmSync(dir, { recursive: true, force: true });
}

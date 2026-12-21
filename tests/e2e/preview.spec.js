/**
 * Dev Server（Port Preview）の E2E スモーク。
 * ダミー dev server が Server ピルに検出され、確認ダイアログの Open から proxy 経由で到達できること。
 * proxy は、自動の対象のプロセス名に当たるか、利用者が選んだ（Open）ポートにだけ立つこと。
 */
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { test, expect, BASE_URL, loadToken, bearerHeaders, deleteWorkspaceViaApi, openWorkspaces, useLoginWithSessionCleanup, TOKEN_REQUIRED_MSG } from "./helpers.js";

// PROXY_MIN_TARGET〜PROXY_MAX_TARGET（server/src/preview.rs）の範囲内で、8888(any-console本体)と衝突しない値。proxy は +PROXY_OFFSET(20000) に立つ。
const DUMMY_PORT = 8765;
const PROXY_PORT = DUMMY_PORT + 20000;
const DUMMY_BODY = "e2e-dummy-dev-server";

// proxy が待ち受けているか。HTTP / HTTPS（証明書の有無で変わる）のどちらでも判定できるよう、TCP 接続だけを見る。
function proxyIsReachable() {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port: PROXY_PORT });
    socket.setTimeout(1500);
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("timeout", () => { socket.destroy(); resolve(false); });
    socket.once("error", () => resolve(false));
  });
}

test.describe("port preview", () => {
  let wsDir = "";
  let wsName = "";
  /** @type {import("node:child_process").ChildProcess | null} */
  let dummyProc = null;

  test.beforeAll(async ({ request }) => {
    const token = loadToken();
    test.skip(!token, TOKEN_REQUIRED_MSG);

    // ポート→ワークスペースの紐付けはサーバがプロセスの cwd で行う（server/src/preview.rs match_workspace）ため、
    // 一時ディレクトリを登録し、その cwd でダミーサーバを起動する。
    wsDir = fs.mkdtempSync(path.join(os.tmpdir(), "any-console-e2e-preview-"));
    wsName = path.basename(wsDir);
    const res = await request.post(`${BASE_URL}/workspaces`, {
      headers: bearerHeaders(token),
      data: { path: wsDir },
    });
    expect(res.ok()).toBeTruthy();

    // 子プロセスを cwd=wsDir で起動する（テストランナーの cwd だと紐付け先が変わる）。
    const serverScript = `
      const http = require("node:http");
      http.createServer((_req, res) => {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end(${JSON.stringify(DUMMY_BODY)});
      }).listen(${DUMMY_PORT}, "127.0.0.1", () => console.log("ready"));
    `;
    dummyProc = spawn(process.execPath, ["-e", serverScript], { cwd: wsDir, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((resolve, reject) => {
      const onExit = (code) => reject(new Error(`ダミー dev server が起動前に終了しました (code=${code})`));
      dummyProc.once("exit", onExit);
      dummyProc.stdout.once("data", () => {
        dummyProc.off("exit", onExit);
        resolve(undefined);
      });
    });
  });

  test.afterAll(async ({ request }) => {
    if (dummyProc && dummyProc.exitCode === null) dummyProc.kill("SIGKILL");
    const token = loadToken();
    if (token && wsName) {
      await deleteWorkspaceViaApi(request, token, wsName);
    }
    if (wsDir) fs.rmSync(wsDir, { recursive: true, force: true });
  });

  useLoginWithSessionCleanup(test);

  const setAutoProcesses = async (request, names) => {
    const res = await request.put(`${BASE_URL}/settings/preview`, { headers: bearerHeaders(loadToken()), data: { auto_processes: names } });
    expect(res.ok()).toBeTruthy();
  };

  test("自動の対象のプロセス名（node）なら、選ばなくても proxy が立つ", async ({ request }) => {
    await setAutoProcesses(request, ["node"]);
    await expect.poll(async () => {
      await request.get(`${BASE_URL}/preview/ports`, { headers: bearerHeaders(loadToken()) });
      return proxyIsReachable();
    }, { timeout: 40_000, intervals: [2000] }).toBe(true);
  });

  test("自動の対象から外すと proxy が閉じ、選ぶまで立たない", async ({ request }) => {
    await setAutoProcesses(request, []);
    await expect.poll(async () => {
      await request.get(`${BASE_URL}/preview/ports`, { headers: bearerHeaders(loadToken()) });
      return proxyIsReachable();
    }, { timeout: 20_000, intervals: [1000] }).toBe(false);
  });

  test("Server ピルに検出され、確認ダイアログの Open で proxy を立てて到達できる", async ({ page, context, request }) => {
    await setAutoProcesses(request, []);
    await expect.poll(async () => {
      await request.get(`${BASE_URL}/preview/ports`, { headers: bearerHeaders(loadToken()) });
      return proxyIsReachable();
    }, { timeout: 20_000, intervals: [1000] }).toBe(false);

    // Server ピルはワークスペース紐付きタブにのみ出る。
    await openWorkspaces(page);
    const row = page.locator(".ws-list-item", { has: page.locator(".ws-list-header-label", { hasText: wsName }) });
    await expect(row).toBeVisible({ timeout: 10_000 });
    await row.locator('[aria-label="Select job"]').click();
    await page.locator(".ws-job-dialog .job-item-label", { hasText: "Terminal" }).click();
    await expect(page.locator(".xterm >> visible=true").first()).toBeVisible({ timeout: 10_000 });

    // Open Sessionオーバーレイはルート表示中に新規タブが作られると自動で閉じる（SessionOpenHome.vue）。
    await expect(page.locator(".session-open-modal")).toBeHidden({ timeout: 5000 });

    // GET /preview/ports は同期スキャンするが、起動直後の空振りに備え
    // TerminalPane のポーリング間隔（DEV_SERVER_POLL_INTERVAL_MS=10s）の2周ぶん待つ。
    const pill = page.locator(".pill-server-btn").first();
    await expect(pill).toBeVisible({ timeout: 30_000 });

    // 自動の対象から外してあるので、選ぶまで proxy は立たない。
    expect(await proxyIsReachable()).toBe(false);

    await pill.click();
    const dialog = page.locator('[role="dialog"][aria-label="Open preview server"]');
    await expect(dialog).toBeVisible({ timeout: 5000 });
    await expect(dialog.locator(".dialog-copy-input")).toHaveValue(new RegExp(`:${PROXY_PORT}`));

    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      dialog.locator(".dialog-btn-ok").click(),
    ]);
    await popup.waitForLoadState();
    expect(popup.url()).toContain(`:${PROXY_PORT}`);
    await expect(popup.locator("body")).toContainText(DUMMY_BODY, { timeout: 10_000 });
    await popup.close();
  });
});

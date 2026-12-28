/** 初回設定（SetupWizard）の E2E。サインイン用リンクから5つの画面を最後まで進め、サーバ側の結果まで確かめる。 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "./helpers.js";
import { startFreshServer } from "./setup-server.js";

const DATA_DIR = process.env.ANY_CONSOLE_E2E_DATA_DIR;

let home;
let server;
let context;
let page;

test.beforeEach(async ({ browser }) => {
  test.skip(!DATA_DIR, "使い捨てサーバモードでのみ実行する");
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "any-console-e2e-setup-")));
  server = await startFreshServer(home);
  context = await browser.newContext({ viewport: { width: 375, height: 740 }, baseURL: undefined });
  page = await context.newPage();
});

test.afterEach(async () => {
  await context?.close();
  await server?.stop();
  context = server = undefined;
});

const row = (name) => page.locator(".screen-empty-menu-item", { hasText: name });
const heading = (name) => page.getByRole("heading", { name });
/** スマホ幅でも、横にはみ出さず、進むボタンがスクロールせずに押せること。 */
async function expectFitsScreen() {
  await expect(page.locator(".setup-nav-primary")).toBeInViewport({ ratio: 1 });
  const overflow = await page.locator(".setup-body").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBe(0);
}
const primary = (name) => page.locator(".setup-footer").getByRole("button", { name, exact: true });

test("サインイン用リンクから、5つの画面を最後まで進められる", async () => {
  await page.goto(server.signInLink());

  await expect(heading("Choose workspaces")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("checkbox", { name: /blog/ }).check();
  await expectFitsScreen();
  await primary("Save and continue").click();

  await expect(heading("Choose an agent")).toBeVisible();
  await expectFitsScreen();
  await page.getByRole("radio", { name: /Claude/ }).check();
  await primary("Save and continue").click();

  await expect(heading("Claude Code hooks")).toBeVisible();
  await expectFitsScreen();
  await expect(page.locator(".setup-code").first()).toHaveText(path.join(home, ".claude", "settings.json"));
  await primary("Save and continue").click();

  await expect(heading("Publish with Tailscale")).toBeVisible();
  await expectFitsScreen();
  await expect(page.getByText("Port 443 is used by another app.")).toBeVisible();
  await page.getByRole("button", { name: /Publish$/ }).click();
  await expect(page.getByText("any-console is published.")).toBeVisible();
  await expect(page.locator(".setup-code")).toHaveText("https://home-server.example.ts.net:8443");
  await primary("Next").click();

  await expect(heading("Connect your phone")).toBeVisible();
  await expect(page.locator(".pair-qr svg")).toBeVisible();
  await expect(page.locator(".pair-url")).toContainText("https://home-server.example.ts.net:8443/pair/");
  await expectFitsScreen();
  await primary("Done").click();

  await expect(page.locator(".setup-wizard")).toHaveCount(0);
  for (const name of ["Choose workspaces", "Choose an agent", "Claude Code hooks", "Publish with Tailscale"]) {
    await expect(page.locator(".screen-empty-menu-item-done", { hasText: name })).toBeVisible();
  }
  await expect(row("Connect your phone")).toBeVisible();

  const status = await (await page.request.get(new URL("/setup/status", page.url()).href)).json();
  expect(status.workspaces.registered).toBe(1);
  expect(status.agents.find((a) => a.command === "claude")).toMatchObject({ registered: true, default: true });
  expect(status.agents.find((a) => a.command === "codex")).toMatchObject({ registered: true, default: false });
  expect(status.claude_hooks.installed).toBe(true);
});

test("すべて飛ばせて、何も登録せずに終わる。次はスタート画面から1つずつ開ける", async () => {
  await page.goto(server.signInLink());

  await expect(heading("Choose workspaces")).toBeVisible({ timeout: 15_000 });
  await primary("Next").click();
  await expect(heading("Choose an agent")).toBeVisible();
  await primary("Skip").click();
  await expect(heading("Claude Code hooks")).toBeVisible();
  await page.locator(".terminal-settings-modal .modal-title-wrap").click();
  await expect(heading("Choose an agent")).toBeVisible();
  await primary("Skip").click();
  await primary("Skip").click();
  await expect(heading("Publish with Tailscale")).toBeVisible();
  await primary("Next").click();
  await expect(heading("Connect your phone")).toBeVisible();
  await primary("Done").click();

  const status = await (await page.request.get(new URL("/setup/status", page.url()).href)).json();
  expect(status.workspaces.registered).toBe(0);
  expect(status.agents.some((a) => a.registered)).toBe(false);
  expect(status.claude_hooks.installed).toBe(false);
  expect(status.tailscale.serve_url).toBeNull();

  await page.reload();
  await expect(row("Choose an agent")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".setup-wizard")).toHaveCount(0);
  const done = page.locator(".screen-empty-menu-item-done");
  await expect(done.filter({ hasText: "Choose an agent" })).toHaveCount(0);

  await row("Choose an agent").click();
  await expect(page.locator(".terminal-settings-modal .modal-title-wrap")).toContainText("Choose an agent");
  await expectFitsScreen();
  await primary("Save").click();
  await expect(page.locator(".setup-wizard")).toHaveCount(0);
  await expect(done.filter({ hasText: "Choose an agent" })).toBeVisible();
  await expect(done.filter({ hasText: "Choose workspaces" })).toHaveCount(0);
});

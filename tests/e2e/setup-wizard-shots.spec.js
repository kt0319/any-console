/** 一時的な撮影用（撮り終えたら消す）。架空のリポジトリと代役の CLI だけを写す。 */
import fs from "node:fs";
import { test, expect } from "./helpers.js";
import { startFreshServer } from "./setup-server.js";

const HOME = "/tmp/alex";
const OUT = "setup-shots";

test("初回設定の5画面を撮る", async ({ browser }) => {
  test.skip(!process.env.SETUP_SHOTS, "撮影のときだけ実行する");
  for (const name of ["recipe-notes", "weather-bot"]) fs.mkdirSync(`${HOME}/src/${name}/.git`, { recursive: true });
  const server = await startFreshServer(HOME);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "ja-JP", baseURL: undefined,
  });
  try {
    const page = await context.newPage();
    const shot = async (name, title) => {
      await expect(page.getByRole("heading", { name: title })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator(".setup-wizard .loading-dots")).toHaveCount(0);
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/${name}.png` });
    };
    const next = () => page.locator(".setup-nav-primary").click();

    await page.goto(server.signInLink());
    await expect(page.getByRole("checkbox", { name: /blog/ })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("checkbox", { name: /blog/ }).check();
    await page.getByRole("checkbox", { name: /todo-app/ }).check();
    await shot("1-workspaces", "ワークスペースを選ぶ");
    await next();
    await page.getByRole("radio", { name: /Claude/ }).check();
    await shot("2-agents", "エージェントを選ぶ");
    await next();
    await shot("3-claude-hooks", "Claude Code のフック");
    await next();
    await shot("4-tailscale", "Tailscale で公開する");
    await page.locator(".setup-publish").click();
    await expect(page.locator(".setup-note-ok")).toBeVisible();
    await next();
    await expect(page.locator(".pair-qr svg")).toBeVisible();
    await shot("5-phone", "スマホとつなぐ");
  } finally {
    await context.close();
    await server.stop();
  }
});

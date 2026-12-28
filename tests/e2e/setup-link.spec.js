/**
 * CLI が発行する1回限りのサインイン用リンク（`./any-console open`）の E2E。
 * リンクは data 領域のファイルで受け渡すため、その場所が分かる使い捨てサーバモードでのみ実行する。
 */
import path from "node:path";
import { execFileSync } from "node:child_process";
import { test, expect, BASE_URL } from "./helpers.js";

const DATA_DIR = process.env.ANY_CONSOLE_E2E_DATA_DIR;

function issueSetupLink() {
  const bin =
    process.env.ANY_CONSOLE_E2E_BIN ||
    path.join(process.cwd(), "server", "target", "release", "any-console-server");
  const link = execFileSync(bin, ["auth", "setup-link"], {
    env: { ...process.env, ANY_CONSOLE_DATA_DIR: DATA_DIR },
    encoding: "utf8",
  });
  return BASE_URL + link.trim();
}

test("リンクを開くとトークンなしでサインインでき、2回目は使えない", async ({ page, browser }) => {
  test.skip(!DATA_DIR, "使い捨てサーバモードでのみ実行する");
  const link = issueSetupLink();

  await page.goto(link);
  await expect(page.locator(".screen-empty-menu-item", { hasText: "New Terminal" })).toBeVisible({ timeout: 10_000 });
  expect(new URL(page.url()).pathname).toBe("/");

  const other = await browser.newContext();
  try {
    const otherPage = await other.newPage();
    await otherPage.goto(link);
    await expect(otherPage.locator(".pair-claim-error")).toBeVisible({ timeout: 10_000 });
  } finally {
    await other.close();
  }
});

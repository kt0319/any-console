/** ターミナルの URL・パスをタップした時に、画面内の候補を切り替えられることの E2E。 */
import fs from "node:fs";
import { test, expect, useLoginWithSessionCleanup, openNewTerminal } from "./helpers.js";

test.describe("terminal links", () => {
  let dir = "";

  test.beforeEach(() => {
    // 端末で折り返さないよう短いパスにする
    dir = fs.mkdtempSync("/tmp/ln-");
    fs.writeFileSync(`${dir}/a.txt`, "alpha-content\n");
  });

  test.afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  useLoginWithSessionCleanup(test);

  test("URL とパスを < n/m > で切り替え、実在しないパスは数えない", async ({ page }) => {
    const term = await openNewTerminal(page);
    // プロンプトやコマンド行のパスが候補に混ざらないよう、画面を消してから出力する
    const file = `${dir}/a.txt`;
    await expect(term.locator(".xterm-rows")).toContainText(/\S/, { timeout: 10_000 });
    await term.locator(".xterm-helper-textarea").focus();
    await page.keyboard.type(`clear; printf '%s\\n' https://example.com/x https://example.com/y '' ${file} ${dir}/missing.txt; sleep 30\n`);
    const row = term.locator(".xterm-rows > div", { hasText: /^https:\/\/example\.com\/x/ });
    await expect(row).toBeVisible({ timeout: 10_000 });
    // 行の要素は上のレイヤーに覆われるため、座標でクリックする
    const box = await row.boundingBox();
    await page.mouse.click(box.x + 40, box.y + box.height / 2);

    const switcher = page.locator(".link-switcher >> visible=true");
    await expect(switcher.locator(".link-switcher-position")).toHaveText("1/3");

    const next = switcher.locator('[aria-label="Next link"]');
    await next.click();
    await expect(page.locator(".dialog-copy-input >> visible=true")).toHaveValue("https://example.com/y");
    await next.click();
    await expect(page.locator(".path-preview-dialog")).toContainText("alpha-content", { timeout: 10_000 });
    await expect(switcher.locator(".link-switcher-position")).toHaveText("3/3");
    await next.click();
    await expect(page.locator(".path-preview-dialog")).toBeHidden();
    await expect(page.locator(".dialog-copy-input >> visible=true")).toHaveValue("https://example.com/x");

    // 3 件目のプレビューに戻し、バーの操作で閉じることを確認する
    await switcher.locator('[aria-label="Previous link"]').click();
    await expect(page.locator(".path-preview-dialog")).toBeVisible();
    await page.locator(".tab-bar .tab-btn").first().click();
    await expect(page.locator(".path-preview-dialog")).toBeHidden();
  });
});

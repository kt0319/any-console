/** ターミナルへのファイルドロップの E2E。画像はサーバ側のクリップボードを書き換えるため画像以外で確かめる。 */
import fs from "node:fs";
import path from "node:path";
import { test, expect, useLoginWithSessionCleanup, openNewTerminal, FAKE_CLI_REQUIRED_MSG } from "./helpers.js";

test.describe("file drop", () => {
  test.skip(() => !process.env.ANY_CONSOLE_E2E_DATA_DIR, FAKE_CLI_REQUIRED_MSG);

  useLoginWithSessionCleanup(test);

  test("ドロップしたファイルがサーバに保存され、そのパスがターミナルに入力される", async ({ page }) => {
    const term = await openNewTerminal(page);
    const dataTransfer = await page.evaluateHandle(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(["dropped-content"], "e2edrop.txt", { type: "text/plain" }));
      return dt;
    });
    for (const type of ["dragenter", "dragover", "drop"]) {
      await term.dispatchEvent(type, { dataTransfer });
    }

    const dir = path.join(process.env.ANY_CONSOLE_E2E_DATA_DIR, "uploads", "files");
    const saved = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.includes("e2edrop")) : []);
    await expect.poll(() => saved().length).toBe(1);
    expect(fs.readFileSync(path.join(dir, saved()[0]), "utf8")).toBe("dropped-content");
    // パスは端末幅で折り返されるため、行の区切りを詰めてから照合する
    await expect.poll(async () => (await term.locator(".xterm-rows > div").allTextContents()).join("")).toContain("e2edrop.txt");
  });
});

/**
 * 全面オーバーレイ（ワークスペース詳細）を閉じたら、フォーカスがターミナル（xterm）へ戻ること。
 * 戻らないと body に落ちて、IME の変換や貼り付けなど、xterm のフォーカスが要る操作ができなくなる。
 */
import { test, expect, loadToken, createGitWorkspace, removeGitWorkspace, openWorkspaceDetail, useLoginWithSessionCleanup, TOKEN_REQUIRED_MSG } from "./helpers.js";

test.describe("オーバーレイを閉じたあとのフォーカス", () => {
  let repo;

  test.beforeAll(async ({ request }) => {
    test.skip(!loadToken(), TOKEN_REQUIRED_MSG);
    repo = await createGitWorkspace(request, loadToken());
  });

  test.afterAll(async ({ request }) => {
    await removeGitWorkspace(request, loadToken(), repo);
  });

  useLoginWithSessionCleanup(test);

  test("ワークスペース詳細を Esc で閉じると、xterm にフォーカスが戻る", async ({ page }) => {
    await page.request.post("/run", { data: { job: "terminal", workspace: repo.name } });
    await openWorkspaceDetail(page, repo.name, "files");
    await page.keyboard.press("Escape");
    await expect(page.locator(".modal-overlay")).toHaveCount(0);
    await expect(page.locator(".xterm-helper-textarea >> visible=true").first()).toBeFocused();
  });
});

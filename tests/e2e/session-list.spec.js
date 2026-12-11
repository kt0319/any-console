/** セッション一覧（サイドバー）の行の切替・クローズと、開いていない worktree の展開・起動の E2E。 */
import fs from "node:fs";
import { test, expect, loadToken, openWorkspaces, useLoginWithSessionCleanup, cleanupNewSessions, createGitWorkspace, removeGitWorkspace, git, TOKEN_REQUIRED_MSG } from "./helpers.js";

const WORKTREE_BRANCH = "feature/e2e-list";

test.describe("session list", () => {
  let repos = [];

  test.beforeEach(async ({ request }) => {
    const token = loadToken();
    test.skip(!token, TOKEN_REQUIRED_MSG);
    repos = [await createGitWorkspace(request, token), await createGitWorkspace(request, token)];
  });

  test.afterEach(async ({ page, request }) => {
    // タブを開いたままワークスペースを消さないよう、先にセッションを閉じる
    await cleanupNewSessions(page, session.idsBefore);
    for (const repo of repos) {
      const worktrees = `${repo.dir}/.worktrees`;
      if (fs.existsSync(worktrees)) fs.rmSync(worktrees, { recursive: true, force: true });
      await removeGitWorkspace(request, loadToken(), repo);
    }
    repos = [];
  });

  const session = useLoginWithSessionCleanup(test);

  async function openTerminalIn(page, name) {
    await openWorkspaces(page);
    await page.locator(".ws-list-item", { hasText: name }).locator('[aria-label="Select job"]').click();
    await page.locator(".ws-job-dialog .job-item-label", { hasText: "Terminal" }).click();
    await expect(page.locator(".tab-btn.active", { hasText: name })).toBeVisible({ timeout: 10_000 });
  }

  async function openSessionList(page) {
    const list = page.locator(".session-sidebar-list >> visible=true").first();
    if (!(await list.count())) await page.locator(".mdi-menu >> visible=true").first().click();
    await expect(list).toBeVisible({ timeout: 10_000 });
  }

  const row = (page, name) => page.locator(".session-sidebar-li >> visible=true", { hasText: name });

  test("行のタップでタブが切り替わり、× で確認の上閉じる", async ({ page }) => {
    const [first, second] = repos;
    await openTerminalIn(page, first.name);
    await openTerminalIn(page, second.name);
    await openSessionList(page);

    await row(page, first.name).locator(".session-sidebar-item").first().click();
    await expect(page.locator(".tab-btn.active", { hasText: first.name })).toBeVisible();

    await openSessionList(page);
    await row(page, second.name).locator('[aria-label="Close tab"]').click();
    await page.locator(".confirm-dialog .confirm-buttons > button").last().click();
    await expect(row(page, second.name)).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator(".tab-btn", { hasText: second.name })).toHaveCount(0);
  });

  test("開いていない worktree は展開して表示し、タップで起動する", async ({ page }) => {
    const [repo] = repos;
    git(repo.dir, "worktree", "add", "-b", WORKTREE_BRANCH, `${repo.dir}/.worktrees/e2e-list`);
    await page.reload();
    await openTerminalIn(page, repo.name);
    await openSessionList(page);

    const worktreeRow = row(page, WORKTREE_BRANCH);
    await expect(worktreeRow).toHaveCount(0);
    await page.locator('[aria-label="Show inactive worktrees"] >> visible=true').click();
    await expect(worktreeRow).toBeVisible();

    const tabs = page.locator(".tab-btn");
    const countBefore = await tabs.count();
    await worktreeRow.locator(".session-sidebar-row2").click({ position: { x: 20, y: 20 } });
    await expect(tabs).toHaveCount(countBefore + 1, { timeout: 10_000 });
  });
});

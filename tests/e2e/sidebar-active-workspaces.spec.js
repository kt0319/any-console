/** サイドバーの設定で対象にしたワークスペースが、変化したときだけサイドバーに出ることの E2E。 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect, BASE_URL, loadToken, bearerHeaders, createGitWorkspace, removeGitWorkspace, useLoginWithSessionCleanup, TOKEN_REQUIRED_MSG } from "./helpers.js";

async function setSidebarHidden(request, workspace, hidden) {
  const res = await request.put(`${BASE_URL}/workspaces/${encodeURIComponent(workspace.name)}/config`, {
    headers: bearerHeaders(loadToken()),
    data: { sidebar_hidden: hidden },
  });
  expect(res.ok()).toBeTruthy();
}

// ログイン時の最初の画面表示で、前のテストの変化が「動いた」として端末に保存される。「出ていない」ことを確認するテストは、それを消してから開き直す。
const ACTIVITY_STORAGE_KEY = "any_console_active_workspace_expires_at";
async function openWithoutSavedActivity(page) {
  await page.evaluate((key) => localStorage.removeItem(key), ACTIVITY_STORAGE_KEY);
  await page.goto("/");
}

async function openSidebar(page) {
  const list = page.locator(".session-sidebar-list >> visible=true").first();
  if (!(await list.count())) await page.locator(".mdi-menu >> visible=true").first().click();
  await expect(list).toBeVisible({ timeout: 10_000 });
}

test.describe("サイドバーの設定で対象にしたワークスペースの表示", () => {
  let tabWorkspace = null;
  let managedWorkspace = null;

  test.beforeAll(async ({ request }) => {
    const token = loadToken();
    test.skip(!token, TOKEN_REQUIRED_MSG);
    tabWorkspace = await createGitWorkspace(request, token);
    managedWorkspace = await createGitWorkspace(request, token);
  });

  test.afterAll(async ({ request }) => {
    const token = loadToken();
    if (!token) return;
    await removeGitWorkspace(request, token, tabWorkspace);
    await removeGitWorkspace(request, token, managedWorkspace);
  });

  useLoginWithSessionCleanup(test);


  // 各テストが作る worktree は、他のテストの行数に影響するので、毎回消す。
  test.afterEach(async ({ request }) => {
    const token = loadToken();
    if (!token || !managedWorkspace) return;
    const all = await (await request.get(`${BASE_URL}/workspaces`, { headers: bearerHeaders(token) })).json();
    for (const wt of all.filter((w) => w.worktree_base === managedWorkspace.name)) {
      execFileSync("git", ["-C", managedWorkspace.dir, "worktree", "remove", "--force", wt.path], { stdio: "pipe" });
    }
  });

  test("変化があるまで出ず、変更が起きると薄い行で出る", async ({ page }) => {
    const res = await page.request.post("/run", { data: { job: "terminal", workspace: tabWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await openWithoutSavedActivity(page);
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });

    await openSidebar(page);

    const tablessRow = page.locator(".session-sidebar-li-tabless >> visible=true", { hasText: managedWorkspace.name });
    await page.waitForTimeout(3000);
    await expect(tablessRow).toHaveCount(0);

    fs.writeFileSync(path.join(managedWorkspace.dir, "README.md"), "# e2e\nchanged\nagain\n");
    await expect(tablessRow).toBeVisible({ timeout: 20_000 });

    // 出た直後は、その変化をピークで見せ、終わるとピルに戻る。ブランチ横に常時の数字は出さない。
    const peek = tablessRow.locator(".pill-peek-wide");
    await expect(peek).toContainText("+", { timeout: 3000 });
    await expect(tablessRow.locator(".session-sidebar-branch-name + .session-sidebar-numstat")).toHaveCount(0);
    await expect(peek).toBeHidden({ timeout: 8000 });
    await expect(tablessRow.locator(".pill-numstat-btn")).toBeVisible();
  });

  test("タブの無い管理の行には、動いた worktree のボタンだけが出て、開くと動いた worktree の行だけが並ぶ", async ({ page, request }) => {
    const token = loadToken();
    const createWorktree = async (branch) => {
      const created = await request.post(`${BASE_URL}/workspaces/${encodeURIComponent(managedWorkspace.name)}/worktrees`, {
        headers: bearerHeaders(token),
        data: { branch, create_branch: true },
      });
      expect(created.ok()).toBeTruthy();
    };
    const movedBranch = "feature/e2e-sidebar-wt-moved";
    await createWorktree(movedBranch);
    await createWorktree("feature/e2e-sidebar-wt-still");
    const wtDir = (await (await request.get(`${BASE_URL}/workspaces`, { headers: bearerHeaders(token) })).json())
      .find((w) => w.worktree_base === managedWorkspace.name && (w.worktree_branch || w.branch) === movedBranch)?.path;
    expect(wtDir).toBeTruthy();

    const res = await page.request.post("/run", { data: { job: "terminal", workspace: tabWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await openWithoutSavedActivity(page);
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await page.waitForTimeout(3000);
    fs.writeFileSync(path.join(wtDir, "README.md"), "# e2e\nwt\n");

    const baseRow = page.locator(".session-sidebar-li-tabless:not(.session-compact) >> visible=true", { hasText: managedWorkspace.name });
    await expect(baseRow).toBeVisible({ timeout: 20_000 });
    const toggle = baseRow.locator(".session-inactive-wt-toggle");
    await expect(toggle).toContainText("1");
    const compactRows = page.locator(".session-sidebar-li-tabless.session-compact >> visible=true");
    await expect(compactRows).toHaveCount(1);
    await toggle.click();
    await expect(compactRows).toHaveCount(0);
    await toggle.click();
    await expect(compactRows).toHaveCount(1);
  });

  test("管理の worktree を作る・消すと、作成元の行が出て、ピークで増減を知らせる", async ({ page, request }) => {
    const token = loadToken();
    const res = await page.request.post("/run", { data: { job: "terminal", workspace: tabWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await openWithoutSavedActivity(page);
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await page.waitForTimeout(3000);
    const baseRow = page.locator(".session-sidebar-li-tabless:not(.session-compact) >> visible=true", { hasText: managedWorkspace.name });
    await expect(baseRow).toHaveCount(0);

    const created = await request.post(`${BASE_URL}/workspaces/${encodeURIComponent(managedWorkspace.name)}/worktrees`, {
      headers: bearerHeaders(token),
      data: { branch: "feature/e2e-sidebar-wt-peek", create_branch: true },
    });
    expect(created.ok()).toBeTruthy();
    await expect(baseRow).toBeVisible({ timeout: 20_000 });
    await expect(baseRow.locator(".pill-peek-wide")).toContainText("Worktree +1", { timeout: 20_000 });

    const all = await (await request.get(`${BASE_URL}/workspaces`, { headers: bearerHeaders(token) })).json();
    const wt = all.find((w) => w.worktree_base === managedWorkspace.name);
    execFileSync("git", ["-C", managedWorkspace.dir, "worktree", "remove", "--force", wt.path], { stdio: "pipe" });
    await expect(baseRow.locator(".pill-peek-wide")).toContainText("Worktree −1", { timeout: 20_000 });
  });

  test("管理の worktree を編集すると、作成元の行が出て、動いた worktree の行がピークで見える", async ({ page, request }) => {
    const token = loadToken();
    const branch = "feature/e2e-sidebar-wt-edit";
    const created = await request.post(`${BASE_URL}/workspaces/${encodeURIComponent(managedWorkspace.name)}/worktrees`, {
      headers: bearerHeaders(token),
      data: { branch },
    });
    expect(created.ok()).toBeTruthy();
    const wtDir = (await (await request.get(`${BASE_URL}/workspaces`, { headers: bearerHeaders(token) })).json())
      .find((w) => w.worktree_base === managedWorkspace.name && (w.worktree_branch || w.branch) === branch)?.path;
    expect(wtDir).toBeTruthy();

    const res = await page.request.post("/run", { data: { job: "terminal", workspace: tabWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await openWithoutSavedActivity(page);
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await page.waitForTimeout(3000);
    const baseRow = page.locator(".session-sidebar-li-tabless:not(.session-compact) >> visible=true", { hasText: managedWorkspace.name });
    await expect(baseRow).toHaveCount(0);

    fs.writeFileSync(path.join(wtDir, "README.md"), "# e2e\nedited in worktree\n");
    await expect(baseRow).toBeVisible({ timeout: 20_000 });
    const wtRow = page.locator(".session-sidebar-li-tabless.session-compact >> visible=true");
    await expect(wtRow).toHaveCount(1);
    await expect(wtRow.locator(".pill-peek-wide")).toContainText("+", { timeout: 3000 });

    // 手で閉じたら、次に動くまで、自動では開かない。動くと、また開く。
    await baseRow.locator(".session-inactive-wt-toggle").click();
    await expect(wtRow).toHaveCount(0);
    await page.waitForTimeout(2000);
    await expect(wtRow).toHaveCount(0);
    fs.writeFileSync(path.join(wtDir, "README.md"), "# e2e\nedited again\nand again\n");
    await expect(wtRow).toHaveCount(1, { timeout: 20_000 });
  });

  test("最後のタブを閉じると非活性の行も消え、次に動くと、また出る", async ({ page }) => {
    const res = await page.request.post("/run", { data: { job: "terminal", workspace: tabWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await openWithoutSavedActivity(page);
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await page.waitForTimeout(3000);
    fs.writeFileSync(path.join(managedWorkspace.dir, "README.md"), "# e2e\n" + "close-before\n".repeat(5));
    const row = page.locator(".session-sidebar-li-tabless:not(.session-compact) >> visible=true", { hasText: managedWorkspace.name });
    await expect(row).toBeVisible({ timeout: 20_000 });

    await row.locator(".session-sidebar-row1").click();
    const openRow = page.locator(".session-sidebar-li:not(.session-sidebar-li-tabless) >> visible=true", { hasText: managedWorkspace.name });
    await expect(openRow).toHaveCount(1, { timeout: 15_000 });
    await openRow.locator(".pill-tab-close-btn").click();
    await page.locator(".confirm-dialog .dialog-btn-danger").click();
    await expect(openRow).toHaveCount(0, { timeout: 15_000 });
    await page.waitForTimeout(3000);
    await expect(row).toHaveCount(0);

    fs.writeFileSync(path.join(managedWorkspace.dir, "README.md"), "# e2e\n" + "close-after\n".repeat(11));
    await expect(row).toBeVisible({ timeout: 20_000 });
  });

  test("マイナスボタンで行を隠し、次に動くと、また出る（ワークスペースは消えない）", async ({ page, request }) => {
    const res = await page.request.post("/run", { data: { job: "terminal", workspace: tabWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await page.goto("/");
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await page.waitForTimeout(3000);
    // 前のテストが同じファイルを書き換えているので、追加行数が確実に変わる内容にする。
    fs.writeFileSync(path.join(managedWorkspace.dir, "README.md"), "# e2e\n" + "dismiss-before\n".repeat(7));
    const row = page.locator(".session-sidebar-li-tabless:not(.session-compact) >> visible=true", { hasText: managedWorkspace.name });
    await expect(row).toBeVisible({ timeout: 20_000 });

    await row.locator(".pill-tab-close-btn .mdi-minus").click();
    await expect(row).toHaveCount(0);
    await page.waitForTimeout(2000);
    await expect(row).toHaveCount(0);
    const all = await (await request.get(`${BASE_URL}/workspaces`, { headers: bearerHeaders(loadToken()) })).json();
    expect(all.some((w) => w.name === managedWorkspace.name)).toBe(true);

    fs.writeFileSync(path.join(managedWorkspace.dir, "README.md"), "# e2e\n" + "dismiss-after\n".repeat(13));
    await expect(row).toBeVisible({ timeout: 20_000 });
  });

  test("再読み込みしても、残り時間のある行は出たままで、隠した行は隠れたままになる", async ({ page }) => {
    const res = await page.request.post("/run", { data: { job: "terminal", workspace: tabWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await page.goto("/");
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await page.waitForTimeout(3000);
    fs.writeFileSync(path.join(managedWorkspace.dir, "README.md"), "# e2e\n" + "reload-before\n".repeat(5));
    const row = page.locator(".session-sidebar-li-tabless:not(.session-compact) >> visible=true", { hasText: managedWorkspace.name });
    await expect(row).toBeVisible({ timeout: 20_000 });

    await page.reload();
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await expect(row).toBeVisible({ timeout: 10_000 });

    await row.locator(".pill-tab-close-btn .mdi-minus").click();
    await expect(row).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await page.waitForTimeout(4000);
    await expect(row).toHaveCount(0);
  });

  async function openWithOtherWorkspaceChanged(page, request, { hidden }) {
    const token = loadToken();
    const other = await createGitWorkspace(request, token);
    if (hidden) await setSidebarHidden(request, other, true);
    const res = await page.request.post("/run", { data: { job: "terminal", workspace: tabWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await page.goto("/");
    await expect(page.locator(".tab-btn", { hasText: tabWorkspace.name })).toBeVisible({ timeout: 15_000 });
    await openSidebar(page);
    await page.waitForTimeout(3000);
    fs.writeFileSync(path.join(other.dir, "README.md"), "# e2e\nchanged\n");
    return other;
  }

  test("既定では、どのワークスペースの変化も出る", async ({ page, request }) => {
    const other = await openWithOtherWorkspaceChanged(page, request, { hidden: false });
    try {
      await expect(page.locator(".session-sidebar-li-tabless >> visible=true", { hasText: other.name })).toBeVisible({ timeout: 20_000 });
    } finally {
      await removeGitWorkspace(request, loadToken(), other);
    }
  });

  test("編集画面で「出さない」にしたワークスペースは、変化があっても出ない", async ({ page, request }) => {
    const other = await openWithOtherWorkspaceChanged(page, request, { hidden: true });
    try {
      await page.waitForTimeout(8000);
      await expect(page.locator(".session-sidebar-li-tabless >> visible=true", { hasText: other.name })).toHaveCount(0);
    } finally {
      await removeGitWorkspace(request, loadToken(), other);
    }
  });
});

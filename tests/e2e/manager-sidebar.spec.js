/** manager トークンの範囲のワークスペースが、変化したときだけサイドバーに出ることの E2E。 */
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test, expect, BASE_URL, loadToken, bearerHeaders, createGitWorkspace, removeGitWorkspace, useLoginWithSessionCleanup, TOKEN_REQUIRED_MSG } from "./helpers.js";

test.describe("管理トークンの範囲のワークスペースのサイドバー表示", () => {
  let managerWorkspace = null;
  let managedWorkspace = null;
  let tokenId = "";
  const tokenIds = [];

  test.beforeAll(async ({ request }) => {
    const token = loadToken();
    test.skip(!token, TOKEN_REQUIRED_MSG);
    managerWorkspace = await createGitWorkspace(request, token);
    managedWorkspace = await createGitWorkspace(request, token);
    const created = await request.post(`${BASE_URL}/api-tokens`, {
      headers: bearerHeaders(token),
      data: { name: "e2e-sidebar-boss", scope: "manager", allowed_workspaces: [managedWorkspace.name], env_workspace: managerWorkspace.name },
    });
    expect(created.ok()).toBeTruthy();
    tokenId = (await created.json()).id;
    tokenIds.push(tokenId);
  });

  test.afterAll(async ({ request }) => {
    const token = loadToken();
    if (!token) return;
    for (const id of tokenIds) await request.delete(`${BASE_URL}/api-tokens/${encodeURIComponent(id)}`, { headers: bearerHeaders(token) });
    await removeGitWorkspace(request, token, managerWorkspace);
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
    const res = await page.request.post("/run", { data: { job: "terminal", workspace: managerWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await page.goto("/");
    await expect(page.locator(".tab-btn", { hasText: managerWorkspace.name })).toBeVisible({ timeout: 15_000 });

    const list = page.locator(".session-sidebar-list >> visible=true").first();
    if (!(await list.count())) await page.locator(".mdi-menu >> visible=true").first().click();
    await expect(list).toBeVisible({ timeout: 10_000 });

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

  test("タブの無い管理の行にも、開いていない worktree のボタンが出て、開くと worktree の行が並ぶ", async ({ page, request }) => {
    const token = loadToken();
    const branch = "feature/e2e-sidebar-wt";
    const created = await request.post(`${BASE_URL}/workspaces/${encodeURIComponent(managedWorkspace.name)}/worktrees`, {
      headers: bearerHeaders(token),
      data: { branch, create_branch: true },
    });
    expect(created.ok()).toBeTruthy();
    const res = await page.request.post("/run", { data: { job: "terminal", workspace: managerWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await page.goto("/");
    await expect(page.locator(".tab-btn", { hasText: managerWorkspace.name })).toBeVisible({ timeout: 15_000 });
    const list = page.locator(".session-sidebar-list >> visible=true").first();
    if (!(await list.count())) await page.locator(".mdi-menu >> visible=true").first().click();
    await expect(list).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(3000);
    fs.writeFileSync(path.join(managedWorkspace.dir, "README.md"), "# e2e\nwt\n");

    const baseRow = page.locator(".session-sidebar-li-tabless:not(.session-compact) >> visible=true", { hasText: managedWorkspace.name });
    await expect(baseRow).toBeVisible({ timeout: 20_000 });
    const toggle = baseRow.locator(".session-inactive-wt-toggle");
    await expect(toggle).toContainText("1");
    await toggle.click();
    await expect(page.locator(".session-sidebar-li-tabless.session-compact >> visible=true")).toHaveCount(1);
    await toggle.click();
    await expect(page.locator(".session-sidebar-li-tabless.session-compact >> visible=true")).toHaveCount(0);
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

    const res = await page.request.post("/run", { data: { job: "terminal", workspace: managerWorkspace.name } });
    expect(res.ok()).toBeTruthy();
    await page.goto("/");
    await expect(page.locator(".tab-btn", { hasText: managerWorkspace.name })).toBeVisible({ timeout: 15_000 });
    const list = page.locator(".session-sidebar-list >> visible=true").first();
    if (!(await list.count())) await page.locator(".mdi-menu >> visible=true").first().click();
    await expect(list).toBeVisible({ timeout: 10_000 });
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

  test("範囲が空のトークンなら、範囲外に見えるワークスペースの変化も出る", async ({ page, request }) => {
    const token = loadToken();
    const unscoped = await request.post(`${BASE_URL}/api-tokens`, {
      headers: bearerHeaders(token),
      data: { name: "e2e-sidebar-all", scope: "manager" },
    });
    expect(unscoped.ok()).toBeTruthy();
    tokenIds.push((await unscoped.json()).id);
    const other = await createGitWorkspace(request, token);
    try {
      const res = await page.request.post("/run", { data: { job: "terminal", workspace: managerWorkspace.name } });
      expect(res.ok()).toBeTruthy();
      await page.goto("/");
      await expect(page.locator(".tab-btn", { hasText: managerWorkspace.name })).toBeVisible({ timeout: 15_000 });
      const list = page.locator(".session-sidebar-list >> visible=true").first();
      if (!(await list.count())) await page.locator(".mdi-menu >> visible=true").first().click();
      await expect(list).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(3000);
      fs.writeFileSync(path.join(other.dir, "README.md"), "# e2e\nchanged\n");
      await expect(page.locator(".session-sidebar-li-tabless >> visible=true", { hasText: other.name })).toBeVisible({ timeout: 20_000 });
    } finally {
      await removeGitWorkspace(request, token, other);
    }
  });
});

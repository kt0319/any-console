/** manager トークンの範囲のワークスペースが、変化したときだけサイドバーに出ることの E2E。 */
import fs from "node:fs";
import path from "node:path";
import { test, expect, BASE_URL, loadToken, bearerHeaders, createGitWorkspace, removeGitWorkspace, useLoginWithSessionCleanup, TOKEN_REQUIRED_MSG } from "./helpers.js";

test.describe("管理トークンの範囲のワークスペースのサイドバー表示", () => {
  let managerWorkspace = null;
  let managedWorkspace = null;
  let tokenId = "";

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
  });

  test.afterAll(async ({ request }) => {
    const token = loadToken();
    if (!token) return;
    if (tokenId) await request.delete(`${BASE_URL}/api-tokens/${encodeURIComponent(tokenId)}`, { headers: bearerHeaders(token) });
    await removeGitWorkspace(request, token, managerWorkspace);
    await removeGitWorkspace(request, token, managedWorkspace);
  });

  useLoginWithSessionCleanup(test);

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
  });
});

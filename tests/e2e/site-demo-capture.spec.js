import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, login, loadToken, BASE_URL, bearerHeaders, git, commitFile, openWorkspaces, listSessionIds, cleanupNewSessions, deleteWorkspaceViaApi } from "./helpers.js";
import { execFileSync } from "node:child_process";

test("capture real UI in an isolated sample project", async ({ page, context, request }) => {
  test.setTimeout(150_000);
  if (!process.env.ANY_CONSOLE_E2E_DATA_DIR) throw new Error("Only disposable E2E server is allowed");
  const token = loadToken();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "any-console-site-demo-"));
  const names = ["web-store", "design-system", "api-service"];
  const output = path.resolve("site-capture-output");
  fs.mkdirSync(output, { recursive: true });
  const workspaces = [];
  let before = null;
  try {
    for (const name of names) {
      const dir = path.join(root, name);
      fs.mkdirSync(dir);
      git(dir, "init", "-b", "main");
      git(dir, "config", "user.name", "Demo Developer");
      git(dir, "config", "user.email", "demo@example.com");
      git(dir, "config", "commit.gpgsign", "false");
      commitFile(dir, "README.md", "# " + name + "\n", "Initial sample project");
      commitFile(dir, "package.json", JSON.stringify({name, scripts:{test:"node --test"}}), "Add test command");
      commitFile(dir, "search.test.mjs", "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('search returns matching products', () => assert.deepEqual(['apple','pear'].filter(x => x.includes('app')), ['apple']));\ntest('search handles empty results', () => assert.equal([].length, 0));\n", "Add product search tests");
      const res = await request.post(BASE_URL + "/workspaces", { headers: bearerHeaders(token), data: { path: dir } });
      expect(res.ok()).toBeTruthy();
      workspaces.push({dir,name});
    }
    const remote = path.join(root, "remote.git");
    execFileSync("git", ["init", "--bare", "-b", "main", remote]);
    const primary = workspaces[0].dir;
    git(primary, "remote", "add", "origin", remote);
    git(primary, "push", "-u", "origin", "main");
    await page.setViewportSize({width:1440,height:800});
    await login(page, context, token);
    before = await listSessionIds(page);
    for (const name of [...names].reverse()) {
      await openWorkspaces(page);
      await page.locator(".ws-list-item", { hasText: name }).locator('[aria-label="Select job"]').click();
      await page.locator(".ws-job-dialog .job-item-label", { hasText: "Terminal" }).click();
      await expect(page.locator(".tab-btn.active", { hasText: name })).toBeVisible({timeout:10000});
    }
    const term = page.locator(".xterm >> visible=true").first();
    await term.click({timeout:15000}); console.log("terminal focused");
    await page.waitForTimeout(1000);
    await page.keyboard.type("npm test"); console.log("test command typed");
    await page.keyboard.press("Enter");
    await expect(term).toContainText("search returns matching products", {timeout:15000});
    await page.waitForTimeout(1000);
    const list = page.locator(".session-sidebar-list >> visible=true").first();
    if (!(await list.count())) await page.locator(".mdi-menu >> visible=true").first().click();
    await expect(list).toBeVisible({timeout:10000});
    await page.screenshot({path:path.join(output,"sidebar.png"),animations:"disabled"}); console.log("sidebar captured");
    // Sidebar screenshot is a verified view of the disposable real application.
    if (await list.isVisible()) { await page.getByRole("button",{name:"Hide session list"}).click({timeout:10000}); await expect(list).toBeHidden({timeout:10000}); } console.log("sidebar closed");
    await page.waitForTimeout(5000);
    fs.appendFileSync(path.join(primary,"README.md"), "\nProduct search is ready.\n");
    git(primary,"add",".");
    git(primary,"commit","-m","Improve product search");
    await expect(page.locator(".pill-branch-btn .push-count").first()).toBeVisible({timeout:30000});
    await expect(page.locator(".pill-peek-wide >> visible=true").first()).toBeHidden({timeout:15000}); console.log("ready to push");
    const frameDir=path.join(output,"frames"); fs.mkdirSync(frameDir);
    let pushed=false, seen=false;
    for(let i=0;i<95;i++){
      if(i===8){git(primary,"push","-q","origin","main");pushed=true;}
      if(pushed && await page.locator(".pill-peek-wide >> visible=true").first().isVisible()) seen=true;
      await page.screenshot({path:path.join(frameDir,`frame-${String(i).padStart(3,"0")}.png`),clip:{x:460,y:0,width:980,height:220}});
      await page.waitForTimeout(75);
    }
    expect(seen,"real info pill peek must have appeared").toBeTruthy();
  } finally {
    await cleanupNewSessions(page,before);
    for(const w of workspaces) await deleteWorkspaceViaApi(request,token,w.name);
    fs.rmSync(root,{recursive:true,force:true});
  }
});

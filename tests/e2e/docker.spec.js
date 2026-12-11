/** ワークスペース詳細の Docker タブの E2E。コンテナ一覧は fakebin/docker が返す。 */
import fs from "node:fs";
import path from "node:path";
import { test, expect, loadToken, useLoginWithSessionCleanup, createGitWorkspace, removeGitWorkspace, openWorkspaceDetail, writeFakeCliFixture, removeFakeCliFixture, TOKEN_REQUIRED_MSG, FAKE_CLI_REQUIRED_MSG } from "./helpers.js";

test.describe("docker pane", () => {
  test.skip(() => !process.env.ANY_CONSOLE_E2E_FAKE_DIR, FAKE_CLI_REQUIRED_MSG);

  let repo = null;

  test.beforeEach(async ({ request }) => {
    const token = loadToken();
    test.skip(!token, TOKEN_REQUIRED_MSG);
    repo = await createGitWorkspace(request, token);
    fs.writeFileSync(path.join(repo.dir, "compose.yaml"), "services: {}\n");
    // 実際の docker と同じく、シンボリックリンクを解決したパスを返す
    const workingDir = fs.realpathSync(repo.dir);
    const rows = [
      ["1", "e2e-stopped", "nginx:1", "exited", "Exited (1) 3 hours ago", "", "job", workingDir],
      ["2", "e2e-web", "nginx:1", "running", "Up 2 days (healthy)", "0.0.0.0:8080->80/tcp, [::]:8080->80/tcp", "web", workingDir],
      ["3", "e2e-unrelated", "redis:7", "running", "Up 1 hour", "", "", "/nonexistent"],
    ];
    writeFakeCliFixture("docker-ps.tsv", rows.map((r) => r.join("\t")).join("\n") + "\n");
  });

  test.afterEach(async ({ request }) => {
    removeFakeCliFixture("docker-ps.tsv");
    await removeGitWorkspace(request, loadToken(), repo);
    repo = null;
  });

  useLoginWithSessionCleanup(test);

  test("ワークスペースのコンテナを稼働中、停止中の順に状態とポートつきで表示する", async ({ page }) => {
    await openWorkspaceDetail(page, repo.name, "files");
    await page.locator(".workspace-tabs").getByRole("button", { name: "Docker" }).click();

    const items = page.locator(".docker-item");
    await expect(items).toHaveCount(2, { timeout: 10_000 });
    await expect(items.nth(0)).toContainText("e2e-web");
    await expect(items.nth(0)).toContainText("Up 2 days (healthy)");
    await expect(items.nth(0)).toContainText("8080→80");
    await expect(items.nth(1)).toContainText("e2e-stopped");
    await expect(items.nth(1)).toContainText("Exited (1) 3 hours ago");
  });
});

/** ワークスペース詳細の Issues / PRs / Actions タブの E2E。応答は fakebin/gh が返す。 */
import { test, expect, loadToken, useLoginWithSessionCleanup, createGitWorkspace, removeGitWorkspace, openWorkspaceDetail, writeFakeCliFixture, removeFakeCliFixture, git, TOKEN_REQUIRED_MSG, FAKE_CLI_REQUIRED_MSG } from "./helpers.js";

const FIXTURES = ["gh-issues.json", "gh-pulls.json", "gh-runs.json"];
const NOW = "2026-01-01T00:00:00Z";

const graphql = (connection, nodes) =>
  JSON.stringify({ data: { repository: { [connection]: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } });

const node = (extra) => ({
  state: "OPEN", createdAt: NOW, updatedAt: NOW, author: { login: "e2e-user" }, labels: { nodes: [] }, ...extra,
});

test.describe("github panes", () => {
  test.skip(() => !process.env.ANY_CONSOLE_E2E_FAKE_DIR, FAKE_CLI_REQUIRED_MSG);

  let repo = null;

  test.beforeEach(async ({ request }) => {
    const token = loadToken();
    test.skip(!token, TOKEN_REQUIRED_MSG);
    repo = await createGitWorkspace(request, token);
    git(repo.dir, "remote", "add", "origin", "https://github.com/any-console-e2e/none.git");
    // 画面のバックグラウンド fetch が GitHub へ出ないようにする
    git(repo.dir, "config", "remote.origin.proxy", "http://127.0.0.1:9");
    writeFakeCliFixture("gh-issues.json", graphql("issues", [node({ number: 11, title: "e2e issue title", comments: { totalCount: 0 } })]));
    writeFakeCliFixture("gh-pulls.json", graphql("pullRequests", [node({ number: 22, title: "e2e pull title", isDraft: true, headRefName: "e2e-head", headRefOid: "0".repeat(40) })]));
    writeFakeCliFixture("gh-runs.json", JSON.stringify([{
      databaseId: 33, displayTitle: "e2e run title", status: "completed", conclusion: "success", event: "push",
      headBranch: "main", createdAt: NOW, updatedAt: NOW, url: "https://github.com/any-console-e2e/none/actions/runs/33", workflowName: "CI",
    }]));
  });

  test.afterEach(async ({ request }) => {
    FIXTURES.forEach(removeFakeCliFixture);
    await removeGitWorkspace(request, loadToken(), repo);
    repo = null;
  });

  useLoginWithSessionCleanup(test);

  test("Issues / PRs / Actions に取得結果が表示される", async ({ page }) => {
    await openWorkspaceDetail(page, repo.name, "files");
    const tab = (name) => page.locator(".workspace-tabs").getByRole("button", { name });

    await tab(/^Issues/).click();
    await expect(page.locator(".github-item", { hasText: "e2e issue title" })).toContainText("#11", { timeout: 10_000 });

    await tab(/^PRs/).click();
    const pull = page.locator(".github-item", { hasText: "e2e pull title" });
    await expect(pull).toContainText("#22", { timeout: 10_000 });
    await expect(pull).toContainText("Draft");
    await expect(pull).toContainText("e2e-head");

    await tab(/^Actions/).click();
    await expect(page.locator(".github-item", { hasText: "e2e run title" })).toContainText("main", { timeout: 10_000 });
  });
});

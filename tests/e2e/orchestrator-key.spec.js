/** 管理ワークスペースを追加すると、その .env に司令塔のトークンが置かれ、ワークスペース一覧に token 名が出ることの E2E。 */
import fs from "node:fs";
import path from "node:path";
import { test, expect, BASE_URL, loadToken, bearerHeaders, createGitWorkspace, removeGitWorkspace, TOKEN_REQUIRED_MSG } from "./helpers.js";

const TOKEN_NAME = "e2e-boss";

test.describe("司令塔のトークンを持つワークスペース", () => {
  let workspace = null;
  let tokenId = "";

  test.beforeAll(async ({ request }) => {
    const token = loadToken();
    test.skip(!token, TOKEN_REQUIRED_MSG);
    workspace = await createGitWorkspace(request, token);
  });

  test.afterAll(async ({ request }) => {
    const token = loadToken();
    if (token && tokenId) {
      await request.delete(`${BASE_URL}/api-tokens/${encodeURIComponent(tokenId)}`, { headers: bearerHeaders(token) });
    }
    if (token) await removeGitWorkspace(request, token, workspace);
  });

  async function fetchWorkspace(request, token) {
    const res = await request.get(`${BASE_URL}/workspaces`, { headers: bearerHeaders(token) });
    expect(res.ok()).toBeTruthy();
    return (await res.json()).find((w) => w.name === workspace.name);
  }

  test("トークンを作ると token 名が付き、失効すると外れる", async ({ request }) => {
    const token = loadToken();
    expect((await fetchWorkspace(request, token)).orchestrator_token_name).toBeUndefined();

    const created = await request.post(`${BASE_URL}/api-tokens`, {
      headers: bearerHeaders(token),
      data: { name: TOKEN_NAME, scope: "orchestrator", env_workspace: workspace.name },
    });
    expect(created.ok()).toBeTruthy();
    tokenId = (await created.json()).id;
    expect(fs.readFileSync(path.join(workspace.dir, ".env"), "utf8")).toContain("ANY_CONSOLE_TOKEN=");

    expect((await fetchWorkspace(request, token)).orchestrator_token_name).toBe(TOKEN_NAME);

    const revoked = await request.delete(`${BASE_URL}/api-tokens/${encodeURIComponent(tokenId)}`, { headers: bearerHeaders(token) });
    expect(revoked.ok()).toBeTruthy();
    tokenId = "";
    expect((await fetchWorkspace(request, token)).orchestrator_token_name).toBeUndefined();
  });
});

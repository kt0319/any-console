/** 履歴や作業ツリーを書き換える git 操作を、画面から実行して実リポジトリの結果で確かめる E2E。 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, loadToken, useLoginWithSessionCleanup, createGitWorkspace, removeGitWorkspace, openWorkspaceDetail, git, commitFile, TOKEN_REQUIRED_MSG } from "./helpers.js";

test.describe("git actions", () => {
  let repo = null;
  let remoteDir = "";

  test.beforeEach(async ({ request }) => {
    const token = loadToken();
    test.skip(!token, TOKEN_REQUIRED_MSG);
    repo = await createGitWorkspace(request, token);
  });

  test.afterEach(async ({ request }) => {
    await removeGitWorkspace(request, loadToken(), repo);
    repo = null;
    if (remoteDir) fs.rmSync(remoteDir, { recursive: true, force: true });
    remoteDir = "";
  });

  useLoginWithSessionCleanup(test);

  const subjects = () => git(repo.dir, "log", "--format=%s").split("\n");
  const read = (file) => fs.readFileSync(path.join(repo.dir, file), "utf8");
  const exists = (file) => fs.existsSync(path.join(repo.dir, file));

  // History に出るのは現在ブランチの履歴と upstream の未 pull 分だけのため、分岐はリモート側に作る
  function addUpstreamCommit() {
    remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), "any-console-e2e-remote-"));
    git(remoteDir, "init", "--bare", "-b", "main");
    git(repo.dir, "remote", "add", "origin", remoteDir);
    git(repo.dir, "push", "-u", "origin", "main");
    commitFile(repo.dir, "side.txt", "side\n", "feat: side");
    git(repo.dir, "push");
    git(repo.dir, "reset", "--hard", "HEAD~1");
    commitFile(repo.dir, "main.txt", "main\n", "feat: main");
  }

  async function openCommit(page, subject) {
    await openWorkspaceDetail(page, repo.name, "history");
    await page.locator(".git-log-entry", { hasText: subject }).first().click();
    await expect(page.locator(".diff-files-selected-commit")).toContainText(subject, { timeout: 10_000 });
  }

  const action = (page, label) => page.getByRole("button", { name: label, exact: true });
  const dialog = (page) => page.locator(".confirm-dialog");
  // 破壊的な確認は OK ボタンのクラスが変わるため、位置で指定する
  const confirmOk = (page) => dialog(page).locator(".confirm-buttons > button").last().click();

  async function cancelDialog(page) {
    await dialog(page).locator(".dialog-close-btn").click();
    await expect(dialog(page)).toBeHidden();
  }

  test("Reset は確認ダイアログを閉じると何もせず、Hard でコミットと変更を捨てる", async ({ page }) => {
    commitFile(repo.dir, "second.txt", "second\n", "feat: second");
    await openCommit(page, "feat: initial");

    await action(page, "Reset").click();
    await cancelDialog(page);
    expect(subjects()).toEqual(["feat: second", "feat: initial"]);

    await action(page, "Reset").click();
    await dialog(page).locator(".confirm-btn-extra2").click();
    await expect.poll(subjects).toEqual(["feat: initial"]);
    expect(exists("second.txt")).toBe(false);
  });

  test("Reset の Soft は変更を残す", async ({ page }) => {
    commitFile(repo.dir, "second.txt", "second\n", "feat: second");
    await openCommit(page, "feat: initial");

    await action(page, "Reset").click();
    await confirmOk(page);
    await expect.poll(subjects).toEqual(["feat: initial"]);
    expect(git(repo.dir, "diff", "--cached", "--name-only")).toBe("second.txt");
  });

  test("Revert で打ち消しコミットが作られる", async ({ page }) => {
    commitFile(repo.dir, "second.txt", "second\n", "feat: second");
    await openCommit(page, "feat: second");

    await action(page, "Revert").click();
    await confirmOk(page);
    await expect.poll(() => subjects()[0]).toBe('Revert "feat: second"');
    expect(exists("second.txt")).toBe(false);
  });

  test("Cherry-pick で未 pull のコミットを取り込む", async ({ page }) => {
    addUpstreamCommit();
    await openCommit(page, "feat: side");

    await action(page, "Cherry-pick").click();
    await confirmOk(page);
    await expect.poll(subjects).toEqual(["feat: side", "feat: main", "feat: initial"]);
    expect(read("side.txt")).toBe("side\n");
  });

  test("Merge で upstream を現在のブランチへ取り込む", async ({ page }) => {
    addUpstreamCommit();
    await openCommit(page, "feat: side");

    await action(page, "Merge origin/main").click();
    await confirmOk(page);
    await expect.poll(() => git(repo.dir, "log", "-1", "--format=%P").split(" ").length).toBe(2);
    expect(exists("side.txt") && exists("main.txt")).toBe(true);
  });

  test("Rebase で現在のブランチを upstream の上へ付け替える", async ({ page }) => {
    addUpstreamCommit();
    await openCommit(page, "feat: side");

    await action(page, "Rebase onto origin/main").click();
    await confirmOk(page);
    await expect.poll(subjects).toEqual(["feat: main", "feat: side", "feat: initial"]);
  });

  test("Changes の差分から Discard すると確認の上で変更が戻る", async ({ page }) => {
    fs.writeFileSync(path.join(repo.dir, "README.md"), "# changed\n");
    await openWorkspaceDetail(page, repo.name, "changes");
    await page.locator(".diff-file-box", { hasText: "README.md" }).locator('[aria-label*="Open"]').first().click();

    await action(page, "Discard").click();
    await cancelDialog(page);
    expect(read("README.md")).toBe("# changed\n");

    await action(page, "Discard").click();
    await confirmOk(page);
    // git checkout がファイルを置き換える瞬間は存在しないので、読めなければ null にして再試行させる。
    await expect.poll(() => {
      try { return read("README.md"); } catch { return null; }
    }).toBe("# e2e\n");
  });

  test("Branches の Delete branch は確認の上でローカルブランチを削除する", async ({ page }) => {
    git(repo.dir, "branch", "obsolete");
    await openWorkspaceDetail(page, repo.name, "history");
    await page.locator(".branch-item.current").click();
    const row = page.locator(".branch-item", { has: page.locator(".branch-item-name", { hasText: "obsolete" }) });
    const branches = () => git(repo.dir, "branch", "--format=%(refname:short)").split("\n");

    await row.locator('[aria-label="Delete branch"]').click();
    await cancelDialog(page);
    expect(branches()).toContain("obsolete");

    await row.locator('[aria-label="Delete branch"]').click();
    await confirmOk(page);
    await expect.poll(branches).toEqual(["main"]);
  });
});

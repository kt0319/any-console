import { describe, it, expect } from "vitest";
import {
  addPillTooltip,
  actionsTooltip,
  branchTooltip,
  buildInfoPillTooltips,
  changesTooltip,
  devServerTooltip,
  dispatchTooltip,
  dockerTooltip,
  filesTooltip,
  issuesTooltip,
  prsTooltip,
} from "../../ui/utils/info-pill-tooltips.ts";

describe("buildInfoPillTooltips", () => {
  it("既定値（すべて未指定）でも全キーの文言を返す", () => {
    const tooltips = buildInfoPillTooltips({});
    expect(Object.keys(tooltips).sort()).toEqual([
      "actions", "add", "branch", "changes", "devserver", "dispatch", "docker", "files", "issues", "prs",
    ]);
    expect(tooltips.branch).toBe("Branches: ");
    expect(tooltips.devserver).toBe("Server");
    expect(tooltips.prs).toBe("GitHub PRs");
    expect(tooltips.actions).toBe("GitHub Actions");
    expect(tooltips.dispatch).toBe("Dispatch");
    expect(tooltips.add).toBe(addPillTooltip());
  });

  it("各キーの文言は単体のツールチップ関数と一致する", () => {
    const data = {
      name: "myproject",
      isGitRepo: true,
      branch: "main",
      ahead: 2,
      behind: 1,
      hasUpstream: true,
      changedFiles: 3,
      insertions: 10,
      deletions: 4,
      lastCommitMessage: "feat: 追加\n\n本文",
      devServerEntry: { scheme: "http", proxy_port: 25173 },
      hostname: "host.example",
      dockerContainers: [{ name: "web-1", state: "running" }],
      issuesCount: 3,
      dispatchItems: [{ request: { job: "build" } }],
      branchPR: { number: 7, title: "My PR" },
      branchAction: { name: "CI", status: "in_progress", conclusion: null },
    };
    const tooltips = buildInfoPillTooltips(data);
    expect(tooltips.files).toBe(filesTooltip({ name: "myproject", isGitRepo: true }));
    expect(tooltips.changes).toBe(changesTooltip({ changedFiles: 3, insertions: 10, deletions: 4 }));
    expect(changesTooltip({ changedFiles: 3, insertions: 10, deletions: 4, statusCounts: { M: 2, D: 1 } })).toBe("Changes: 3F 2M 1D +10 -4");
    expect(tooltips.branch).toBe(branchTooltip({ branch: "main", ahead: 2, behind: 1, hasUpstream: true, lastCommitMessage: data.lastCommitMessage }));
    expect(tooltips.devserver).toBe(devServerTooltip(data.devServerEntry, "host.example"));
    expect(devServerTooltip({ scheme: "https", proxy_port: 23000 }, "host.example")).toBe("Preview Server: https://host.example:23000");
    expect(tooltips.docker).toBe(dockerTooltip(data.dockerContainers));
    expect(tooltips.issues).toBe(issuesTooltip(data.issuesCount));
    expect(tooltips.dispatch).toBe(dispatchTooltip(data.dispatchItems));
    expect(tooltips.prs).toBe(prsTooltip(data.branchPR));
    expect(tooltips.actions).toBe(actionsTooltip(data.branchAction));
    expect(tooltips.branch).toContain("main");
    expect(tooltips.prs).toContain("#7");
  });
});

describe("dispatchTooltip", () => {
  const allJobs = { ws1: { job_1: { label: "Claude Worker" } } };

  it("1件・job labelとbranch両方あれば両方表示する", () => {
    expect(dispatchTooltip(
      [{ request: { workspace: "ws1", job: "job_1", branch: "feature/login-fix" } }],
      allJobs,
    )).toBe("Dispatch: Claude Worker  ·  feature/login-fix");
  });

  it("job labelが引けない（allJobs未取得・既定ジョブ等）ならbranchのみ", () => {
    expect(dispatchTooltip([{ request: { workspace: "ws1", job: "job_1", branch: "feature/x" } }]))
      .toBe("Dispatch: feature/x");
  });

  it("branch未指定ならjob labelのみ", () => {
    expect(dispatchTooltip(
      [{ request: { workspace: "ws1", job: "job_1" } }],
      allJobs,
    )).toBe("Dispatch: Claude Worker");
  });

  it("どちらも無ければpendingにフォールバックする（job idはそのまま出さない）", () => {
    expect(dispatchTooltip([{ request: { workspace: "ws1", job: "job_1" } }])).toBe("Dispatch: pending");
  });

  it("複数件はpending件数を表示する", () => {
    expect(dispatchTooltip([{ request: {} }, { request: {} }])).toBe("Dispatch: 2 pending");
  });

  it("0件はDispatchのみ", () => {
    expect(dispatchTooltip([])).toBe("Dispatch");
  });
});

describe("dockerTooltip", () => {
  it("コンテナが無ければDockerのみ", () => {
    expect(dockerTooltip([])).toBe("Docker");
  });

  it("active(running/restarting)が1件ならコンテナ名を出す", () => {
    expect(dockerTooltip([{ name: "web-1", state: "running" }])).toBe("Docker: web-1");
    expect(dockerTooltip([{ name: "web-1", state: "restarting" }])).toBe("Docker: web-1");
  });

  it("activeが複数ならrunning/restartingを区別せず件数のみ", () => {
    expect(dockerTooltip([
      { name: "web-1", state: "running" },
      { name: "worker-1", state: "restarting" },
    ])).toBe("Docker: 2 containers active");
  });

  it("exited等の非activeはカウントしない", () => {
    expect(dockerTooltip([{ name: "web-1", state: "exited" }])).toBe("Docker: 0 containers active");
  });
});

describe("issuesTooltip", () => {
  it("0件はGitHub Issuesのみ", () => {
    expect(issuesTooltip(0)).toBe("GitHub Issues");
  });

  it("open issueがあれば件数を出す", () => {
    expect(issuesTooltip(3)).toBe("GitHub Issues: 3 open");
  });
});

describe("branchTooltip", () => {
  it("最終コミットの1行目をブランチ表記に併記する", () => {
    expect(branchTooltip({ branch: "main", lastCommitMessage: "feat: 追加\n\n本文" }))
      .toBe("Branches: main  ·  feat: 追加");
  });

  it("最終コミット未取得時は従来どおりブランチ表記のみ", () => {
    expect(branchTooltip({ branch: "main" })).toBe("Branches: main");
  });
});

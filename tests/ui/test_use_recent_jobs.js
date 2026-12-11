// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";

vi.mock("../../ui/app-bridge.ts", () => ({
  emit: vi.fn(),
  on: vi.fn(() => () => {}),
}));

const apiGetMock = vi.fn();
const apiPutMock = vi.fn(async () => ({ ok: true, data: { status: "ok" } }));

vi.mock("../../ui/composables/useApi.ts", () => ({
  useApi: () => ({
    apiGet: apiGetMock,
    apiPut: apiPutMock,
    wsEndpoint: (workspace, path) => `/workspaces/${workspace}/${path}`,
  }),
}));

vi.mock("../../ui/composables/useConfirm.ts", () => ({
  useConfirm: () => ({ confirm: vi.fn(async () => true) }),
}));

const job = (key, overrides = {}) => ({
  key,
  workspace: key.split(":")[0],
  jobName: key.split(":")[1],
  jobLabel: "",
  jobCommand: "echo hi",
  pinned: false,
  ...overrides,
});

async function freshModule() {
  vi.resetModules();
  return import("../../ui/composables/useRecentJobs.ts");
}

beforeEach(() => {
  localStorage.clear();
  apiGetMock.mockReset();
  apiPutMock.mockClear();
  apiGetMock.mockResolvedValue({ ok: true, data: { recent_jobs: [] } });
});

// localStorage は --localstorage-file 経由でディスク上のファイルを共有するため、
// 他のテストファイルへ漏れないよう最後に必ず後始末する。
afterAll(() => {
  localStorage.clear();
});

describe("useRecentJobs: サーバーとの同期", () => {
  it("recordTerminal は読み込みを待ってから、サーバー側の一覧を残して追加する", async () => {
    apiGetMock.mockResolvedValue({ ok: true, data: { recent_jobs: [job("ws1:build")] } });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, recordTerminal, runRecentJob } = useRecentJobs();

    await recordTerminal({ name: "ws2", icon: "mdi-rocket" });

    expect(recentJobs.value.map((j) => [j.key, j.jobLabel])).toEqual([["ws2:", "Terminal"], ["ws1:build", ""]]);

    const { emit } = await import("../../ui/app-bridge.ts");
    vi.mocked(emit).mockClear();
    await runRecentJob(recentJobs.value[0]);
    expect(emit).toHaveBeenCalledWith("terminal:launch", { workspace: "ws2", icon: "mdi-rocket", iconColor: "" });
  });

  it("recordJob で Recent Jobs 一覧全体をサーバーへ PUT する", async () => {
    apiGetMock.mockResolvedValue({ ok: true, data: { recent_jobs: [] } });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, recordJob } = useRecentJobs();
    await loadRecentJobs();

    await recordJob({ name: "ws1" }, { name: "build", command: "make build" });

    expect(recentJobs.value.find((j) => j.key === "ws1:build")).toBeTruthy();
    expect(apiPutMock).toHaveBeenCalledWith(
      "/recent-jobs",
      { recent_jobs: expect.arrayContaining([expect.objectContaining({ key: "ws1:build" })]) },
      expect.objectContaining({ errorMessage: expect.any(String) }),
    );
  });

  it("ワークツリーのジョブは記録せず、サーバーへも送らない", async () => {
    apiGetMock.mockResolvedValue({ ok: true, data: { recent_jobs: [] } });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, recordJob } = useRecentJobs();
    await loadRecentJobs();

    await recordJob({ name: "ws1/feature", worktree: true }, { name: "build", command: "make build" });

    expect(recentJobs.value).toEqual([]);
    expect(apiPutMock).not.toHaveBeenCalled();
  });

  it("togglePin でピン留め状態を含む一覧をサーバーへ PUT する", async () => {
    apiGetMock.mockResolvedValue({ ok: true, data: { recent_jobs: [job("ws1:build")] } });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, togglePin } = useRecentJobs();
    await loadRecentJobs();

    await togglePin("ws1:build");

    expect(recentJobs.value.find((j) => j.key === "ws1:build").pinned).toBe(true);
    expect(apiPutMock).toHaveBeenCalledWith(
      "/recent-jobs",
      { recent_jobs: expect.arrayContaining([expect.objectContaining({ key: "ws1:build", pinned: true })]) },
      expect.objectContaining({ errorMessage: expect.any(String) }),
    );
  });

  it("removeRecentJob で対象を除いた一覧をサーバーへ PUT する", async () => {
    apiGetMock.mockResolvedValue({
      ok: true,
      data: { recent_jobs: [job("ws1:build"), job("ws2:deploy")] },
    });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, removeRecentJob } = useRecentJobs();
    await loadRecentJobs();

    await removeRecentJob("ws1:build");

    expect(recentJobs.value.map((j) => j.key)).toEqual(["ws2:deploy"]);
    expect(apiPutMock).toHaveBeenCalledWith(
      "/recent-jobs",
      { recent_jobs: [expect.objectContaining({ key: "ws2:deploy" })] },
      expect.objectContaining({ errorMessage: expect.any(String) }),
    );
  });

  it("サーバーの Recent Jobs 一覧を正として読み込む", async () => {
    localStorage.setItem("any_console_recent_jobs", JSON.stringify([job("stale:local")]));
    apiGetMock.mockResolvedValue({
      ok: true,
      data: { recent_jobs: [job("ws2:deploy", { pinned: true })] },
    });

    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs } = useRecentJobs();
    await loadRecentJobs();

    const keys = recentJobs.value.map((j) => j.key);
    expect(keys).toEqual(["ws2:deploy"]);
    expect(apiPutMock).not.toHaveBeenCalled();
  });

  it("サーバー応答前はローカルキャッシュを暫定表示する", async () => {
    localStorage.setItem("any_console_recent_jobs", JSON.stringify([job("ws1:build")]));
    let resolveGet;
    apiGetMock.mockReturnValue(new Promise((resolve) => { resolveGet = resolve; }));

    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs } = useRecentJobs();
    const loadPromise = loadRecentJobs();

    expect(recentJobs.value.map((j) => j.key)).toEqual(["ws1:build"]);

    resolveGet({ ok: true, data: { recent_jobs: [] } });
    await loadPromise;
    expect(recentJobs.value).toEqual([]);
  });

  it("非ピン留めの履歴はRECENT_JOBS_MAX件を超えると古い順に切り捨てる", async () => {
    const { RECENT_JOBS_MAX } = await import("../../ui/utils/constants.ts");
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, recordJob } = useRecentJobs();
    await loadRecentJobs();

    const total = RECENT_JOBS_MAX + 2;
    for (let i = 0; i < total; i++) {
      await recordJob({ name: `ws${i}` }, { name: "build" });
    }

    expect(recentJobs.value.length).toBe(RECENT_JOBS_MAX);
    expect(recentJobs.value.map((j) => j.key)).toContain(`ws${total - 1}:build`);
    expect(recentJobs.value.map((j) => j.key)).not.toContain("ws0:build");
  });
});

describe("useRecentJobs: 再実行時の並び替え", () => {
  it("runRecentJob で選んだ項目を先頭へ移動する", async () => {
    apiGetMock.mockResolvedValue({
      ok: true,
      data: { recent_jobs: [job("ws1:build"), job("ws2:deploy"), job("ws3:test")] },
    });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, runRecentJob } = useRecentJobs();
    await loadRecentJobs();

    await runRecentJob(recentJobs.value.find((j) => j.key === "ws3:test"));

    expect(recentJobs.value.map((j) => j.key)).toEqual(["ws3:test", "ws1:build", "ws2:deploy"]);
    expect(apiPutMock).toHaveBeenCalledWith(
      "/recent-jobs",
      { recent_jobs: expect.arrayContaining([expect.objectContaining({ key: "ws3:test" })]) },
      expect.objectContaining({ errorMessage: expect.any(String) }),
    );
  });

  it("runRecentJob はピン留めグループより前には移動しない", async () => {
    apiGetMock.mockResolvedValue({
      ok: true,
      data: { recent_jobs: [job("ws1:build", { pinned: true }), job("ws2:deploy"), job("ws3:test")] },
    });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, runRecentJob } = useRecentJobs();
    await loadRecentJobs();

    await runRecentJob(recentJobs.value.find((j) => j.key === "ws3:test"));

    expect(recentJobs.value.map((j) => j.key)).toEqual(["ws1:build", "ws3:test", "ws2:deploy"]);
  });

  it("runRecentJob はピン留め項目自体を起動しても並び順を変えない", async () => {
    apiGetMock.mockResolvedValue({
      ok: true,
      data: {
        recent_jobs: [
          job("ws1:build", { pinned: true }),
          job("ws2:deploy", { pinned: true }),
          job("ws3:test"),
        ],
      },
    });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, runRecentJob } = useRecentJobs();
    await loadRecentJobs();

    await runRecentJob(recentJobs.value.find((j) => j.key === "ws2:deploy"));

    expect(recentJobs.value.map((j) => j.key)).toEqual(["ws1:build", "ws2:deploy", "ws3:test"]);
  });
});

describe("useRecentJobs: 起動時の最新ジョブ定義取得", () => {
  it("runRecentJob は保存済みスナップショットでなくワークスペースの現在のジョブ定義で起動する", async () => {
    apiGetMock.mockImplementation(async (endpoint) => {
      if (endpoint === "/recent-jobs") {
        return {
          ok: true,
          data: { recent_jobs: [job("ws1:build", { jobCommand: "old command", jobConfirm: false })] },
        };
      }
      if (endpoint === "/workspaces/ws1/jobs") {
        return { ok: true, data: { build: { label: "Build", command: "new command", confirm: false, detached: false } } };
      }
      return { ok: true, data: {} };
    });
    const { emit } = await import("../../ui/app-bridge.ts");
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, runRecentJob } = useRecentJobs();
    await loadRecentJobs();

    await runRecentJob(recentJobs.value.find((j) => j.key === "ws1:build"));

    expect(emit).toHaveBeenCalledWith("terminal:launch", expect.objectContaining({ initialCommand: "new command" }));
    expect(recentJobs.value.find((j) => j.key === "ws1:build").jobCommand).toBe("new command");
  });

  it("ジョブが改名・削除済みの場合は保存済みスナップショットのまま起動する", async () => {
    apiGetMock.mockImplementation(async (endpoint) => {
      if (endpoint === "/recent-jobs") {
        return {
          ok: true,
          data: { recent_jobs: [job("ws1:build", { jobCommand: "old command", jobConfirm: false })] },
        };
      }
      if (endpoint === "/workspaces/ws1/jobs") {
        return { ok: true, data: {} };
      }
      return { ok: true, data: {} };
    });
    const { emit } = await import("../../ui/app-bridge.ts");
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs, runRecentJob } = useRecentJobs();
    await loadRecentJobs();

    await runRecentJob(recentJobs.value.find((j) => j.key === "ws1:build"));

    expect(emit).toHaveBeenCalledWith("terminal:launch", expect.objectContaining({ initialCommand: "old command" }));
  });
});

describe("useRecentJobs: jobDetached の読み込み", () => {
  it("サーバー応答の jobDetached をそのまま保持する", async () => {
    apiGetMock.mockResolvedValue({
      ok: true,
      data: { recent_jobs: [job("ws2:run", { jobDetached: true })] },
    });
    const { useRecentJobs } = await freshModule();
    const { recentJobs, loadRecentJobs } = useRecentJobs();
    await loadRecentJobs();

    const item = recentJobs.value.find((j) => j.key === "ws2:run");
    expect(item.jobDetached).toBe(true);
  });
});

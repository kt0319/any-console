// @ts-check
// useFileActions: 複数ファイルドロップ時の上書き衝突ハンドリング（スキップ件数のトースト・成功件数の files peek）。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useFileActions } from "../../ui/composables/useFileActions.ts";
import { useConfirm } from "../../ui/composables/useConfirm.ts";
import { usePrompt } from "../../ui/composables/usePrompt.ts";
import { useWorkspaceStore } from "../../ui/stores/workspace.ts";
import { useAuthStore } from "../../ui/stores/auth.ts";
import { on } from "../../ui/app-bridge.ts";

const { triggerBlobDownloadMock } = vi.hoisted(() => ({ triggerBlobDownloadMock: vi.fn() }));
vi.mock("../../ui/utils/download.ts", () => ({ triggerBlobDownload: triggerBlobDownloadMock }));

const MB = 1024 * 1024;

function fakeFile(name, size = 100) {
  return { name, size };
}

function fakeEntry(name, size) {
  return { file: fakeFile(name, size), relativePath: name };
}

function jsonResponse(data) {
  return { ok: true, json: async () => data };
}

// confirm() が呼ばれるのを待ってから解決する
async function waitForConfirmThen(resolveFn) {
  const { visible } = useConfirm();
  for (let i = 0; i < 50 && !visible.value; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
  resolveFn();
}

describe("useFileActions: 複数ファイルドロップの上書き衝突", () => {
  let toasts;
  let fileOps;
  let offToast;
  let offFileOp;

  beforeEach(() => {
    setActivePinia(createPinia());
    useWorkspaceStore().selectedWorkspace = "ws1";
    toasts = [];
    fileOps = [];
    offToast = on("toast:show", (payload) => toasts.push(payload));
    offFileOp = on("files:opDone", (payload) => fileOps.push(payload));
  });

  afterEach(() => {
    offToast();
    offFileOp();
  });

  function setupAuthFetch({ existingNames = [], uploadOk = true, uploadResponse = null }) {
    const auth = useAuthStore();
    auth.apiFetch = vi.fn(async (url) => {
      if (String(url).includes("/files?path=")) {
        return jsonResponse({ entries: existingNames.map((name) => ({ name })) });
      }
      if (String(url).includes("/upload")) {
        return uploadResponse ? uploadResponse(url) : { ok: uploadOk };
      }
      return jsonResponse({});
    });
    return auth;
  }

  it("一部のファイルが上書き拒否されると、成功件数とスキップ件数の両方をトーストする", async () => {
    setupAuthFetch({ existingNames: ["a.txt"] });
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
    });
    const { onCancel } = useConfirm();

    const done = uploadDroppedFiles([fakeEntry("a.txt"), fakeEntry("b.txt")]);
    await waitForConfirmThen(onCancel);
    await done;

    expect(fileOps).toEqual([{ wsName: "ws1", text: "1 file(s) uploaded" }]);
    expect(toasts.map((t) => t.message)).toEqual(["1 file(s) skipped (overwrite declined)"]);
  });

  it("全ファイルが上書き拒否されると、アップロード0件でもスキップ件数だけはトーストされる", async () => {
    setupAuthFetch({ existingNames: ["a.txt", "b.txt"] });
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
    });
    const { onCancel } = useConfirm();

    const done = uploadDroppedFiles([fakeEntry("a.txt"), fakeEntry("b.txt")]);
    await waitForConfirmThen(onCancel);
    await done;

    expect(toasts.length).toBe(1);
    expect(toasts[0].message).toBe("2 file(s) skipped (overwrite declined)");
  });

  it("上書きを許可すると衝突ファイルもアップロードされ、スキップは発生しない", async () => {
    setupAuthFetch({ existingNames: ["a.txt"] });
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
    });
    const { onOk } = useConfirm();

    const done = uploadDroppedFiles([fakeEntry("a.txt"), fakeEntry("b.txt")]);
    await waitForConfirmThen(onOk);
    await done;

    expect(fileOps).toEqual([{ wsName: "ws1", text: "2 file(s) uploaded" }]);
    expect(toasts).toEqual([]);
  });

  it("アップロード失敗時は失敗したファイル名とサーバの理由をトーストする", async () => {
    let call = 0;
    setupAuthFetch({
      uploadResponse: async () => (++call === 1
        ? { ok: false, status: 400, json: async () => ({ detail: "Invalid path" }) }
        : { ok: true }),
    });
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
    });

    await uploadDroppedFiles([
      { file: fakeFile("config"), relativePath: "proj/.git/config" },
      { file: fakeFile("ok.txt"), relativePath: "proj/ok.txt" },
    ]);

    expect(toasts.map((t) => t.message)).toEqual(["1 file(s) failed to upload: proj/.git/config (Invalid path)"]);
    expect(fileOps).toEqual([{ wsName: "ws1", text: "1 file(s) uploaded" }]);
  });

  it("サーバ上限を超えるファイルは送信せずに理由をトーストする", async () => {
    const auth = setupAuthFetch({});
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
    });

    await uploadDroppedFiles([fakeEntry("big.mp3", 11 * MB)]);

    const uploadCalls = auth.apiFetch.mock.calls.filter(([url]) => String(url).includes("/upload"));
    expect(uploadCalls).toEqual([]);
    expect(toasts.map((t) => t.message)).toEqual(["1 file(s) failed to upload: big.mp3 (File too large (max 10MB))"]);
  });

  it("1MB以上のファイルは送信中トーストを出し、完了後に消して警告する", async () => {
    setupAuthFetch({});
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
    });
    const dismissed = [];
    const offDismiss = on("toast:dismiss", (payload) => dismissed.push(payload.key));

    await uploadDroppedFiles([fakeEntry("song.mp3", 2 * MB), fakeEntry("small.txt")]);
    offDismiss();

    const pending = toasts.filter((t) => t.duration === 0);
    expect(pending.map((t) => t.message)).toEqual(["Uploading song.mp3 (2.0 MB)"]);
    expect(dismissed).toEqual([pending[0].key]);
    expect(toasts.at(-1).message).toBe("Large file uploaded: song.mp3 (2.0 MB)");
  });

  it("理由がJSONで返らない失敗はHTTPステータスで示す", async () => {
    setupAuthFetch({ uploadResponse: async () => ({ ok: false, status: 413, json: async () => { throw new Error("not json"); } }) });
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
    });

    await uploadDroppedFiles([{ file: fakeFile("big.bin"), relativePath: "d/big.bin" }]);

    expect(toasts.map((t) => t.message)).toEqual(["1 file(s) failed to upload: d/big.bin (HTTP 413)"]);
  });

  it("素のターミナル（セッション指定）ではセッション用エンドポイントへアップロードする", async () => {
    useWorkspaceStore().selectedWorkspace = "";
    const auth = setupAuthFetch({});
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
      getTerminalSessionId: () => "sess 1",
    });

    await uploadDroppedFiles([
      { file: fakeFile("a.txt"), relativePath: "a.txt" },
      { file: fakeFile("x.js"), relativePath: "dir/x.js" },
    ]);

    const uploadUrls = auth.apiFetch.mock.calls.map(([url]) => String(url)).filter((u) => u.includes("/upload"));
    expect(uploadUrls).toEqual(["/terminal/sessions/sess%201/upload", "/terminal/sessions/sess%201/upload"]);
    const listUrls = auth.apiFetch.mock.calls.map(([url]) => String(url)).filter((u) => u.includes("/files?"));
    expect(listUrls).toEqual(["/terminal/sessions/sess%201/files?path="]);
    expect(toasts.map((t) => t.message)).toEqual(["2 file(s) uploaded"]);
    expect(fileOps).toEqual([]);
  });

  it("パスプレビューで開いたディレクトリでは、open-path 用エンドポイントへ開いた場所を指定してアップロードする", async () => {
    useWorkspaceStore().selectedWorkspace = "";
    const auth = useAuthStore();
    auth.apiFetch = vi.fn(async (url) => {
      if (String(url).includes("/open-path?path=")) return jsonResponse({ directory: true, entries: [{ name: "old.txt" }] });
      return { ok: true };
    });
    const navigateToPath = vi.fn();
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "/srv/data",
      getFileContent: () => null,
      navigateToPath,
      getOpenPathSessionId: () => "sess 1",
    });

    await uploadDroppedFiles([
      { file: fakeFile("a.txt"), relativePath: "a.txt" },
      { file: fakeFile("x.js"), relativePath: "dir/x.js" },
    ]);

    const calls = auth.apiFetch.mock.calls.map(([url, init]) => [String(url), init?.body]);
    const uploads = calls.filter(([url]) => url.endsWith("/open-path/upload"));
    expect(uploads.map(([url]) => url)).toEqual(Array(2).fill("/terminal/sessions/sess%201/open-path/upload"));
    expect(uploads.map(([, body]) => body.get("path"))).toEqual(["/srv/data", "/srv/data/dir"]);
    expect(calls.filter(([url]) => url.includes("/open-path?path=")).map(([url]) => url)).toEqual(["/terminal/sessions/sess%201/open-path?path=%2Fsrv%2Fdata"]);
    expect(toasts.map((t) => t.message)).toEqual(["2 file(s) uploaded"]);
    expect(navigateToPath).toHaveBeenCalledWith("/srv/data");
  });

  it("パスプレビューで開いたディレクトリのフォルダ作成は、open-path 用エンドポイントへ作成先の絶対パスを送り、同じ場所を開き直す", async () => {
    useWorkspaceStore().selectedWorkspace = "";
    const auth = useAuthStore();
    auth.apiFetch = vi.fn(async () => ({ ok: true, json: async () => ({}) }));
    const navigateToPath = vi.fn();
    const { createDirectory } = useFileActions({
      getCurrentPath: () => "/srv/data",
      getFileContent: () => null,
      navigateToPath,
      getOpenPathSessionId: () => "sess1",
    });
    const prompt = usePrompt();

    const done = createDirectory();
    for (let i = 0; i < 50 && !prompt.visible.value; i++) await new Promise((r) => setTimeout(r, 0));
    prompt.value.value = "newdir";
    prompt.onSubmit();
    await done;

    const [url, init] = auth.apiFetch.mock.calls[0];
    expect(String(url)).toBe("/terminal/sessions/sess1/open-path/mkdir");
    expect(init.body).toEqual({ path: "/srv/data/newdir" });
    expect(toasts.map((t) => t.message)).toEqual(["Created newdir"]);
    expect(navigateToPath).toHaveBeenCalledWith("/srv/data");
  });

  it("ワークスペースもセッションも無ければ何もアップロードしない", async () => {
    useWorkspaceStore().selectedWorkspace = "";
    const auth = setupAuthFetch({});
    const { uploadDroppedFiles } = useFileActions({
      getCurrentPath: () => "",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
    });
    await uploadDroppedFiles([fakeEntry("a.txt")]);
    expect(auth.apiFetch).not.toHaveBeenCalled();
  });

  it("素のターミナルではrename / deleteもセッション用エンドポイントを使う", async () => {
    useWorkspaceStore().selectedWorkspace = "";
    const auth = useAuthStore();
    auth.apiFetch = vi.fn(async () => ({ ok: true, json: async () => ({ status: "ok" }) }));
    const navigateToPath = vi.fn();
    const { moveCurrentPath, deleteCurrentPath } = useFileActions({
      getCurrentPath: () => "dir/a.txt",
      getFileContent: () => null,
      navigateToPath,
      getTerminalSessionId: () => "sess1",
    });

    const { onOk: confirmOk } = useConfirm();
    const moving = moveCurrentPath();
    const { visible: promptVisible, value: promptValue, onSubmit } = usePrompt();
    for (let i = 0; i < 50 && !promptVisible.value; i++) await new Promise((r) => setTimeout(r, 0));
    promptValue.value = "dir/b.txt";
    onSubmit();
    await moving;
    const deleting = deleteCurrentPath();
    await waitForConfirmThen(confirmOk);
    await deleting;

    const calls = auth.apiFetch.mock.calls.map(([url, opts]) => [String(url), opts.body]);
    expect(calls).toEqual([
      ["/terminal/sessions/sess1/rename", { src: "dir/a.txt", dest: "dir/b.txt" }],
      ["/terminal/sessions/sess1/delete-file", { path: "dir/a.txt" }],
    ]);
    expect(toasts.map((t) => t.message)).toEqual(["Renamed b.txt", "Deleted a.txt"]);
  });

  it("素のターミナルではdownloadもセッション用エンドポイントを使う", async () => {
    useWorkspaceStore().selectedWorkspace = "";
    const auth = useAuthStore();
    const blob = new Blob(["x"]);
    auth.apiFetch = vi.fn(async () => ({
      ok: true,
      blob: async () => blob,
      headers: { get: () => 'attachment; filename="dir.zip"' },
    }));
    const { downloadFile } = useFileActions({
      getCurrentPath: () => "dir",
      getFileContent: () => null,
      navigateToPath: vi.fn(),
      getTerminalSessionId: () => "sess1",
    });

    await downloadFile("dir");

    expect(auth.apiFetch).toHaveBeenCalledWith("/terminal/sessions/sess1/download?path=dir");
    expect(triggerBlobDownloadMock).toHaveBeenCalledWith(blob, "dir.zip");
  });
});

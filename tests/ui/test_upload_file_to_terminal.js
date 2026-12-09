import { describe, it, expect, vi } from "vitest";
import { uploadFileToTerminal } from "../../ui/utils/upload-file-to-terminal.ts";

globalThis.WebSocket = /** @type {any} */ ({ OPEN: 1 });
const makeWs = (readyState = 1) => ({ readyState, send: vi.fn() });
const file = new File(["x"], "note.txt");
const decode = (bytes) => new TextDecoder().decode(bytes);

describe("uploadFileToTerminal", () => {
  it("保存されたパスを末尾スペース付きで入力する", async () => {
    const ws = makeWs();
    const apiFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ path: "/data/uploads/files/a-note.txt" }) });
    expect(await uploadFileToTerminal({ file, apiFetch, ws, notify: vi.fn() })).toBe(true);
    expect(apiFetch.mock.calls[0][0]).toBe("/upload-file");
    expect(decode(ws.send.mock.calls[0][0])).toBe("/data/uploads/files/a-note.txt ");
  });

  it("ソケットが閉じていればアップロードせず通知する", async () => {
    const apiFetch = vi.fn();
    const notify = vi.fn();
    expect(await uploadFileToTerminal({ file, apiFetch, ws: makeWs(0), notify })).toBe(false);
    expect(apiFetch).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("No active terminal", "error");
  });

  it("アップロード失敗時は入力せずエラー通知する", async () => {
    const ws = makeWs();
    const notify = vi.fn();
    const apiFetch = vi.fn().mockResolvedValue({ ok: false });
    expect(await uploadFileToTerminal({ file, apiFetch, ws, notify })).toBe(false);
    expect(ws.send).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith("File upload failed: Upload failed", "error");
  });
});

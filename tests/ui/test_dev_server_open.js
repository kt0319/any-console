// @vitest-environment happy-dom
// @ts-check
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useDevServerOpen } from "../../ui/composables/useDevServerOpen.ts";
import { useAuthStore } from "../../ui/stores/auth.ts";
import { on } from "../../ui/app-bridge.ts";

function jsonResponse(data) {
  return { ok: true, json: async () => data };
}

function previewSettings(enabled) {
  return jsonResponse({ enabled, https: false, auto_processes: [] });
}

describe("useDevServerOpen: プレビューのプロキシは選んだポートにだけ立てる", () => {
  let opened;
  let off;
  let auth;

  beforeEach(() => {
    setActivePinia(createPinia());
    auth = useAuthStore();
    opened = [];
    off = on("terminal:url", (payload) => opened.push(payload));
  });
  afterEach(() => off());

  it("まだプロキシが無いポートは、先に立ててから、返ってきた情報の URL を開く", async () => {
    auth.apiFetch = vi.fn(async (url) => {
      if (String(url).startsWith("/preview/ports/3000")) {
        return jsonResponse({ port: 3000, proxy_port: 23000, proxy_enabled: true, scheme: "https" });
      }
      if (url === "/settings/preview") return previewSettings(true);
      return jsonResponse([]);
    });
    const { confirmOpenDevServer } = useDevServerOpen();

    await confirmOpenDevServer({ port: 3000, proxy_port: 23000, proxy_enabled: false });

    const [url, init] = auth.apiFetch.mock.calls.find(([u]) => String(u).startsWith("/preview/ports/3000"));
    expect(url).toBe("/preview/ports/3000");
    expect(init.method).toBe("PUT");
    expect(init.body).toEqual({ enabled: true });
    expect(opened.map((o) => o.uri)).toEqual([`https://${location.hostname}:23000/`]);
  });

  it("すでにプロキシがあるポートは、立て直さずにそのまま開く", async () => {
    auth.apiFetch = vi.fn(async () => jsonResponse([]));
    const { confirmOpenDevServer } = useDevServerOpen();

    await confirmOpenDevServer({ port: 3000, proxy_port: 23000, proxy_enabled: true, scheme: "http" });

    expect(auth.apiFetch.mock.calls.filter(([url]) => String(url).startsWith("/preview/ports/3000"))).toEqual([]);
    expect(opened.map((o) => o.uri)).toEqual([`http://${location.hostname}:23000/`]);
  });

  it("プロキシを立てられなかったら、開かない", async () => {
    auth.apiFetch = vi.fn(async (url) => (url === "/settings/preview"
      ? previewSettings(true)
      : { ok: false, json: async () => ({ detail: "Cannot start preview proxy for port 3000" }) }));
    const { confirmOpenDevServer } = useDevServerOpen();

    await confirmOpenDevServer({ port: 3000, proxy_port: 23000, proxy_enabled: false });

    expect(opened).toEqual([]);
  });

  it("プレビューがオフなら、プロキシを立てず、サーバーを直接開く", async () => {
    auth.apiFetch = vi.fn(async () => previewSettings(false));
    const { confirmOpenDevServer } = useDevServerOpen();

    await confirmOpenDevServer({ port: 3000, proxy_port: 23000, proxy_enabled: false });

    expect(auth.apiFetch.mock.calls.filter(([, init]) => init?.method === "PUT")).toEqual([]);
    expect(opened).toEqual([{ uri: `http://${location.hostname}:3000/` }]);
  });

  it("止める操作は、enabled=false を送る", async () => {
    auth.apiFetch = vi.fn(async () => jsonResponse({ port: 3000, proxy_enabled: false }));
    const { stopDevServerPreview } = useDevServerOpen();

    await stopDevServerPreview(3000);

    const [url, init] = auth.apiFetch.mock.calls[0];
    expect([url, init.method, init.body]).toEqual(["/preview/ports/3000", "PUT", { enabled: false }]);
  });
});

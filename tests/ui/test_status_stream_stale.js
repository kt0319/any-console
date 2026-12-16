// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { emit } from "../../ui/app-bridge.ts";
import { useStatusStream } from "../../ui/composables/useStatusStream.ts";
import { WS_STALE_THRESHOLD_MS } from "../../ui/utils/constants.ts";

const sockets = [];
class FakeSocket {
  static OPEN = 1;
  static CLOSED = 3;
  readyState = 1;
  close = vi.fn();
  send = vi.fn();
  constructor() { sockets.push(this); }
}

describe("useStatusStream 半開き接続", () => {
  beforeAll(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
    setActivePinia(createPinia());
  });
  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("受信が続く間は維持し、途絶えたら OPEN のままでも切り離して張り直す", () => {
    useStatusStream().start();
    expect(sockets).toHaveLength(1);

    vi.advanceTimersByTime(WS_STALE_THRESHOLD_MS - 1000);
    sockets[0].onmessage({ data: JSON.stringify({ type: "ping" }) });
    vi.advanceTimersByTime(WS_STALE_THRESHOLD_MS - 1000);
    expect(sockets[0].close).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1000);
    expect(sockets[0].close).toHaveBeenCalled();
    vi.advanceTimersByTime(WS_STALE_THRESHOLD_MS / 2);
    expect(sockets).toHaveLength(2);
  });

  it("resync で OPEN の接続を捨てて即座に張り直し、全量を受け取り直せる", () => {
    const current = sockets.at(-1);
    const count = sockets.length;
    emit("status-stream:resync");
    expect(current.close).toHaveBeenCalled();
    expect(sockets).toHaveLength(count + 1);
  });
});

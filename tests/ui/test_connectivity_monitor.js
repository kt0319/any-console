// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useTerminalStore } from "../../ui/stores/terminal.ts";
import { useConnectivityMonitor } from "../../ui/composables/useConnectivityMonitor.ts";
import { on } from "../../ui/app-bridge.ts";
import { WS_STALE_THRESHOLD_MS } from "../../ui/utils/constants.ts";

describe("useConnectivityMonitor 半開き接続", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    setActivePinia(createPinia());
  });

  it("stale な OPEN タブは close を待たず tab:reconnect で即再接続させる", async () => {
    const store = useTerminalStore();
    const ws = { readyState: 1, close: vi.fn() };
    const tab = { id: 1, ws, _lastWriteAt: 1 };
    vi.spyOn(performance, "now").mockReturnValue(WS_STALE_THRESHOLD_MS + 1000);
    store.openTabs.push(tab);
    const handler = vi.fn();
    on("tab:reconnect", handler);

    await useConnectivityMonitor().checkConnectivity();

    expect(handler).toHaveBeenCalledWith({ tab: expect.objectContaining({ id: 1 }) });
  });
});

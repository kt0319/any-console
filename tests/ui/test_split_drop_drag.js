// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { setActivePinia, createPinia } from "pinia";
import { useSplitDropDrag } from "../../ui/composables/useSplitDropDrag.ts";
import { useLayoutStore } from "../../ui/stores/layout.ts";
import { SPLIT_DROP_ZONE_DELAY_MS } from "../../ui/utils/constants.ts";

describe("分割ドロップゾーンの表示待ち", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.useFakeTimers();
  });
  afterEach(() => {
    useSplitDropDrag().cancelDrag();
    vi.useRealTimers();
  });

  it("待ち時間が経つまでゾーンを出さない", () => {
    const layoutStore = useLayoutStore();
    useSplitDropDrag().beginDrag(1);
    vi.advanceTimersByTime(SPLIT_DROP_ZONE_DELAY_MS - 1);
    expect(layoutStore.isShowDropZones).toBe(false);
    vi.advanceTimersByTime(1);
    expect(layoutStore.isShowDropZones).toBe(true);
  });

  it("待ち時間内に離すと分割せず、後からゾーンも出ない", () => {
    const layoutStore = useLayoutStore();
    const splitWithDrop = vi.spyOn(layoutStore, "splitWithDrop");
    const drag = useSplitDropDrag();
    drag.beginDrag(1);
    expect(drag.finishSplitDrop({ tabId: 1, clientX: 0, clientY: 0 })).toBeNull();
    vi.advanceTimersByTime(SPLIT_DROP_ZONE_DELAY_MS);
    expect(splitWithDrop).not.toHaveBeenCalled();
    expect(layoutStore.isShowDropZones).toBe(false);
  });

  it("dragover が繰り返されても待ち時間は延びない", () => {
    const layoutStore = useLayoutStore();
    const drag = useSplitDropDrag();
    drag.startTrackingDrag(1);
    drag.scheduleDropZones();
    vi.advanceTimersByTime(SPLIT_DROP_ZONE_DELAY_MS - 1);
    drag.scheduleDropZones();
    vi.advanceTimersByTime(1);
    expect(layoutStore.isShowDropZones).toBe(true);
  });

  it("別インスタンスからの取り消しでもゾーンは出ない", () => {
    const layoutStore = useLayoutStore();
    const source = useSplitDropDrag();
    source.startTrackingDrag(1);
    source.scheduleDropZones();
    useSplitDropDrag().cancelScheduledDropZones();
    vi.advanceTimersByTime(SPLIT_DROP_ZONE_DELAY_MS);
    expect(layoutStore.isShowDropZones).toBe(false);
  });
});

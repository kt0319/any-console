import { useLayoutStore } from "../stores/layout.ts";
import { useTerminalStore } from "../stores/terminal.ts";
import { SPLIT_DROP_ZONE_DELAY_MS } from "../utils/constants.ts";

const DROP_ZONE_CLASS_RE = /\bdrop-(top-left|top-right|bottom-left|bottom-right|left|right|top|bottom|center)\b/;

// ドラッグ元（TabItem / SessionListView）と表示先（TerminalBase）が別インスタンスのためモジュールで共有する
let showTimer: ReturnType<typeof setTimeout> | null = null;

export function useSplitDropDrag() {
  const layoutStore = useLayoutStore();
  const terminalStore = useTerminalStore();

  function getDropZones() {
    return document.querySelectorAll(".split-drop-zone");
  }

  function clearHover() {
    getDropZones().forEach((zone) => zone.classList.remove("drag-over"));
  }

  function cancelScheduledDropZones() {
    if (showTimer === null) return;
    clearTimeout(showTimer);
    showTimer = null;
  }

  function scheduleDropZones() {
    if (showTimer !== null || layoutStore.isShowDropZones) return;
    showTimer = setTimeout(() => {
      showTimer = null;
      if (layoutStore.dragTabId != null) layoutStore.isShowDropZones = true;
    }, SPLIT_DROP_ZONE_DELAY_MS);
  }

  function beginDrag(tabId: number) {
    layoutStore.dragTabId = tabId;
    scheduleDropZones();
  }

  // PC（HTML5 D&D）用: ドラッグ追跡だけ開始する。タブバー上の並び替えでゾーンが出ないよう、
  // 待ち時間の開始はターミナル領域へのdragover（TerminalBase.vue）まで遅らせる
  function startTrackingDrag(tabId: number) {
    layoutStore.dragTabId = tabId;
  }

  function endDrag() {
    cancelScheduledDropZones();
    layoutStore.isShowDropZones = false;
    layoutStore.dragTabId = null;
    clearHover();
  }

  function updateHover(clientX: number, clientY: number) {
    getDropZones().forEach((zone) => {
      const rect = zone.getBoundingClientRect();
      const isInside =
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom;
      zone.classList.toggle("drag-over", isInside);
    });
  }

  function detectDropZone(clientX: number, clientY: number) {
    for (const zone of getDropZones()) {
      const rect = zone.getBoundingClientRect();
      const isInside =
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom;
      if (!isInside) continue;
      const match = zone.className.match(DROP_ZONE_CLASS_RE);
      return match ? match[1] : null;
    }
    return null;
  }

  /**
   * ドロップ確定の共通処理（ポインタ座標経由の finishSplitDrop と HTML5 DnD
   * 経由の useSplitDropZones.onDrop の両方から呼ぶ）。
   */
  function applySplitDrop(tabId: number, direction: string) {
    layoutStore.splitWithDrop(tabId, direction, terminalStore.openTabs, terminalStore.activeTabId);
    if (direction === "center" && !layoutStore.isSplitMode) {
      terminalStore.switchTab(tabId);
    }
  }

  function finishSplitDrop({ tabId, clientX, clientY }: { tabId: number, clientX: number, clientY: number }) {
    const dropDir = detectDropZone(clientX, clientY);
    endDrag();
    if (dropDir) {
      applySplitDrop(tabId, dropDir);
    }
    return dropDir;
  }

  return {
    beginDrag,
    startTrackingDrag,
    scheduleDropZones,
    cancelScheduledDropZones,
    updateHover,
    detectDropZone,
    applySplitDrop,
    finishSplitDrop,
    cancelDrag: endDrag,
    clearHover,
  };
}

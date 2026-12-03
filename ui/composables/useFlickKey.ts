import {
  LONG_PRESS_MS, FLICK_THRESHOLD,
  REPEAT_DELAY, REPEAT_INTERVAL, MIN_REPEAT_INTERVAL, REPEAT_ACCELERATION,
} from "../utils/constants.ts";
import { dominantFlickDirection, showFlickDirection } from "../utils/flick-direction.ts";

type FlickKeyDef = { key: string };

type FlickKeyOpts = {
  accelerateRepeat?: boolean,
  onLongPress?: () => void,
  longPressGuard?: () => boolean,
  onFlick?: (key: FlickKeyDef, dx: number, dy: number) => boolean | void,
};

/** フリック式キーボードのキーにタッチ/クリックハンドラを attach する（フリック・リピート・長押し・タップ）。 */
export function attachFlickKey(
  el: HTMLElement,
  resolveKey: (dx: number, dy: number, threshold: number) => FlickKeyDef | null,
  sendKey: (keyDef: FlickKeyDef) => void,
  onTap: (() => void) | null = null,
  opts: FlickKeyOpts = {},
) {
  let startX = 0, startY = 0;
  let repeatTimer: ReturnType<typeof setTimeout> | null = null;
  let repeatingKey: FlickKeyDef | null = null;
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;
  let longPressFired = false;
  let lastTouchTimestamp = 0;

  const stopRepeat = () => {
    if (repeatTimer !== null) { clearTimeout(repeatTimer); repeatTimer = null; }
    repeatingKey = null;
  };
  const cancelLongPress = () => {
    if (longPressTimer !== null) { clearTimeout(longPressTimer); longPressTimer = null; }
  };
  const scheduleRepeat = (key: FlickKeyDef, interval: number) => {
    repeatTimer = setTimeout(() => {
      sendKey(key);
      const next = opts.accelerateRepeat
        ? Math.max(MIN_REPEAT_INTERVAL, interval - REPEAT_ACCELERATION)
        : interval;
      scheduleRepeat(key, next);
    }, interval);
  };

  el.addEventListener("touchstart", (e) => {
    if (e.cancelable) e.preventDefault();
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    el.classList.add("pressed");
    stopRepeat();
    longPressFired = false;
    const onLongPress = opts.onLongPress;
    if (onLongPress && (!opts.longPressGuard || opts.longPressGuard())) {
      longPressTimer = setTimeout(() => {
        longPressTimer = null;
        longPressFired = true;
        el.classList.remove("pressed");
        onLongPress();
      }, LONG_PRESS_MS);
    }
  }, { passive: false });

  el.addEventListener("touchmove", (e) => {
    // passive:false + preventDefault でAndroidのエッジスワイプ「戻る」ジェスチャーを抑制する。
    // touchstart だけでは方向確定フェーズ（touchmove）でシステムに横取りされることがある。
    if (e.cancelable) e.preventDefault();
    const dx = e.touches[0].clientX - startX;
    const dy = e.touches[0].clientY - startY;
    const key = resolveKey(dx, dy, FLICK_THRESHOLD);
    cancelLongPress();
    showFlickDirection(el, key ? dominantFlickDirection(dx, dy) : null);
    if (!key) { stopRepeat(); return; }
    if (opts.onFlick && opts.onFlick(key, dx, dy)) { stopRepeat(); return; }
    if (repeatingKey && repeatingKey.key === key.key) return;
    stopRepeat();
    repeatingKey = key;
    sendKey(key);
    repeatTimer = setTimeout(() => scheduleRepeat(key, REPEAT_INTERVAL), REPEAT_DELAY);
  }, { passive: false });

  el.addEventListener("touchend", (e) => {
    if (e.cancelable) e.preventDefault();
    el.classList.remove("pressed");
    showFlickDirection(el, null);
    cancelLongPress();
    lastTouchTimestamp = Date.now();
    if (longPressFired) return;
    if (repeatingKey) { stopRepeat(); return; }
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    const key = resolveKey(dx, dy, FLICK_THRESHOLD);
    if (key) {
      if (opts.onFlick && opts.onFlick(key, dx, dy)) return;
      sendKey(key);
    } else if (onTap) {
      onTap();
    }
  });

  el.addEventListener("touchcancel", () => {
    el.classList.remove("pressed");
    showFlickDirection(el, null);
    stopRepeat();
    cancelLongPress();
    lastTouchTimestamp = Date.now();
  });

  // マウス（PC）クリック対応。タッチ直後の合成クリックは無視する。
  el.addEventListener("click", () => {
    if (Date.now() - lastTouchTimestamp < 500) return;
    if (onTap) onTap();
  });
}

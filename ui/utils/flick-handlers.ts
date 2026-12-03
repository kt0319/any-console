import { FLICK_THRESHOLD } from "./constants.ts";
import { resolveFlickDirection, showFlickDirection } from "./flick-direction.ts";

type FlickActions = {
  up?: () => void;
  down?: () => void;
  left?: () => void;
  right?: () => void;
  tap?: () => void;
};

export function createFlickHandlers(actions: FlickActions = {}) {
  const { tap } = actions;
  let startX = 0;
  let startY = 0;
  return {
    onStart(e: TouchEvent) {
      (e.currentTarget as HTMLElement).classList.add("pressed");
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    },
    onMove(e: TouchEvent) {
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      showFlickDirection(e.currentTarget as HTMLElement, resolveFlickDirection(dx, dy, FLICK_THRESHOLD));
    },
    onEnd(e: TouchEvent) {
      const el = e.currentTarget as HTMLElement;
      el.classList.remove("pressed");
      showFlickDirection(el, null);
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      const direction = resolveFlickDirection(dx, dy, FLICK_THRESHOLD);
      if (direction) actions[direction]?.();
      else tap?.();
    },
  };
}

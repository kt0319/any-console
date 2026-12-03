export type FlickDirection = "up" | "down" | "left" | "right";

const FLICKING_CLASS = "flicking";
const FLICK_DIRECTION_CLASSES = ["flick-dir-up", "flick-dir-down", "flick-dir-left", "flick-dir-right"];

/** 離したときのフリック判定。縦横の大きい方を向きとし、閾値以下・同値は null（タップ）。 */
export function resolveFlickDirection(dx: number, dy: number, threshold: number): FlickDirection | null {
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absY > absX && dy < -threshold) return "up";
  if (absY > absX && dy > threshold) return "down";
  if (absX > absY && dx < -threshold) return "left";
  if (absX > absY && dx > threshold) return "right";
  return null;
}

/** フリックと判定済みの移動量から向きだけを決める（縦横同値は縦）。 */
export function dominantFlickDirection(dx: number, dy: number): FlickDirection {
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? "up" : "down";
  return dx < 0 ? "left" : "right";
}

/** フリック中のキー表示（アクティブ色・向きのヒントを中央表示）を切り替える。null でタップ扱い（解除）。 */
export function showFlickDirection(el: HTMLElement, direction: FlickDirection | null) {
  const active = direction === null ? [] : [FLICKING_CLASS, `flick-dir-${direction}`];
  for (const c of [FLICKING_CLASS, ...FLICK_DIRECTION_CLASSES]) {
    if (active.includes(c)) el.classList.add(c);
    else el.classList.remove(c);
  }
}

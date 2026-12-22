import { MIN_REPEAT_INTERVAL, REPEAT_ACCELERATION } from "./constants.ts";

/** キーリピートの次の間隔。1 回送るごとに REPEAT_ACCELERATION ずつ短くし、MIN_REPEAT_INTERVAL で止める。 */
export function acceleratedRepeatInterval(interval: number): number {
  return Math.max(MIN_REPEAT_INTERVAL, interval - REPEAT_ACCELERATION);
}

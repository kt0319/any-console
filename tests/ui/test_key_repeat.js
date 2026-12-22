import { describe, it, expect } from "vitest";
import { acceleratedRepeatInterval } from "../../ui/utils/key-repeat.ts";
import { MIN_REPEAT_INTERVAL, REPEAT_ACCELERATION, REPEAT_INTERVAL } from "../../ui/utils/constants.ts";

describe("acceleratedRepeatInterval", () => {
  it("1 回ごとに REPEAT_ACCELERATION ずつ短くする", () => {
    expect(acceleratedRepeatInterval(REPEAT_INTERVAL)).toBe(REPEAT_INTERVAL - REPEAT_ACCELERATION);
  });

  it("MIN_REPEAT_INTERVAL より短くしない", () => {
    expect(acceleratedRepeatInterval(MIN_REPEAT_INTERVAL)).toBe(MIN_REPEAT_INTERVAL);
    expect(acceleratedRepeatInterval(MIN_REPEAT_INTERVAL + 1)).toBe(MIN_REPEAT_INTERVAL);
  });
});

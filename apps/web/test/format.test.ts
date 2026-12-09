import { expect, it } from "vitest";
import { minutes } from "../src/pages/take/format";

it("reads durations as words", () => {
  expect(minutes(40, 1)).toBe("40 minutes");
  expect(minutes(30, 1.25)).toBe("37 minutes 30 seconds");
  expect(minutes(30, 2)).toBe("1 hour");
  expect(minutes(60, 1.5)).toBe("1 hour 30 minutes");
  expect(minutes(1, 1)).toBe("1 minute");
  expect(minutes(120, 1)).toBe("2 hours");
  expect(minutes(0.5, 1)).toBe("30 seconds");
});

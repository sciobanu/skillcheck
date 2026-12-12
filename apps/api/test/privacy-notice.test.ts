import { expect, it } from "vitest";
import { DEFAULT_PRIVACY_NOTICE } from "../src/attempts/service.js";

it("the default notice names everything the activity report records", () => {
  for (const action of ["answers", "time you spend", "leaving or closing", "copying", "pasting", "selecting text", "screen capture key"]) {
    expect(DEFAULT_PRIVACY_NOTICE).toContain(action);
  }
});

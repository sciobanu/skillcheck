import { expect, it } from "vitest";
import { safeErrorText } from "../src/db/provision.js";

it("a failed statement is described by its database error code, never its text (it may hold a password)", () => {
  const err = Object.assign(new Error("Failed query: ALTER ROLE skillcheck_app PASSWORD 'hunter2-secret'\nparams: "), {
    query: "ALTER ROLE skillcheck_app PASSWORD 'hunter2-secret'",
    params: [],
    cause: Object.assign(new Error("role is locked"), { code: "55P03" }),
  });
  expect(safeErrorText(err)).toBe("a database statement failed (error 55P03)");
  expect(safeErrorText(new Error("connect ECONNREFUSED"))).toBe("connect ECONNREFUSED");
  expect(safeErrorText("odd")).toBe("unknown error");
});

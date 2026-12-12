import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, it } from "vitest";

// jsdom does not compute cascaded outlines; this pins that the white focus rule for the two coloured blocks exists.
it("the hero and the referral block have a white focus ring", () => {
  const css = readFileSync(resolve(process.cwd(), "src/pages/dashboard/dashboard.css"), "utf8");
  expect(css).toMatch(/\.dh\.dh :focus-visible[^{]*\{[^}]*outline:[^;]*var\(--mantine-color-white\)/);
  expect(css).toMatch(/\.rf\.rf :focus-visible[^{]*\{[^}]*outline:[^;]*var\(--mantine-color-white\)/);
});

import { expect, it } from "vitest";
import { SITE_PAGES } from "../src/site/pages";
import { render } from "../src/site/entry-server";

it("render returns each page for its path", () => {
  expect(SITE_PAGES.map((p) => p.path)).toEqual(["/", "/privacy", "/terms", "/dpa", "/subprocessors"]);

  expect(render("/")).toContain("Timed skill assessments");
  expect(render("/privacy")).toContain("Privacy policy");
  expect(render("/terms")).toContain("Terms of service");
  expect(render("/dpa")).toContain("Data-processing agreement");
  expect(render("/subprocessors")).toContain("Google Cloud");
  for (const p of SITE_PAGES.slice(1)) expect(render(p.path)).toContain("Placeholder. This text has not been reviewed");
});

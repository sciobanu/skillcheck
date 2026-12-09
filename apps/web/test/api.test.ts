import { afterEach, expect, it, vi } from "vitest";
import { deleteProject, duplicateProject, editQuestion, getProject, updateProject, uploadAssessment } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

it("URL-encodes project and question ids in every path", async () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  const edit = { title: "t", type: "RADIO" as const, options: ["a"], correctAnswers: ["a"], points: 1 };
  await getProject("a b/c");
  await updateProject("a b/c", { name: "n" });
  await duplicateProject("a b/c");
  await deleteProject("a b/c");
  await uploadAssessment("a b/c", { fileName: "f.json", assessment: {} });
  await editQuestion("a b/c", "Q 1/2", edit);
  const urls = fetchMock.mock.calls.map((c) => (c as unknown as [string])[0]);
  expect(urls).toEqual([
    "/api/projects/a%20b%2Fc",
    "/api/projects/a%20b%2Fc",
    "/api/projects/a%20b%2Fc/duplicate",
    "/api/projects/a%20b%2Fc",
    "/api/projects/a%20b%2Fc/assessment",
    "/api/projects/a%20b%2Fc/questions/Q%201%2F2",
  ]);
});

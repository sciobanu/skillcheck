import { expect, it } from "vitest";
import type { CandidateView, InvitationView } from "../src/api";
import { candidatesCsv } from "../src/pages/candidates/csv";

const invitation = (over: Partial<InvitationView> & { id: string; projectName: string }): InvitationView => ({
  opensAt: null,
  coordinator: null,
  projectId: "p-" + over.id,
  state: "invited",
  sentAt: 1,
  expiresAt: 2,
  attempts: 0,
  retakesLeft: 1,
  score: null,
  submittedAt: null,
  decision: null,
  ...over,
});
const candidate = (over: Partial<CandidateView> & { id: string; name: string; email: string }): CandidateView => ({
  extraTime: 0,
  createdAt: 1,
  invitations: [],
  ...over,
});

it("writes one line per candidate with status, projects and extra time", () => {
  const lines = candidatesCsv([
    candidate({
      id: "c1",
      name: "Ana Popescu",
      email: "ana@example.test",
      extraTime: 25,
      invitations: [
        invitation({ id: "i1", projectName: "Backend round" }),
        invitation({ id: "i2", projectName: "Sales, EMEA", state: "in_progress" }),
      ],
    }),
    candidate({ id: "c2", name: "Bob Ionescu", email: "bob@example.test" }),
  ]).split("\n");
  expect(lines).toEqual([
    "Name,Email,Status,Projects,Extra time",
    'Ana Popescu,ana@example.test,In progress,"Backend round; Sales, EMEA",+25%',
    "Bob Ionescu,bob@example.test,Not invited,,",
  ]);
});

it("candidatesCsv guards typed text", () => {
  const [, line] = candidatesCsv([
    candidate({
      id: "c1",
      name: "=cmd",
      email: "@x@example.test",
      invitations: [invitation({ id: "i1", projectName: "-Ops" })],
    }),
  ]).split("\n");
  expect(line).toBe("'=cmd,'@x@example.test,Invited,'-Ops,");
});

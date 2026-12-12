import { describe, expect, it } from "vitest";
import type { CandidateView, InvitationView } from "../src/api";
import { candidateStatus, invitationStatus } from "../src/pages/candidates/status";

const inv = (over: Partial<InvitationView> = {}): InvitationView => ({
  opensAt: null,
  coordinator: null,
  id: "i",
  projectId: "p",
  projectName: "Backend round",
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
const cand = (invitations: InvitationView[]): CandidateView => ({
  id: "c",
  name: "Ana",
  email: "ana@example.test",
  extraTime: 0,
  createdAt: 1,
  invitations,
});
const done = (over: Partial<InvitationView> = {}) =>
  inv({ state: "submitted", attempts: 1, retakesLeft: 0, score: { total: 7, max: 10, result: "ok" }, submittedAt: 3, ...over });

describe("invitation status", () => {
  it.each([
    [inv({ state: "in_progress" }), "in_progress"],
    [done(), "to_review"],
    [done({ decision: "advance" }), "advance"],
    [done({ decision: "hold" }), "hold"],
    [done({ decision: "reject" }), "reject"],
    [inv({ state: "expired" }), "expired"],
    [inv({ state: "invited" }), "invited"],
    [inv({ state: "not_sent" }), "invited"],
  ] as const)("%#", (i, status) => {
    expect(invitationStatus(i)).toBe(status);
  });
});

describe("candidate status", () => {
  it("to review shows the score", () => {
    expect(candidateStatus(cand([done()]))).toMatchObject({ status: "to_review", label: "To review · 7/10" });
  });

  it("picks the most urgent of several invitations", () => {
    const ladder = [
      inv({ state: "in_progress" }),
      done(),
      inv({ state: "expired" }),
      inv({ state: "invited" }),
      done({ decision: "advance" }),
      done({ decision: "hold" }),
      done({ decision: "reject" }),
    ];
    const expected = ["In progress", "To review · 7/10", "Expired", "Invited", "Advanced", "On hold", "Rejected"];
    for (let k = 0; k < ladder.length; k++) {
      expect(candidateStatus(cand(ladder.slice(k).reverse())).label).toBe(expected[k]);
    }
  });

  it("no invitations is not invited", () => {
    expect(candidateStatus(cand([]))).toEqual({ status: "not_invited", label: "Not invited", title: "Not invited" });
  });

  it("the title lists every project", () => {
    const c = cand([inv({ projectName: "Backend round", state: "not_sent" }), done({ projectName: "Sales round", decision: "hold" })]);
    expect(candidateStatus(c).title).toBe("Backend round: Invited (email not sent)\nSales round: On hold");
  });
});

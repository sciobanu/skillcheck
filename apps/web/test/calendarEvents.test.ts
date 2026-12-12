// Days are the browser's local days: run in a zone with a daylight-saving change and a non-zero UTC offset.
process.env.TZ = "Europe/Bucharest";

import { describe, expect, it } from "vitest";
import type { InvitationView } from "../src/api";
import { calendarEvents, eventsByDay } from "../src/pages/projects/calendarEvents";

// Bucharest is UTC+2 in December, UTC+3 in summer.
const LOCAL_DEC = (d: number, h: number, m = 0) => Date.UTC(2026, 11, d, h - 2, m);
const NOW = LOCAL_DEC(12, 10);

const inv = (over: Partial<InvitationView> = {}): InvitationView => ({
  opensAt: null,
  coordinator: null,
  id: "i1",
  projectId: "p1",
  projectName: "Backend round",
  state: "invited",
  sentAt: null,
  expiresAt: LOCAL_DEC(22, 23, 59),
  attempts: 0,
  retakesLeft: 1,
  score: null,
  submittedAt: null,
  decision: null,
  ...over,
});

const labels = (rows: { name: string; invitation: InvitationView }[], now = NOW) => calendarEvents(rows, now).map((e) => e.label);

describe("calendarEvents", () => {
  it("an invitation sent shows on its sending day, with the first name and the last name's initial", () => {
    const [invited, expires] = calendarEvents([{ name: "Noor Haddad", invitation: inv({ id: "i7", sentAt: LOCAL_DEC(2, 9, 15) }) }], NOW);
    expect(invited).toEqual({
      kind: "invited",
      at: LOCAL_DEC(2, 9, 15),
      day: "2026-12-02",
      invitationId: "i7",
      name: "Noor Haddad",
      short: "Noor H.",
      label: "Noor H. invited",
    });
    expect(expires).toMatchObject({ kind: "expires", day: "2026-12-22", label: "Noor H. link expires" });
  });

  it("an invitation never sent has no invited event", () => {
    expect(labels([{ name: "Noor Haddad", invitation: inv({ state: "not_sent", sentAt: null }) }])).toEqual(["Noor H. link expires"]);
  });

  it("a set-time start opens at its local time while it is scheduled", () => {
    const opensAt = LOCAL_DEC(15, 9);
    expect(labels([{ name: "Ben Okafor", invitation: inv({ state: "scheduled", opensAt }) }])).toEqual(["09:00 Ben O. opens", "Ben O. link expires"]);
    expect(calendarEvents([{ name: "Ben Okafor", invitation: inv({ state: "scheduled", opensAt }) }], NOW)[0]).toMatchObject({ kind: "opens", at: opensAt, day: "2026-12-15" });
  });

  it("an opening that is no longer scheduled is not shown: started, pressed or waiting for a manual start", () => {
    const opensAt = LOCAL_DEC(10, 9);
    expect(labels([{ name: "Ben Okafor", invitation: inv({ state: "invited", opensAt }) }])).toEqual(["Ben O. link expires"]);
    expect(labels([{ name: "Ben Okafor", invitation: inv({ state: "waiting", opensAt: null }) }])).toEqual(["Ben O. link expires"]);
    expect(labels([{ name: "Ben Okafor", invitation: inv({ state: "in_progress", opensAt }) }])).toEqual([]);
  });

  it("a scheduled opening already past (a stale view) is not shown", () => {
    const opensAt = LOCAL_DEC(12, 9, 59);
    expect(labels([{ name: "Ben Okafor", invitation: inv({ state: "scheduled", opensAt }) }])).toEqual(["Ben O. link expires"]);
    expect(labels([{ name: "Ben Okafor", invitation: inv({ state: "scheduled", opensAt: NOW }) }])).toEqual(["Ben O. link expires"]);
  });

  it("a submission shows on its day; in progress and submitted invitations have no link expiry", () => {
    expect(labels([{ name: "Elena Marsh", invitation: inv({ state: "submitted", submittedAt: LOCAL_DEC(9, 14) }) }])).toEqual(["Elena M. submitted"]);
    expect(labels([{ name: "Tomas Berg", invitation: inv({ state: "in_progress" }) }])).toEqual([]);
  });

  it("the link expiry shows for not started, not sent, scheduled, waiting and expired invitations; a past one says expired", () => {
    for (const state of ["invited", "not_sent", "scheduled", "waiting"] as const)
      expect(labels([{ name: "Kofi Mensah", invitation: inv({ state }) }])).toEqual(["Kofi M. link expires"]);
    expect(labels([{ name: "Ravi Menon", invitation: inv({ state: "expired", expiresAt: LOCAL_DEC(2, 23, 59) }) }])).toEqual(["Ravi M. link expired"]);
  });

  it("short names: one word stays whole, three words take the last one's initial", () => {
    expect(calendarEvents([{ name: "Cher", invitation: inv() }], NOW)[0]!.short).toBe("Cher");
    expect(calendarEvents([{ name: " Maria de Souza ", invitation: inv() }], NOW)[0]!.short).toBe("Maria S.");
  });

  it("23:59 and 00:01 the next morning are different local days, although the same UTC date", () => {
    const late = LOCAL_DEC(8, 23, 59);
    const early = LOCAL_DEC(9, 0, 1);
    expect(new Date(late).getUTCDate()).toBe(new Date(early).getUTCDate());
    const days = calendarEvents(
      [
        { name: "Kofi Mensah", invitation: inv({ id: "a", sentAt: late }) },
        { name: "Lucia Fontaine", invitation: inv({ id: "b", sentAt: early }) },
      ],
      NOW,
    ).filter((e) => e.kind === "invited");
    expect(days.map((e) => e.day)).toEqual(["2026-12-08", "2026-12-09"]);
  });

  it("the day the clocks go back (25 Oct 2026) holds events at 00:30 and 23:30", () => {
    const early = Date.UTC(2026, 9, 24, 21, 30); // 00:30 summer time
    const late = Date.UTC(2026, 9, 25, 21, 30); // 23:30 winter time
    const byDay = eventsByDay(
      calendarEvents(
        [
          { name: "Kofi Mensah", invitation: inv({ id: "a", sentAt: early, expiresAt: Date.UTC(2026, 10, 8) }) },
          { name: "Lucia Fontaine", invitation: inv({ id: "b", sentAt: late, expiresAt: Date.UTC(2026, 10, 8) }) },
        ],
        Date.UTC(2026, 9, 1),
      ),
    );
    expect(byDay.get("2026-10-25")!.map((e) => e.label)).toEqual(["Kofi M. invited", "Lucia F. invited"]);
    expect(byDay.has("2026-10-24")).toBe(false);
    expect(byDay.has("2026-10-26")).toBe(false);
  });
});

describe("eventsByDay", () => {
  it("orders each day by time, then by name", () => {
    const at = LOCAL_DEC(8, 10);
    const byDay = eventsByDay(
      calendarEvents(
        [
          { name: "Lucia Fontaine", invitation: inv({ id: "a", sentAt: at }) },
          { name: "Daniel Okoro", invitation: inv({ id: "b", state: "submitted", submittedAt: LOCAL_DEC(8, 9) }) },
          { name: "Kofi Mensah", invitation: inv({ id: "c", sentAt: at }) },
          { name: "Ben Okafor", invitation: inv({ id: "d", sentAt: LOCAL_DEC(8, 18) }) },
        ],
        NOW,
      ),
    );
    expect(byDay.get("2026-12-08")!.map((e) => e.label)).toEqual(["Daniel O. submitted", "Kofi M. invited", "Lucia F. invited", "Ben O. invited"]);
    expect([...byDay.keys()]).toEqual(["2026-12-08", "2026-12-22"]);
  });
});

import { describe, expect, it } from "vitest";
import { invitationIcs } from "../src/email/ics.js";

const START = Date.UTC(2026, 11, 15, 7, 0);
const event = (over: Partial<Parameters<typeof invitationIcs>[0]> = {}) =>
  invitationIcs({
    uid: "invitation-0000@app.example",
    start: START,
    minutes: 60,
    summary: "Backend screening",
    description: "Acme assessment on Vettora. Open your personal link from the invitation email.",
    organizer: "hello@example.test",
    attendee: "bea@example.test",
    now: Date.UTC(2026, 11, 12, 9, 30, 5),
    ...over,
  });

/** RFC 5545 3.1: a CRLF followed by one space or tab is removed. */
const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, "");
/** The value of a property, unfolded, as written (still escaped). */
const valueOf = (ics: string, name: string) =>
  unfold(ics)
    .split("\r\n")
    .find((l) => l.startsWith(`${name}:`))!
    .slice(name.length + 1);
/** RFC 5545 3.3.11, read back. */
const unescape = (v: string) => v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));

function expectWellFormed(ics: string) {
  expect(ics.endsWith("\r\n")).toBe(true);
  // No bare CR or LF.
  expect(ics.replace(/\r\n/g, "")).not.toMatch(/[\r\n]/);
  for (const line of ics.slice(0, -2).split("\r\n")) expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
}

describe("invitationIcs", () => {
  it("is one REQUEST event in UTC, an hour long, with a stable UID", () => {
    const ics = event();
    expectWellFormed(ics);
    expect(ics.split("\r\n")).toEqual([
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Vettora//Invitation//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:REQUEST",
      "BEGIN:VEVENT",
      "UID:invitation-0000@app.example",
      "DTSTAMP:20261212T093005Z",
      "DTSTART:20261215T070000Z",
      "DTEND:20261215T080000Z",
      "SUMMARY:Backend screening",
      "DESCRIPTION:Acme assessment on Vettora. Open your personal link from the in",
      " vitation email.",
      "ORGANIZER:mailto:hello@example.test",
      "ATTENDEE;RSVP=FALSE:mailto:bea@example.test",
      "END:VEVENT",
      "END:VCALENDAR",
      "",
    ]);
    expect(event()).toBe(ics);
    expect(ics).not.toContain("URL");
  });

  it("escapes text and reads back the same", () => {
    const summary = 'Backend; round, "A"\nline2 – ȘȚ \\ end';
    const ics = event({ summary });
    expectWellFormed(ics);
    expect(valueOf(ics, "SUMMARY")).toBe('Backend\\; round\\, "A"\\nline2 – ȘȚ \\\\ end');
    expect(unescape(valueOf(ics, "SUMMARY"))).toBe(summary);
  });

  it("folds long text at 75 octets, never inside a character, and unfolds intact", () => {
    const summary = `${"Senior backend engineer, round 2; ".repeat(6)}ȘȚ€😀`.repeat(2).slice(0, 300);
    expect(summary.length).toBe(300);
    const ics = event({ summary });
    expectWellFormed(ics);
    expect(ics.split("\r\n").filter((l) => l.startsWith(" ")).length).toBeGreaterThan(3);
    // Every folded line is valid UTF-8 on its own.
    for (const line of ics.split("\r\n")) expect(Buffer.from(line, "utf8").toString("utf8")).toBe(line);
    expect(ics).not.toContain("�");
    expect(unescape(valueOf(ics, "SUMMARY"))).toBe(summary);
  });

  it("drops control characters text can't hold", () => {
    const ics = event({ summary: "Back\u0000end\u0007 \r\nround" });
    expect(unescape(valueOf(ics, "SUMMARY"))).toBe("Backend \nround");
  });
});

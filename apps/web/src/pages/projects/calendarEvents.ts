import type { InvitationView } from "../../api";
import { localDate } from "../candidates/StartOptions";

export type CalendarEventKind = "invited" | "opens" | "submitted" | "expires";
export type CalendarEvent = {
  kind: CalendarEventKind;
  at: number;
  /** yyyy-mm-dd in the user's own time zone. */
  day: string;
  invitationId: string;
  name: string;
  /** First name and the last name's initial: "Noor H.". */
  short: string;
  label: string;
};

/** The link column shows an expiry for these; in progress and submitted invitations have none. */
const EXPIRING = new Set<InvitationView["state"]>(["invited", "not_sent", "scheduled", "waiting", "expired"]);

const shortName = (name: string) => {
  const words = name.trim().split(/\s+/);
  return words.length > 1 ? `${words[0]} ${words[words.length - 1]![0]}.` : words[0]!;
};

const pad = (n: number) => String(n).padStart(2, "0");
/** "09:00" in the user's own time. */
export const hhmm = (t: number) => `${pad(new Date(t).getHours())}:${pad(new Date(t).getMinutes())}`;

/** The text of an event, with the short name (chips) or the full name (popover, agenda, the day's description). */
export function eventText(e: Pick<CalendarEvent, "kind" | "at">, who: string, now: number): string {
  switch (e.kind) {
    case "invited":
      return `${who} invited`;
    case "opens":
      return `${hhmm(e.at)} ${who} opens`;
    case "submitted":
      return `${who} submitted`;
    case "expires":
      return e.at < now ? `${who} link expired` : `${who} link expires`;
  }
}

/**
 * What happened, or will happen, on which day: invitations sent, set-time openings still ahead, submissions and link
 * expiries. Manual starts have no date and give no event.
 */
export function calendarEvents(rows: { name: string; invitation: InvitationView }[], now: number): CalendarEvent[] {
  return rows.flatMap(({ name, invitation: i }) => {
    const short = shortName(name);
    const event = (kind: CalendarEventKind, at: number): CalendarEvent => ({
      kind,
      at,
      day: localDate(at),
      invitationId: i.id,
      name,
      short,
      label: eventText({ kind, at }, short, now),
    });
    return [
      ...(i.sentAt !== null ? [event("invited", i.sentAt)] : []),
      // After opening, the view can't tell a set time from a pressed Start: only openings still ahead are shown
      // (a view loaded before the opening may still say "scheduled").
      ...(i.state === "scheduled" && i.opensAt !== null && i.opensAt > now ? [event("opens", i.opensAt)] : []),
      ...(i.submittedAt !== null ? [event("submitted", i.submittedAt)] : []),
      ...(EXPIRING.has(i.state) ? [event("expires", i.expiresAt)] : []),
    ];
  });
}

/** The events of each day, days in order, each day ordered by time, then by name. */
export function eventsByDay(events: CalendarEvent[]): Map<string, CalendarEvent[]> {
  const byDay = new Map<string, CalendarEvent[]>();
  for (const e of [...events].sort((a, b) => a.at - b.at || a.name.localeCompare(b.name))) {
    const list = byDay.get(e.day);
    if (list) list.push(e);
    else byDay.set(e.day, [e]);
  }
  return byDay;
}

/** iCalendar (RFC 5545) for an invitation with a set start, sent with its email as a meeting request (RFC 5546). */

const CRLF = "\r\n";
/** A content line's longest length in octets, line break excluded (RFC 5545 3.1). */
const MAX_OCTETS = 75;

/** 20261215T070000Z: a UTC date-time (RFC 5545 3.3.5, form 2). */
const utc = (t: number) => new Date(t).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/**
 * A TEXT value (RFC 5545 3.3.11): backslash, semicolon and comma escaped, line breaks as \n, and other control
 * characters, which TEXT can't hold, left out.
 */
function text(v: string): string {
  return v
    .replace(/\r\n|\r|\n/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
    .replace(/[\\;,]/g, (c) => `\\${c}`)
    .replace(/\n/g, "\\n");
}

/** Folds a content line into lines of at most 75 octets, each continuation starting with a space. */
function fold(line: string): string {
  const lines: string[] = [];
  let current = "";
  let octets = 0;
  // By code point, so a character's UTF-8 bytes stay on one line.
  for (const ch of line) {
    const size = Buffer.byteLength(ch, "utf8");
    if (octets + size > MAX_OCTETS) {
      lines.push(current);
      current = " ";
      octets = 1;
    }
    current += ch;
    octets += size;
  }
  lines.push(current);
  return lines.join(CRLF);
}

/**
 * One event at the invitation's start. It carries no link: the personal link stays only in the email body, as a
 * calendar entry is often shared or synced further.
 */
export function invitationIcs(e: {
  uid: string;
  start: number;
  minutes: number;
  summary: string;
  description: string;
  organizer: string;
  attendee: string;
  now: number;
}): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Vettora//Invitation//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:${e.uid}`,
    `DTSTAMP:${utc(e.now)}`,
    `DTSTART:${utc(e.start)}`,
    `DTEND:${utc(e.start + e.minutes * 60_000)}`,
    `SUMMARY:${text(e.summary)}`,
    `DESCRIPTION:${text(e.description)}`,
    `ORGANIZER:mailto:${e.organizer}`,
    `ATTENDEE;RSVP=FALSE:mailto:${e.attendee}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .map((l) => fold(l) + CRLF)
    .join("");
}

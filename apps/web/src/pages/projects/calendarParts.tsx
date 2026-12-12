import { Badge, Group, Stack, Text, type MantineColor } from "@mantine/core";
import { hhmm, type CalendarEvent, type CalendarEventKind } from "./calendarEvents";

/** Parts shared by the calendar card and its lazily loaded month grid. */

export const COLOR: Record<CalendarEventKind, MantineColor> = { invited: "blue", opens: "yellow", submitted: "grape", expires: "red" };
export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** yyyy-mm-dd → the local Date at its midnight. */
export const dateOf = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
};
/** "15 Jan" */
export const short = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]!.slice(0, 3)}`;
/** "Fri, 15 Jan" */
export const dayTitle = (day: string) => `${WEEKDAYS[dateOf(day).getDay()]}, ${short(dateOf(day))}`;

/** The badge of an event where the full name stands next to it (popover, agenda). */
const kindLabel = (e: CalendarEvent, now: number) =>
  e.kind === "invited"
    ? "Invited"
    : e.kind === "submitted"
      ? "Submitted"
      : e.kind === "opens"
        ? `Opens ${hhmm(e.at)}`
        : e.at < now
          ? "Link expired"
          : "Link expires";

export function EventList({ events, now }: { events: CalendarEvent[]; now: number }) {
  return (
    <Stack component="ul" gap={6} m={0} p={0} style={{ listStyle: "none" }}>
      {events.map((e) => (
        <Group component="li" key={`${e.invitationId}-${e.kind}`} gap="xs" wrap="nowrap">
          <Badge size="sm" variant="light" color={COLOR[e.kind]}>
            {kindLabel(e, now)}
          </Badge>
          <Text size="sm">{e.name}</Text>
        </Group>
      ))}
    </Stack>
  );
}

import "@mantine/schedule/styles.layer.css";
import { Badge, Button, Popover, Text, UnstyledButton } from "@mantine/core";
import { MonthView, type ScheduleEventData } from "@mantine/schedule";
import { useId, useState } from "react";
import { eventText, type CalendarEvent } from "./calendarEvents";
import { COLOR, dateOf, dayTitle, EventList, MONTHS } from "./calendarParts";

/** A cell shows up to this many events; with more, one fewer and "+N more". */
const PER_DAY = 3;
const count = (n: number) => (n === 0 ? "no events" : n === 1 ? "1 event" : `${n} events`);

function MoreEvents({ day, events, now, onList }: { day: string; events: CalendarEvent[]; now: number; onList: () => void }) {
  const [opened, setOpened] = useState(false);
  const titleId = useId();
  const hidden = events.length - (PER_DAY - 1);
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" trapFocus returnFocus withinPortal>
      <Popover.Target>
        <UnstyledButton className="cal-more" aria-label={`+${hidden} more on ${dayTitle(day)}`} onClick={() => setOpened((o) => !o)}>
          +{hidden} more
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown aria-labelledby={titleId}>
        <Text id={titleId} fw={600} mb="xs">
          {`${dayTitle(day)} ${dateOf(day).getFullYear()}: ${events.length} events`}
        </Text>
        <EventList events={events} now={now} />
        <Button
          variant="light"
          size="xs"
          mt="sm"
          onClick={() => {
            setOpened(false);
            onList();
          }}
        >
          List these candidates
        </Button>
      </Popover.Dropdown>
    </Popover>
  );
}

type Payload = { event?: CalendarEvent; more?: CalendarEvent[]; day: string };

/**
 * The month grid (MonthView from @mantine/schedule, with our chips). Loaded lazily with the calendar, so the
 * schedule package and its styles stay out of the pages and views that don't show it.
 */
export function CalendarMonth({
  label,
  month,
  byDay,
  day,
  today,
  now,
  onPick,
  onDay,
}: {
  /** The grid's name: "December 2026". */
  label: string;
  /** yyyy-mm-01 */
  month: string;
  byDay: Map<string, CalendarEvent[]>;
  day: string | null;
  today: string;
  now: number;
  onPick: (day: string) => void;
  onDay: (day: string) => void;
}) {
  const scheduleEvents: ScheduleEventData<Payload>[] = [...byDay].flatMap(([d, list]) => {
    if (!d.startsWith(month.slice(0, 7))) return [];
    const span = { start: `${d} 00:00:00`, end: `${d} 23:59:59` };
    const chips = (list.length > PER_DAY ? list.slice(0, PER_DAY - 1) : list).map((e) => ({
      id: `${e.invitationId}-${e.kind}`,
      title: e.label,
      color: COLOR[e.kind],
      payload: { event: e, day: d },
      ...span,
    }));
    return list.length > PER_DAY ? [...chips, { id: `more-${d}`, title: "", color: "gray", payload: { more: list, day: d }, ...span }] : chips;
  });

  return (
    <MonthView
      role="group"
      aria-label={label}
      date={month}
      withHeader={false}
      firstDayOfWeek={1}
      withOutsideDays={false}
      maxEventsPerDay={PER_DAY}
      events={scheduleEvents}
      classNames={{ monthViewDay: "cal-day", monthViewDayLabel: "cal-label" }}
      onDayClick={(d) => onPick(d)}
      getDayProps={(d) => {
        const list = byDay.get(d) ?? [];
        const date = dateOf(d);
        return {
          "aria-label": `${date.getDate()} ${MONTHS[date.getMonth()]}, ${count(list.length)}${d === today ? ", today" : ""}`,
          "aria-pressed": d === day,
          // The chips carry short names; the day's description has the full ones.
          title: list.length ? list.map((e) => eventText(e, e.name, now)).join(", ") : undefined,
          mod: { picked: d === day },
        };
      }}
      renderEvent={(event, props) => {
        const { event: e, more, day: d } = (event.payload ?? {}) as Payload;
        return more ? (
          <div style={props.style} className="cal-slot">
            <MoreEvents day={d} events={more} now={now} onList={() => onDay(d)} />
          </div>
        ) : (
          <div style={props.style} className="cal-slot cal-chip" aria-hidden>
            <Badge size="sm" variant="light" color={COLOR[e!.kind]} maw="100%">
              {event.title}
            </Badge>
          </div>
        );
      }}
    />
  );
}

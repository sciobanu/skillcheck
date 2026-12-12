import "@mantine/schedule/styles.layer.css";
import "./calendar.css";
import { ActionIcon, Badge, Box, Button, Collapse, Group, Paper, Popover, Stack, Text, Title, UnstyledButton, type MantineColor } from "@mantine/core";
import { useLocalStorage, useMediaQuery } from "@mantine/hooks";
import { MonthView, type ScheduleEventData } from "@mantine/schedule";
import { useId, useState } from "react";
import { Icon } from "../../ui/Icon";
import { localDate } from "../candidates/StartOptions";
import { eventsByDay, eventText, hhmm, type CalendarEvent, type CalendarEventKind } from "./calendarEvents";

const COLOR: Record<CalendarEventKind, MantineColor> = { invited: "blue", opens: "yellow", submitted: "grape", expires: "red" };
const LEGEND: [CalendarEventKind, string][] = [
  ["invited", "Invited"],
  ["opens", "Opens (set time)"],
  ["submitted", "Submitted"],
  ["expires", "Link expires"],
];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** A cell shows up to this many events; with more, one fewer and "+N more". */
const PER_DAY = 3;

/** yyyy-mm-dd → the local Date at its midnight. */
const dateOf = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
};
const addDays = (day: string, n: number) => {
  const d = dateOf(day);
  d.setDate(d.getDate() + n);
  return localDate(d.getTime());
};
const addMonths = (month: string, n: number) => {
  const d = dateOf(month);
  return localDate(new Date(d.getFullYear(), d.getMonth() + n, 1).getTime());
};
const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const mondayOf = (day: string) => addDays(day, -((dateOf(day).getDay() + 6) % 7));
const short = (d: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]!.slice(0, 3)}`;
const monthTitle = (month: string) => `${MONTHS[dateOf(month).getMonth()]} ${dateOf(month).getFullYear()}`;
/** "7 – 13 Dec 2026", "28 Dec 2026 – 3 Jan 2027" */
const weekTitle = (monday: string) => {
  const a = dateOf(monday);
  const b = dateOf(addDays(monday, 6));
  if (a.getFullYear() !== b.getFullYear()) return `${short(a)} ${a.getFullYear()} – ${short(b)} ${b.getFullYear()}`;
  return `${a.getMonth() === b.getMonth() ? a.getDate() : short(a)} – ${short(b)} ${b.getFullYear()}`;
};
/** "Fri, 15 Jan" */
const dayTitle = (day: string) => `${WEEKDAYS[dateOf(day).getDay()]}, ${short(dateOf(day))}`;
const count = (n: number) => (n === 0 ? "no events" : n === 1 ? "1 event" : `${n} events`);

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

function EventList({ events, now }: { events: CalendarEvent[]; now: number }) {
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

function MoreEvents({ day, events, now, onList }: { day: string; events: CalendarEvent[]; now: number; onList: () => void }) {
  const [opened, setOpened] = useState(false);
  const titleId = useId();
  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-start" shadow="md" trapFocus returnFocus withinPortal>
      <Popover.Target>
        <UnstyledButton className="cal-more" onClick={() => setOpened((o) => !o)}>
          +{events.length - (PER_DAY - 1)} more
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown aria-labelledby={titleId}>
        <Text id={titleId} fw={600} mb="xs">
          {`${dayTitle(day)} ${dateOf(day).getFullYear()}`}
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

/** The Candidates tab's month calendar: who was invited, opens, submitted or whose link expires on which day. */
export function CandidatesCalendar({ events, day, onDay }: { events: CalendarEvent[]; day: string | null; onDay: (day: string | null) => void }) {
  const now = Date.now();
  const today = localDate(now);
  const [month, setMonth] = useState(() => monthOf(today));
  const [monday, setMonday] = useState(() => mondayOf(today));
  const [shown, setShown] = useLocalStorage({ key: "vettora.projectCalendar", defaultValue: true, getInitialValueInEffect: false });
  const narrow = useMediaQuery("(max-width: 700px)", false, { getInitialValueInEffect: false });
  const byDay = eventsByDay(events);

  const inMonth = events.filter((e) => e.day.startsWith(month.slice(0, 7)));
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => byDay.has(d));
  const pick = (d: string) => onDay(d === day ? null : d);
  // Moving to another month or week clears the picked day.
  const goMonth = (m: string) => {
    if (m === month) return;
    setMonth(m);
    if (day) onDay(null);
  };
  const goWeek = (w: string) => {
    if (w === monday) return;
    setMonday(w);
    if (day) onDay(null);
  };
  const toToday = () => (narrow ? goWeek(mondayOf(today)) : goMonth(monthOf(today)));
  const step = (n: number) => (narrow ? goWeek(addDays(monday, 7 * n)) : goMonth(addMonths(month, n)));

  const title = narrow ? weekTitle(monday) : `Calendar · ${monthTitle(month)}`;
  const tally = (narrow ? events.filter((e) => e.day.startsWith(monthOf(monday).slice(0, 7))) : inMonth).reduce(
    (n, e) => ({ ...n, [e.kind]: n[e.kind] + 1 }),
    { invited: 0, opens: 0, submitted: 0, expires: 0 } as Record<CalendarEventKind, number>,
  );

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

  const empty = (what: string, over = false) => (
    <Stack className={over ? "cal-empty cal-empty-over" : "cal-empty"} align="center" gap={4} p="md">
      <Text fw={600}>Nothing in {what}</Text>
      <Text size="sm" c="dimmed" ta="center">
        Invitations sent, set-time starts, submissions and link expiries show up here.
      </Text>
      <Button size="xs" variant="default" mt="xs" onClick={toToday}>
        Back to today
      </Button>
    </Stack>
  );

  return (
    <Paper withBorder radius="lg" p="md" mb="md">
      <Group gap="xs" wrap="nowrap">
        <Icon name="calendar" size={20} />
        <Title order={3} size="h4" style={{ flex: 1 }}>
          {title}
        </Title>
        {shown ? (
          <>
            <Button size="xs" variant="default" onClick={toToday}>
              Today
            </Button>
            <ActionIcon variant="subtle" color="gray" size="lg" aria-label={narrow ? "Previous week" : "Previous month"} onClick={() => step(-1)}>
              <Icon name="chevron_left" size={18} />
            </ActionIcon>
            <ActionIcon variant="subtle" color="gray" size="lg" aria-label={narrow ? "Next week" : "Next month"} onClick={() => step(1)}>
              <Icon name="chevron_right" size={18} />
            </ActionIcon>
          </>
        ) : (
          <Text size="sm" c="dimmed">
            {`Invited ${tally.invited} · Opens ${tally.opens} · Submitted ${tally.submitted} · Link expires ${tally.expires}`}
          </Text>
        )}
        <ActionIcon
          variant="subtle"
          color="gray"
          size="lg"
          aria-label={shown ? "Hide calendar" : "Show calendar"}
          aria-expanded={shown}
          onClick={() => setShown(!shown)}
        >
          <Icon name={shown ? "chevron_up" : "chevron_down"} size={18} />
        </ActionIcon>
      </Group>
      <Collapse expanded={shown}>
        {narrow ? (
          weekDays.length === 0 ? (
            empty(weekTitle(monday))
          ) : (
            <Stack component="ul" aria-label={weekTitle(monday)} gap="md" mt="md" p={0} style={{ listStyle: "none" }}>
              {weekDays.map((d) => (
                <li key={d}>
                  <Group gap="xs" mb={6}>
                    <UnstyledButton className="cal-agenda-day" aria-pressed={d === day} fw={600} onClick={() => pick(d)}>
                      {dayTitle(d)}
                    </UnstyledButton>
                    {d === today && (
                      <Badge size="sm" variant="outline">
                        Today
                      </Badge>
                    )}
                  </Group>
                  <EventList events={byDay.get(d)!} now={now} />
                </li>
              ))}
            </Stack>
          )
        ) : (
          <Box pos="relative" mt="md">
            <MonthView
              date={month}
              withHeader={false}
              firstDayOfWeek={1}
              withOutsideDays={false}
              maxEventsPerDay={PER_DAY}
              events={scheduleEvents}
              classNames={{ monthViewDay: "cal-day", monthViewDayLabel: "cal-label" }}
              onDayClick={(d) => pick(d)}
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
            {inMonth.length === 0 && empty(monthTitle(month), true)}
          </Box>
        )}
        <Group gap="md" mt="sm" className="cal-legend">
          {LEGEND.map(([kind, text]) => (
            <Group key={kind} gap={6}>
              <Box className="cal-dot" bg={`${COLOR[kind]}.6`} aria-hidden />
              <Text size="sm" c="dimmed">
                {text}
              </Text>
            </Group>
          ))}
          <Text size="sm" c="dimmed">
            Manual starts have no date, so they are not shown. Click a day to list only its candidates.
          </Text>
        </Group>
      </Collapse>
    </Paper>
  );
}

import "./calendar.css";
import { ActionIcon, Badge, Box, Button, Collapse, Group, Paper, Stack, Text, Title, UnstyledButton } from "@mantine/core";
import { useLocalStorage, useMediaQuery } from "@mantine/hooks";
import { lazy, Suspense, useState } from "react";
import { Icon } from "../../ui/Icon";
import { StateLoading } from "../../ui/StateCard";
import { localDate } from "../candidates/StartOptions";
import { eventsByDay, type CalendarEvent, type CalendarEventKind } from "./calendarEvents";
import { COLOR, dateOf, dayTitle, EventList, MONTHS, short } from "./calendarParts";

// The month grid brings @mantine/schedule and its styles: loaded only when the calendar shows.
const CalendarMonth = lazy(() => import("./CalendarMonth").then((m) => ({ default: m.CalendarMonth })));

const LEGEND: [CalendarEventKind, string][] = [
  ["invited", "Invited"],
  ["opens", "Opens (set time)"],
  ["submitted", "Submitted"],
  ["expires", "Link expires"],
];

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
const monthTitle = (month: string) => `${MONTHS[dateOf(month).getMonth()]} ${dateOf(month).getFullYear()}`;
/** "7 – 13 Dec 2026", "28 Dec 2026 – 3 Jan 2027" */
const weekTitle = (monday: string) => {
  const a = dateOf(monday);
  const b = dateOf(addDays(monday, 6));
  if (a.getFullYear() !== b.getFullYear()) return `${short(a)} ${a.getFullYear()} – ${short(b)} ${b.getFullYear()}`;
  return `${a.getMonth() === b.getMonth() ? a.getDate() : short(a)} – ${short(b)} ${b.getFullYear()}`;
};

/** The Candidates tab's month calendar: who was invited, opens, submitted or whose link expires on which day. */
export function CandidatesCalendar({ events, day, onDay }: { events: CalendarEvent[]; day: string | null; onDay: (day: string | null) => void }) {
  const now = Date.now();
  const today = localDate(now);
  const [month, setMonth] = useState(() => monthOf(today));
  const [monday, setMonday] = useState(() => mondayOf(today));
  const [shown, setShown] = useLocalStorage({ key: "vettora.projectCalendar", defaultValue: true, getInitialValueInEffect: false });
  // Once shown, the grid stays mounted so that hiding it can animate.
  const [loaded, setLoaded] = useState(shown);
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

  const empty = (what: string, over = false) => (
    <Stack className={over ? "cal-empty cal-empty-over" : "cal-empty"} align="center" gap={4} p="md">
      <Text fw={600}>Nothing in {what}</Text>
      <Text size="sm" c="dimmed" ta="center">
        Invitations sent, set-time starts, submissions and link expiries show up here.
      </Text>
      {/* On today's month (week) itself there is nowhere to go back to. */}
      {(narrow ? monday !== mondayOf(today) : month !== monthOf(today)) && (
        <Button size="xs" variant="default" mt="xs" onClick={toToday}>
          Back to today
        </Button>
      )}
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
          onClick={() => {
            setShown(!shown);
            setLoaded(true);
          }}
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
                    <Title order={4} size="sm">
                      <UnstyledButton
                        className="cal-agenda-day"
                        aria-label={`${dayTitle(d)}: list only these candidates`}
                        aria-pressed={d === day}
                        fw={600}
                        onClick={() => pick(d)}
                      >
                        {dayTitle(d)}
                      </UnstyledButton>
                    </Title>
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
          loaded && (
            <Box pos="relative" mt="md">
              <Suspense fallback={<StateLoading text="Loading the calendar…" />}>
                <CalendarMonth label={monthTitle(month)} month={month} byDay={byDay} day={day} today={today} now={now} onPick={pick} onDay={onDay} />
              </Suspense>
              {inMonth.length === 0 && empty(monthTitle(month), true)}
            </Box>
          )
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

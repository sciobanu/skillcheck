import { Box, Group, Paper, SimpleGrid, Text, Title, Tooltip } from "@mantine/core";
import type { PlatformLastWeek } from "../../api";
import "./platform.css";

type Series = "organizations" | "projects" | "candidates";
const SERIES: Array<[Series, string, string]> = [
  ["organizations", "New organizations", "organizations signed up"],
  ["projects", "New projects", "projects created"],
  ["candidates", "New candidates", "candidates added"],
];

/** `2026-12-07` → `Mon Dec 7`, the UTC day as written. */
const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });

/** One series: the week's total, the change on the week before, and a bar per day. */
function Tile({ title, noun, values, previous, days }: { title: string; noun: string; values: number[]; previous: number; days: string[] }) {
  const total = values.reduce((s, v) => s + v, 0);
  const top = Math.max(...values, 1);
  const diff = total - previous;
  const change = `${diff >= 0 ? "+" : "−"}${Math.abs(diff)} vs the 7 days before`;
  return (
    <Paper component="figure" m={0} p="md" aria-label={`${title}: ${total} in the last 7 days, ${change}. By day: ${days.map((d, i) => `${dayLabel(d)} ${values[i]}`).join(", ")}`}>
      <Box component="figcaption" mb="md">
        <Text size="sm" c="dimmed">{title}</Text>
        <Group gap="xs" align="baseline">
          <Text component="b" fz={32} lh={1.1} fw={400}>{total}</Text>
          <Text size="sm" c="dimmed">{change}</Text>
        </Group>
      </Box>
      <ul className="pl-cols" aria-hidden="true">
        {days.map((d, i) => (
          <Tooltip key={d} label={`${dayLabel(d)}: ${values[i]} ${noun}`}>
            <li>
              <span className="pl-bw">
                <span className="pl-bar" style={{ height: `${(values[i]! / top) * 100}%` }} />
              </span>
              <Text component="span" size="xs" c="dimmed">{dayLabel(d).slice(0, 1)}</Text>
            </li>
          </Tooltip>
        ))}
      </ul>
    </Paper>
  );
}

/** The last 7 days across all companies: new organizations, projects and candidates per day. */
export function LastWeek({ data }: { data: PlatformLastWeek }) {
  const first = data.days[0]!;
  const last = data.days[data.days.length - 1]!;
  return (
    <Paper component="section" aria-labelledby="lw-h" p="lg" mb={32}>
      <Title order={2} id="lw-h">Last week</Title>
      <Text c="dimmed" size="sm" mb="md">{short(first)} – {short(last)}, across all companies. Hover a bar for that day.</Text>
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {SERIES.map(([key, title, noun]) => (
          <Tile key={key} title={title} noun={noun} values={data[key]} previous={data.previous[key]} days={data.days} />
        ))}
      </SimpleGrid>
    </Paper>
  );
}

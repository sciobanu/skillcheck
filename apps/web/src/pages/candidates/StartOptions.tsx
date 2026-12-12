import { Avatar, Badge, Box, Checkbox, Group, Radio, Select, Stack, Text } from "@mantine/core";
import { DatePickerInput, DateTimePicker } from "@mantine/dates";
import "@mantine/dates/styles.layer.css";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { getMembers, type InviteOptions, type StartChoice } from "../../api";
import { useMe } from "../../shell/useMe";
import { Icon } from "../../ui/Icon";
import { initials } from "../../ui/MenuButton";

const DAY_MS = 24 * 3600 * 1000;
/** A set start picked for today must leave this long. */
const MIN_LEAD_MS = 5 * 60 * 1000;
/** The link's usual life, as the hint says. */
const DEFAULT_DAYS = 14;

export type StartMode = StartChoice["mode"];
export type StartForm = {
  mode: StartMode;
  date: string;
  time: string;
  expiry: string;
  expiryTouched: boolean;
  coordinatorId: string;
  /** Attach a calendar invite to the email; asked only for a set time. */
  calendarInvite: boolean;
};

const pad = (n: number) => String(n).padStart(2, "0");
/** yyyy-mm-dd in the user's own time zone. */
export const localDate = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const at = (date: string, time: string) => new Date(`${date}T${time || "00:00"}`).getTime();
/** The end of a local day: a link "expires on" that date, so it works all of it. */
const endOf = (date: string) => new Date(`${date}T23:59:59`).getTime();

export const zoneName = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

export function initialStart(coordinatorId = ""): StartForm {
  const now = Date.now();
  return { mode: "manual", date: localDate(now + DAY_MS), time: "09:00", expiry: localDate(now + DEFAULT_DAYS * DAY_MS), expiryTouched: false, coordinatorId, calendarInvite: true };
}

/** The expiry shown while the user hasn't picked one: 14 days from today, or from the start for a set time. */
function shownExpiry(f: StartForm): string {
  if (f.expiryTouched) return f.expiry;
  const from = f.mode === "at" && f.date ? at(f.date, f.time) : Date.now();
  return localDate(from + DEFAULT_DAYS * DAY_MS);
}

/**
 * The start choice, checked; alone for changing the start of an invitation that hasn't opened, with the calendar
 * invite for a new invitation (sent only with a set time).
 */
export function startChoiceOf(
  f: Pick<StartForm, "mode" | "date" | "time">,
  extra: { calendarInvite?: boolean } = {},
): StartChoice | string {
  if (f.mode !== "at") return { mode: f.mode };
  if (!f.date || !f.time) return "Pick the date and time it opens.";
  const t = at(f.date, f.time);
  if (!Number.isFinite(t) || t < Date.now() + MIN_LEAD_MS) return "Pick a start time at least 5 minutes from now.";
  return extra.calendarInvite === undefined ? { mode: "at", at: t } : { mode: "at", at: t, calendarInvite: extra.calendarInvite };
}

/** The invite options the form gives, or the problem to show. An expiry left as shown is the server's default. */
export function inviteOptionsOf(f: StartForm): InviteOptions | string {
  const start = startChoiceOf(f, { calendarInvite: f.calendarInvite });
  if (typeof start === "string") return start;
  const options: InviteOptions = { start, coordinatorId: f.coordinatorId || null };
  if (f.expiryTouched) {
    const expiresAt = endOf(f.expiry);
    const from = start.mode === "at" ? start.at : Date.now();
    if (!f.expiry || !Number.isFinite(expiresAt) || expiresAt <= from) return "The link can't expire before the assessment opens.";
    options.expiresAt = expiresAt;
  }
  return options;
}

const ROLE: Record<string, string> = { owner: "Owner", admin: "Admin", member: "Member" };

/** The pickers hand back "YYYY-MM-DD HH:mm:ss"; the form keeps the date and the time apart. */
const pickerValue = (f: Pick<StartForm, "date" | "time">) => (f.date ? `${f.date} ${f.time || "00:00"}:00` : null);

/** The three ways to start, with the date and time picker for a set time, and for a new invitation its calendar invite. */
export function StartChoiceFields({
  form,
  onChange,
  withCalendarInvite = false,
}: {
  form: Pick<StartForm, "mode" | "date" | "time"> & Partial<Pick<StartForm, "calendarInvite">>;
  onChange: (f: Partial<StartForm>) => void;
  withCalendarInvite?: boolean;
}) {
  const option = (mode: StartMode, title: string, hint: string, badge?: string) => (
    <Radio.Card
      value={mode}
      p="sm"
      // One tab stop for the group, as native radios have; the arrow keys move within it.
      tabIndex={form.mode === mode ? 0 : -1}
    >
      <Group wrap="nowrap" align="flex-start" gap="sm">
        <Radio.Indicator mt={2} />
        <div>
          <Group gap="xs">
            <Text fw={500} size="sm">{title}</Text>
            {badge && <Badge size="sm" color="gray">{badge}</Badge>}
          </Group>
          <Text c="dimmed" size="sm">{hint}</Text>
        </div>
      </Group>
    </Radio.Card>
  );
  return (
    <Radio.Group name="start-mode" label="When can they start?" value={form.mode} onChange={(mode) => onChange({ mode: mode as StartMode })} mb="md">
      <Stack gap="xs" mt="xs">
        {option("now", "Anytime", "They can begin as soon as they open the link.")}
        {option("at", "At a set time", "It opens by itself at the date and time you pick.")}
        {form.mode === "at" && (
          <Box ml="xl" pl="xs">
            <DateTimePicker
              label="Date and time"
              valueFormat="D MMM YYYY HH:mm"
              minDate={new Date(Date.now() + MIN_LEAD_MS)}
              value={pickerValue(form)}
              onChange={(v) => onChange({ date: v?.slice(0, 10) ?? "", time: v?.slice(11, 16) ?? "" })}
              timePickerProps={{ format: "24h" }}
              leftSection={<Icon name="calendar" size={18} />}
            />
            <Group gap={6} wrap="nowrap" align="flex-start" mt={6} c="dimmed">
              <Box mt={2} style={{ display: "flex" }}><Icon name="public" size={16} /></Box>
              <Text size="sm">Your time ({zoneName()}). Candidates see it in their own time.</Text>
            </Group>
            {withCalendarInvite && (
              <Checkbox
                label="Attach calendar invite to email"
                checked={form.calendarInvite ?? false}
                onChange={(e) => onChange({ calendarInvite: e.currentTarget.checked })}
                mt="sm"
              />
            )}
          </Box>
        )}
        {option("manual", "Manual start", "It stays closed until someone on the team presses Start in the candidate list.", "Default")}
      </Stack>
    </Radio.Group>
  );
}

/** Coordinator, start and link expiry, as both invite dialogs ask them. */
export function StartOptions({
  form,
  onChange,
  withCalendarInvite = false,
}: {
  form: StartForm;
  onChange: (f: StartForm) => void;
  withCalendarInvite?: boolean;
}) {
  const me = useMe().data;
  const members = useQuery({ queryKey: ["members", me?.currentWorkspaceId], queryFn: getMembers });
  const set = (p: Partial<StartForm>) => onChange({ ...form, ...p });

  // The sender first, then everyone else by name.
  const all = [...(members.data ?? [])].sort((a, b) =>
    a.userId === me?.user.id ? -1 : b.userId === me?.user.id ? 1 : a.name.localeCompare(b.name),
  );
  const byId = new Map(all.map((m) => [m.userId, m]));
  const data = all.map((m) => ({ value: m.userId, label: `${m.name}${m.userId === me?.user.id ? " (you)" : ""} · ${ROLE[m.role] ?? m.role}` }));
  const expiry = shownExpiry(form);
  const minExpiry = form.mode === "at" && form.date ? form.date : localDate(Date.now());

  return (
    <>
      <Select
        searchable
        allowDeselect={false}
        label="Coordinator"
        description="Keeps in contact with the candidates, sets up the meeting room and supervises the test."
        inputWrapperOrder={["label", "input", "description", "error"]}
        placeholder="No coordinator"
        nothingFoundMessage="No one found"
        mb="md"
        data={data}
        value={form.coordinatorId || null}
        onChange={(v) => set({ coordinatorId: v ?? "" })}
        // Find by name or email, as the separate box did, which also kept the chosen person listed.
        filter={({ options, search }) => {
          const q = search.trim().toLowerCase();
          return (options as { value: string; label: string }[]).filter((o) => {
            const m = byId.get(o.value);
            return !q || o.value === form.coordinatorId || !!m?.name.toLowerCase().includes(q) || !!m?.email.toLowerCase().includes(q);
          });
        }}
        renderOption={({ option }) => {
          const m = byId.get(option.value);
          return (
            <Group gap="xs" wrap="nowrap" justify="space-between" w="100%">
              <Group gap="xs" wrap="nowrap">
                <Avatar size="sm" aria-hidden>{initials(m?.name ?? option.label)}</Avatar>
                <Text size="sm">{m?.name}{m?.userId === me?.user.id ? " (you)" : ""}</Text>
              </Group>
              {m && <Badge size="sm" color="gray">{ROLE[m.role] ?? m.role}</Badge>}
            </Group>
          );
        }}
      />
      <StartChoiceFields form={form} onChange={set} withCalendarInvite={withCalendarInvite} />
      <DatePickerInput
        label="Link expires on"
        description="By default 14 days from today for a manual start, or 14 days after the start for a set time. You can pick another date."
        inputWrapperOrder={["label", "input", "description", "error"]}
        valueFormat="D MMM YYYY"
        minDate={minExpiry}
        value={expiry}
        onChange={(v) => set({ expiry: v ?? "", expiryTouched: true })}
        leftSection={<Icon name="calendar" size={18} />}
        mb="md"
      />
    </>
  );
}

/** Fills in the sender as coordinator once the signed-in user is known. */
export function useStartForm(): [StartForm, (f: StartForm) => void] {
  const me = useMe().data;
  const [form, setForm] = useState<StartForm>(() => initialStart(me?.user.id ?? ""));
  const value = form.coordinatorId || !me ? form : { ...form, coordinatorId: me.user.id };
  return [value, setForm];
}

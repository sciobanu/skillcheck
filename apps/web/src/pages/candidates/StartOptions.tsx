import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { getMembers, type InviteOptions, type StartChoice } from "../../api";
import { useMe } from "../../shell/useMe";

const DAY_MS = 24 * 3600 * 1000;
/** A set start picked for today must leave this long. */
const MIN_LEAD_MS = 5 * 60 * 1000;
/** The link's usual life, as the hint says. */
const DEFAULT_DAYS = 14;

export type StartMode = StartChoice["mode"];
export type StartForm = { mode: StartMode; date: string; time: string; expiry: string; expiryTouched: boolean; coordinatorId: string };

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
  return { mode: "manual", date: localDate(now + DAY_MS), time: "09:00", expiry: localDate(now + DEFAULT_DAYS * DAY_MS), expiryTouched: false, coordinatorId };
}

/** The expiry shown while the user hasn't picked one: 14 days from today, or from the start for a set time. */
function shownExpiry(f: StartForm): string {
  if (f.expiryTouched) return f.expiry;
  const from = f.mode === "at" && f.date ? at(f.date, f.time) : Date.now();
  return localDate(from + DEFAULT_DAYS * DAY_MS);
}

/** The start choice alone, checked; for changing the start of an invitation that hasn't opened. */
export function startChoiceOf(f: Pick<StartForm, "mode" | "date" | "time">): StartChoice | string {
  if (f.mode !== "at") return { mode: f.mode };
  if (!f.date || !f.time) return "Pick the date and time it opens.";
  const t = at(f.date, f.time);
  if (!Number.isFinite(t) || t < Date.now() + MIN_LEAD_MS) return "Pick a start time at least 5 minutes from now.";
  return { mode: "at", at: t };
}

/** The invite options the form gives, or the problem to show. An expiry left as shown is the server's default. */
export function inviteOptionsOf(f: StartForm): InviteOptions | string {
  const start = startChoiceOf(f);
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

/** The three ways to start, with the date and time fields for a set time. */
export function StartChoiceFields({ form, onChange }: { form: Pick<StartForm, "mode" | "date" | "time">; onChange: (f: Partial<StartForm>) => void }) {
  const today = localDate(Date.now());
  const option = (mode: StartMode, title: string, hint: string) => (
    <label className="row so-opt">
      <input type="radio" name="start-mode" checked={form.mode === mode} onChange={() => onChange({ mode })} />
      <span>
        <b>{title}</b>
        <span className="muted small">{hint}</span>
      </span>
    </label>
  );
  return (
    <fieldset className="tf so">
      <legend>When can they start?</legend>
      {option("now", "Now", "They can begin as soon as they open the link.")}
      {option("at", "At a set time", "It opens by itself at the date and time you pick.")}
      {form.mode === "at" && (
        <div className="so-when">
          <label className="tf">
            <span>Date</span>
            <input type="date" min={today} value={form.date} onChange={(e) => onChange({ date: e.target.value })} />
          </label>
          <label className="tf">
            <span>Time</span>
            <input type="time" value={form.time} onChange={(e) => onChange({ time: e.target.value })} />
          </label>
          <p className="hint">Your time ({zoneName()}). Candidates see it in their own time.</p>
        </div>
      )}
      {option("manual", "Manual start", "It stays closed until someone on the team presses Start in the candidate list.")}
    </fieldset>
  );
}

/** Coordinator, start and link expiry, as both invite dialogs ask them. */
export function StartOptions({ form, onChange }: { form: StartForm; onChange: (f: StartForm) => void }) {
  const me = useMe().data;
  const members = useQuery({ queryKey: ["members", me?.currentWorkspaceId], queryFn: getMembers });
  const [find, setFind] = useState("");
  const set = (p: Partial<StartForm>) => onChange({ ...form, ...p });

  // The sender first, then everyone else by name.
  const all = [...(members.data ?? [])].sort((a, b) =>
    a.userId === me?.user.id ? -1 : b.userId === me?.user.id ? 1 : a.name.localeCompare(b.name),
  );
  const needle = find.trim().toLowerCase();
  const listed = all.filter((m) => !needle || m.userId === form.coordinatorId || m.name.toLowerCase().includes(needle) || m.email.toLowerCase().includes(needle));
  const expiry = shownExpiry(form);
  const minExpiry = form.mode === "at" && form.date ? form.date : localDate(Date.now());

  return (
    <>
      <label className="tf">
        <span>Coordinator</span>
        {all.length > 6 && (
          <input type="search" aria-label="Find a coordinator" placeholder="Find by name or email" value={find} onChange={(e) => setFind(e.target.value)} />
        )}
        <select aria-label="Coordinator" value={form.coordinatorId} onChange={(e) => set({ coordinatorId: e.target.value })}>
          {!form.coordinatorId && <option value="">No coordinator</option>}
          {listed.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}{m.userId === me?.user.id ? " (you)" : ""} · {ROLE[m.role] ?? m.role}
            </option>
          ))}
        </select>
        <span className="hint">Keeps in contact with the candidates, sets up the meeting room and supervises the test.</span>
      </label>
      <StartChoiceFields form={form} onChange={set} />
      <label className="tf">
        <span>Link expires on</span>
        <input type="date" min={minExpiry} value={expiry} onChange={(e) => set({ expiry: e.target.value, expiryTouched: true })} />
        <span className="hint">By default 14 days from today for a manual start, or 14 days after the start for a set time. You can pick another date.</span>
      </label>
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

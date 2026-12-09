const pad = (n: number) => String(n).padStart(2, "0");

/** The prototype's `dur`: milliseconds as m:ss, or h:mm:ss from an hour up. */
export function dur(ms: number): string {
  const s = Math.max(0, Math.round((ms || 0) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** Minutes (times the candidate's time factor) as the prototype shows them, e.g. 37.5 -> "37:30". */
export const minutes = (min: number, factor: number): string => dur(min * 60_000 * factor);

/** The prototype's `clock`: a countdown as mm:ss, or h:mm:ss from an hour up, rounded up to the second. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

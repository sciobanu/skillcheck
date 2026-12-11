/**
 * A candidate field that asks for the date (its title has the word "date"). Candidates don't fill it in: the server
 * writes the day the candidate begins, so it can't be wrong or made up.
 */
export const isDateField = (title: string): boolean => /\bdate\b/i.test(title);

/** The UTC day of `ms` as YYYY-MM-DD. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

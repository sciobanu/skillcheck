# Release 1, plan 2: follow-ups for later plans

Plan 2 (projects and question files) is complete. These items came out of its reviews and were deliberately left for later.

## Decide in Plan 3 (candidates)

- **Deleting a project that has candidates or results.** Plan 2 deletes the project outright (there are no candidates yet). The prototype also deletes its results; decide, and add the confirm text that says what goes.
- **Archived projects take no new invitations** (prototype behaviour).

## Decide in Plan 4 (taking an assessment)

- **Preview as candidate** was moved here from Plan 2: it reuses the candidate pages.
- **Candidates can't start an archived project** (prototype: the card shows "Closed").
- **Template wording is candidate-facing.** The templates' `description` is shown to candidates as instructions; review both templates' copy once the candidate pages exist.

## Small clean-ups (whenever convenient)

- **413 message** says "This file is too large" on every route; word it per route if other routes get large bodies.
- **The 1 MB limit is measured differently** by the browser (raw file size) and the server (compact JSON plus the request wrapper); only a compact file within a few hundred bytes of 1 MB is affected, and it gets a clear 413.
- **Overlapping uploads:** dropping a second file while one uploads starts another request.
- **Web housekeeping:** `plural` is defined twice; `ProblemList` lives in `UploadZone.tsx` but is shared with the question dialog.
- **Layout:** the stacked section table switches at 600 px, the phone layout at 700 px; the edit dialog's button order (Delete, Archive, Duplicate).
- **Template content polish:** customer support C6 sits between the Priority 1 and 2 rules; B02's distractor is slightly plausible. Both answers stay unambiguous.
- **Tests:** the project dialog's server-error path; the engine's conformance test reaches into `apps/api` for the templates.

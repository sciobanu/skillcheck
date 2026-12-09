# Release 1 · Plan 4 follow-ups

Open items from the reviews of [Plan 4: taking an assessment](2026-12-09-skillcheck-r1-p4-taking.md). None blocks use; the final review marked each one "defer".

## For Plan 5 (reviewing and launch)

- **Late answers sent after submission.** When a candidate reopens a submitted attempt, answers still on their device are sent, but the thank-you page doesn't say whether any arrived too late. Show the same late-answer notice as the test page.
- **Failed resend on the thank-you page.** If sending device-saved answers fails there, they are only retried on the next visit, which may be past the 60-second grace. Retry on the page (on `online` and every few seconds) like the test page does.
- **Retake allowed within the grace minute.** If an admin allows a retake in the minute after a submission by time, the earlier attempt's device-saved answers are never sent. Send them before showing the new intro.
- **Activity on page close.** Events are flushed on page hide without `keepalive` or `sendBeacon`, so the last "leave" can be lost when the tab closes. Use `fetch(..., { keepalive: true })`.
- **Thank-you page without the take view.** If loading the take view fails, the thank-you page stays on "Loading…". Show a plain fallback text.
- **Two late-answer notices.** A second notice replaces the first; append the question numbers instead.

## Found in the browser run-through

- **Date fields.** A candidate field whose title contains "date" is an empty text box with no hint; the prototype filled in today's date as a date input. Do the same.
- **Allow retake confirm.** It uses the browser's own `confirm()` dialog; use the app's dialog like the other actions.
- **Keys 1–9.** The tip says "after clicking a question", but the keys only work after clicking an option. Make a click anywhere in the question card focus it.
- **"+25 %" vs "+25%".** The candidate dialog writes the extra time with a space, the table and email without. Use one form.

## Clean-ups

- Server: one shared "lock the attempts of this invitation" query (`resolve`, `withAttempt` and `allowRetake` each have a copy); check the constraint name when mapping a unique violation to "already started"; consider a composite foreign key tying `attempts.workspace_id` to the invitation's workspace.
- Web: read the device queue once (lazy `useRef` initialiser), not on every render; key the intro's sections by index; an explicit `unavailable` branch on the take page instead of a type cast.
- Web: the stale-view guard compares `serverNow`, which the server reads on arrival, so a flag result can be hidden for a moment until the next response; compare an attempt version instead if it ever matters.
- Times: per-question time can be counted twice when a save is resent after a reload or a requeue; time in a batch rejected as late is not recorded. Times are not used for scoring.
- Preview: "Skip" can drop an answer picked just before it from the preview score; the preview page shows an error instead of sending a signed-out admin to sign in; a timer in the local driver isn't cleared on unmount.
- Tests: the engine test "accepts an answer at exactly the total deadline plus grace" checks less than its title says.

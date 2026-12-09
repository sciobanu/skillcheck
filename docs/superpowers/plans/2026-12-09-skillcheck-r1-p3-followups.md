# Release 1, plan 3: follow-ups for later plans

Plan 3 (candidates and invitations) is complete. These items came out of its reviews and were deliberately left for later.

## Decide in Plan 4 (taking an assessment)

- **Cap email retry.** `notifyCapReached` marks the month as notified before it sends, so one failed send stops the remaining members and is never retried. The link page already tells candidates "the hiring team has been told", so make this reliable when Plan 4 calls it at Begin.
- **Deleting a project or candidate with attempts.** Both currently delete their invitations (no attempts exist yet). Decide what happens to attempts and results.
- **Email change.** Changing a candidate's email keeps the link already sent to the old address working. Say so in the edit dialog, or offer to resend.

## Small clean-ups (whenever convenient)

- **Invitations:**
  - cancelling during an invite or resend can make that request answer 500;
  - a non-429 error during a CSV import answers 500 after earlier rows were already created, and the per-row result is lost;
  - two concurrent imports with the same new email can make one answer 500.
- **Import:**
  - a 500-row import sends its emails one after another in one request (consider a queue with the email provider);
  - a row with an error still registers its email for "repeated from line N";
  - the import requires a verified email even for rows with no projects;
  - two projects with the same name: the import picks the last one.
- **Usage:** companies can't see their own invitation-email count (only the platform page shows it).
- **Platform page:**
  - the logged before-counts of a reset are read without a lock;
  - `resetUsage` runs the company query twice;
  - a platform admin with no workspace can't reach the page;
  - `pa_us_all` allows insert and delete on `usage` while only update is used;
  - its ordering test depends on collation.
- **Web:**
  - Candidates and Members share the `group` rail icon;
  - the link page shows an empty line for an unknown state;
  - lone-CR line endings in a CSV are not split (as in the prototype).
- **Tests:**
  - no test for the `extra_time` check constraint, the candidate-delete cascade or the link-days range error in the web dialog;
  - the parallel-start test relies on a pool larger than one connection;
  - the link page test doesn't assert that no other API call is made;
  - several tasks wrote tests and code together, without a recorded failing run first.

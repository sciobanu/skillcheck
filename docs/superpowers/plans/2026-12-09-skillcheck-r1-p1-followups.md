# Release 1, plan 1: follow-ups for later plans

Plan 1 (foundation) is complete. These items came out of its reviews and were deliberately left for later plans.

## Decide before writing Plan 4 (attempts)

- **Answer grace after a stored clock.** `acceptsAnswer` (packages/engine/src/clock.ts) grants the 5 s / 60 s grace only when it gets a clock that has not yet moved past the deadline. Plan 4 stores attempts and advances them in a background job. It must either work out each section's deadline from `startedAt` plus `sectionTimes`, or keep the clock as it was before advancing. Either way, add a test with an already-advanced clock.
- **Pin `seededRng`.** Seeds will be stored, so add a test that pins exact output values; any change to the RNG would otherwise silently change stored draws.
- **Guard submitted clocks.** `nextSection`/`submit` on an already-submitted clock overwrite `submittedAt`.
- **Clock tests.** Add tests for: a section without a time limit, `acceptsAnswer` at the total deadline, replaying across several sections, and advancing exactly at a deadline.
- **Validate `timeFactor`.** Check it is 1, 1.25, 1.5 or 2 at the API boundary.

## Plan 5 (launch)

- **Trusted proxy.** Add a `TRUST_PROXY` setting. The auth limit is keyed per IP, so behind a proxy without it every user shares one limit.
- **Shared rate-limit store.** The current store is in memory.
- **Runtime build.** Add a build step instead of running `tsx` in production.
- **Graceful shutdown.** Handle SIGTERM.
- **Security headers.** Add a CSP and other security headers.
- **Index** on `memberships(user_id)`.
- **Email provider and queue.** A password-reset request currently returns 500 when SMTP fails, and SMTP latency shows in its response time.
- **Abuse limits:**
  - per-user cooldown on "resend verification";
  - revoke older invites when a new one is sent;
  - clean up old session rows and stale unverified accounts.
- **Workspace brand colour** in `/api/me` and in the web shell.
- **Production secrets.** `DATABASE_ADMIN_URL` is for setup and migrations only; keep it out of the running API's environment.
- **End-to-end tests** for the Join and Verify pages and the sign-in redirect.

## Small clean-ups (whenever convenient)

- **Shared helpers.** `hashToken` is duplicated; move the shared form schemas (email, name, password, token) to one module.
- **Error message wording.** Make it consistent: full stops, and one message for "not a member".
- **Rate-limit response.** The 429 message is not friendly; assert the 429 response body in tests.
- **Engine and API test details.** Pending items:
  - assert exact key sets in the public-view tests;
  - make the isolation tests independent of their order;
  - test `/.//evil.com` in `safeNext`;
  - accepting an invite when already a member.

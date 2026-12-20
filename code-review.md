# Code review: Refresh fills the saved login

Each round used three fresh reviewer subagents (correctness, security, accessibility) on the diff since the previous round. After each round the refresh-autofill worker fixed, deferred or rejected every finding and re-ran the ci.yml lanes. Counts are total / blocking / pre-existing.

## Rounds

| Round | Diff reviewed | Findings | Outcome |
|---|---|---|---|
| R1 | the uncommitted fix, on b83ade0 | 23 / 0 / 1 to 2 | Fixed in cd100b2 and 4556271 (detail below) |
| R2 | b83ade0..cd100b2 | 21 / 0 / 2 | Fixed in fea9c32, except R2-S2 (rejected) and half of R2-C6 (deferred) |
| R3 | cd100b2..fea9c32 | 22 / 1 / 5 | Blocker R3-C1 fixed in 183dd1e; R3-C4, R3-S2, R3-S3, R3-S5 deferred |
| R4 | fea9c32..183dd1e | 18 / 0 / 5 | Fixed in df9da9a; R4-C5 and R4-A6 accepted as they are |
| R5 | 183dd1e..df9da9a | 20 / 0 / 3 | All fixed in 179c043 |
| R6 | df9da9a..179c043 | 16 / 0 / 5 | Past the five-round cap. Recorded, not acted on |

Rounds to pass: no round came back clean. The Project Agent stopped the reviews at the cap on 20 Dec 2026 because the login-mode screen is being redesigned (see [DECISIONS.md](DECISIONS.md)), so the open findings below go to the redesign rather than another round.

## Round 1 detail

Fixed: CR-1 (dev page preview guard), CR-2 and CR-3 (mode-aware login hint, PNB CAPTCHA wording), CR-4 (a capped login asks for no passphrase), CR-5 (an unreadable cap is not shown as a cool-off), CR-6 to CR-11 (focus, announcements, paused options, tap targets, contrast, accessible names), CR-12 in part, CR-13, CR-14, CR-16, CR-18, CR-20. CR-22 handled (`evidence-work/` stays untracked). CR-15 was later closed by R2-A6 and R3-A7. CR-23 (new logins start at typing) was answered by kupraki: every login fills by default.

Rejected: the hard-coded HDFC note (only HDFC has the password-reset reaction), `allow-same-origin` on the script-free dev iframe, and part of a nit on the fake's defaults (they match `supabase/DB_Setup.sql`).

## Rejected or deferred in R2 to R5

- R2-S2: its proposed fix was rejected because it conflicts with R2-C3.
- R2-C6, second half, and R3-C4 and R3-S2 with it: a LocalPolicyStore that cannot be read stays unvouched for up to 7 days. Deferred.
- The R2 focus fix is INFERRED: jsdom cannot tell the old code from the new.
- R3-S3: the Add dialog does not say the app will fill. Deferred to the mockup pick; resolved after round 6 (see below).
- R3-S5: the refusal is a plain Error, so the step reads as host_error. Deferred.
- R3-S1: deleting and re-adding a capped login now keeps the hold, on this device only.
- R4-C5 and R4-A6: accepted as they are.

## R6 findings, open and not acted on

- S1, should-fix, pre-existing: a second login of the same bank added while a capped login exists gets no cap.
- S2 and C1, should-fix: promptAt is not clamped when written but is refused when read if it is in the future, so the hold is lost and becomes '*'.
- C2: line 98 of the hold store uses `?? {}` where it should use `read()`.
- C3, should-fix: policyToKeep is untested; no test for capUnchecked or the '*' insert.
- S3 and C4, nit: stricterPolicy can mix sources and give an unbounded end.
- S4, nit: the insert sends login_cap_blocked_until up to 30 days ahead.
- S5 and C5, nit: this file lacked the residuals entry (added below).
- C6, nit: one reset-test assertion is not awaited.
- C7, nit, pre-existing: the fake database does not model the cap trigger.
- A1 to A4, nits: the resetCapNotKept text merges three causes; the capNotKept wording; the busy Delete dialog cannot be left on a stalled connection, has no try/finally and its X does not show as unavailable; ResetDialog still uses `disabled={busy}`.

## After the review rounds

The option D screen (the "Logs in:" line, Change and the sheet), the mode group in the Add dialog and the "Fully automatic" label were built after round 6 and have had no review round. Tests cover them (`__tests__/settings`, 3 files, 28 tests), including an end-to-end run where a "Fully automatic" login hits HDFC's password-reset prompt and the next run types the login.

## Residuals

- R3-S1 and R5-S7: the hold after deleting a capped login lives on the device. Another device, cleared site data or a clock set ahead loses it. A full fix needs a schema change.
- R3-S3 (the Add dialog did not say the app will fill) is resolved: the dialog now names the mode.
- R6-S1: a second login of the same bank, added while the capped one exists, starts uncapped.
- Test rig: a NotFoundError from React's removeChild shows in some jsdom runs after a dialog closes. It does not fail any test.

## Checks on 179c043

Every lane exited 0, each judged by its own log and exit code: lint, typecheck, publish script (40 passed), `npm test` (137 files passed, 14 skipped, 2533 tests passed), build with `out/index.html`, check-export, cap sync, Gradle (`exit=0`), check-apk. Logs: `ci-*.log`.

After 179c043 only docs and the migration files changed. `npx vitest run __tests__/sql`: 8 files, 197 tests passed, including the new static checks on the migration ([sql-static.log](sql-static.log)).

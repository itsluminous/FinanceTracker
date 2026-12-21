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

## Series D: the option D redesign

After kupraki picked option D, a new series reviewed the redesign (the "Logs in:" line, Change and the sheet, the Add dialog mode group, "Fully automatic", and the fill-by-default migration). Each round used four fresh reviewer subagents with /code-review: correctness, security (vault, decrypt path, cap), accessibility against the CCRs, and a read-only check against BankrollTracker. Round D1 started from 179c043, the last reviewed commit, and was given the R6 findings above that still apply. Counts are total / blocking / pre-existing.

| Round | Diff reviewed | Findings | Outcome |
|---|---|---|---|
| D1 | 179c043..404f3e1 | 32 / 1 / 2 | Blocker D1-A1 (focus not returned to Change) fixed. All fixed in 8f05176 except D1-S4 (with R6-S1), D1-C7, D1-C8 deferred |
| D2 | 404f3e1..8f05176 | 24 / 0 / 4 | Fixed in c2a970d except D2-C4 deferred and parts of D2-C5, D2-C6 |
| D3 | 8f05176..c2a970d | 19 / 0 / 3 | Fixed in 5d87f98 and the docs commit, except D3-A4 accepted and part of D3-C4 |

Rounds to pass: none of D1 to D3 came back clean. The series stopped at the three-round default with no blocker after D1 and no should-fix left open; the open items are nits. Dispositions per finding: `review-d1-dispositions.md`, `review-d2-dispositions.md`, `review-d3-dispositions.md`. Red and green logs: `d1-red.log`/`d1-green.log`, `d1-sql-red.log`/`d1-sql-green.log`, `d2-red.log`/`d2-green.log`, `d3-red.log`/`d3-green.log`.

### Open from series D

- D1-S4 and D3-C5: with R6-S1 and the schema residuals below.
- D1-C7: before the first cap read, a capped login's line names its saved mode.
- D1-C8: a list reload can remount an open sheet.
- D2-C4: a background cap read can supersede a Check again or a raise, which then says nothing.
- D2-C5 (part): an attempts-only write still makes each card of that login read once.
- D3-A4: Check again, Allow and Change are 36 px on a wide touch screen (44 px below 640 px).
- D3-C4 (part): no test for the card line between two queued saves, the one-mode subscription, or reopening during a slow save.

## Residuals

- R3-S1 and R5-S7: the hold after deleting a capped login lives on the device. Another device, cleared site data or a clock set ahead loses it. A full fix needs a schema change.
- R3-S3 (the Add dialog did not say the app will fill) is resolved: the dialog now names the mode.
- The fill-by-default migration cannot tell a choice from the old default when every HDFC and PNB login is at typing (D3-C5). A run-once mark in DB_Setup.sql needs a schema change.
- R6-S1: a second login of the same bank, added while the capped one exists, starts uncapped.
- Test rig: a NotFoundError from React's removeChild shows in some jsdom runs after a dialog closes. It does not fail any test.

## Checks on 179c043

Every lane exited 0, each judged by its own log and exit code: lint, typecheck, publish script (40 passed), `npm test` (137 files passed, 14 skipped, 2533 tests passed), build with `out/index.html`, check-export, cap sync, Gradle (`exit=0`), check-apk. Logs: `ci-*.log`.

After 179c043 only docs and the migration files changed. `npx vitest run __tests__/sql`: 8 files, 197 tests passed, including the new static checks on the migration ([sql-static.log](sql-static.log)).

## Checks after series D

On fb68342, every lane exited 0, each judged by its own log: lint, typecheck, `npm test` (139 files, 2564 passed), publish script (40 passed), build with `out/index.html`, check-export, cap sync, Gradle, check-apk. Logs: `review-*.log`. `npm test` had failed on 5d87f98 because the dev-fake guard in `__tests__/removals.test.ts` counted the new test file under `lib/refresh-ui/__tests__`; fb68342 lets test code through, as `isTestCode` already defines.

On a37d010, the merge of origin/main 6219497 (no conflicts, four vault files), every lane exited 0: `npm test` 139 files, 2568 passed. Its first run failed 5 engine and controller tests by timeout under load (`merge-test-run1.log`); the three files alone passed 85 of 85 (`merge-flaky-isolated.log`) and the whole run passed on rerun. Logs: `merge-*.log`.

## Series L: login modes for every provider with a reader

Range 8ea72fe..4c95d90. Each round ran three reviewers in subagents: correctness, security of the credential path, and accessibility of changed text against the CCRs in mockups/FINDINGS.md. Dispositions per finding are in the worker's local notes; the calls are in DECISIONS.md.

Round L1 (8ea72fe..0f1c328): 27 findings, 0 blocking, 13 should-fix, 14 nits, 2 pre-existing (L1-A8, L1-A9). Fixed in f2b61bb, 186ded0, 51e8b37.
Round L2 (0f1c328..51e8b37): 16 findings, 12 distinct: 1 blocking (L2-C1, also L2-A1), 4 should-fix, 7 nits, 0 pre-existing. Fixed in 4c95d90, except 2 nits accepted (L2-S3, L2-A4, below).
Round L3 (51e8b37..4c95d90): 0 findings. Clean from all three. The first two L3 attempts stopped with "model temporarily unavailable" before any reviewer reported; the third ran all three stages on claude-sonnet-4.5.
Rounds to pass: 3.

### What the rounds changed

- The hand-over fill types a field only when its selector matches exactly one element, and the password only into an INPUT of type password, on the page read and again on the page the host types on (L1-C3, L1-S1, L2-S2).
- The fill runs only while the snapshot's address is still the sign-in page; MF Central fills only on /investor/signin (L1-S2, L1-S3).
- A page with no form yet is waited for; MF Central opens on an intro with its own Login (L2-C1, the blocker L1 introduced).
- A locked notice fails the step; a refused-login notice types nothing (L1-S7, L2-C5).
- A page that changes mid-fill is filled again in full, at most three times (L1-C1).
- Four hand-over hints follow what happened: the app fills when the form shows, it filled and the rest is the person's, the page moved on, it could not fill (L1-A1 to L1-A5, L2-A2, L2-C3, L2-C4).
- A quick login after the fill is still read as a session left open (L1-C5 undone in L2, fails closed).
- Settings says provider or site instead of bank (L1-A4, L2-A5).

### Accepted or left open

- L1-A6: the not-filled hint says nothing was filled, though one field may have been. In the common case nothing was typed.
- L1-S5: a saved password the site refused is filled again on the next run. The person taps Login each time, and no refusal page of the eight providers was captured. kupraki's call.
- L2-S3: no hand-over adapter reports a locked or refused notice yet, for the same reason.
- L2-A4: the lock is spoken by the step line and the status region, as in fully automatic.
- L1-A7: the dev page's contrast and landmarks match its two sibling dev pages.
- L1-A8 (no warning near the end of the 5 minutes) and L1-A9 (the "Fill username" step label): pre-existing.
- L1-C10: `verify_20261224_logins_fill_by_default.sql` checks only hold right after that migration; once a new EPFO or other login is saved at filling, "no other provider was moved to filling" reads false. The migration files were not edited.

### Checks on 4c95d90

Every step of .github/workflows/ci.yml exited 0, run locally with `--maxWorkers=2`: npm ci, lint, typecheck, tests (142 files, 2636 passed, 14 skipped), publish script, build with `out/index.html`, check-export; Gradle wrapper unchanged, build and sync, Gradle, check-apk on the debug and release APKs. Red runs for each fix were taken on the code before it, in a throwaway worktree: L1 handover 7 failed, run screen 5, providers 1; L2 6 failed.

## Series F: a failed login is skipped until cleared

Range 396d999..877bd21, built on kupraki's answer of 21 Dec 2026 (DECISIONS.md). Each stage ran in a subagent on claude-sonnet-4.5.

Round F1 (396d999..6b22ee8): 3 findings, 0 blocking, 3 nits (F1-A1 to F1-A3: the notice said "did not go through" after a timeout, and nothing for a site that was down or a saved password that could not be read). Correctness and security clean. Fixed in 877bd21.
Round F2 (6b22ee8..877bd21, accessibility): 0 findings.
Rounds to pass: 2.

Red: the new and changed tests run on 4c95d90 failed 20 of 106. Green on 877bd21: every ci.yml step exits 0, 144 files, 2649 tests passed, 14 skipped.

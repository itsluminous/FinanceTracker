# Findings: Refresh waits on the HDFC page and never fills the login

## Outcome

The fix and kupraki's option D are on branch `pf-refresh-autofill`, merged with origin/main 6219497 (the vault change), local commits only, none pushed. LIVE in the dev preview and in Vitest with made-up data. On a real device, unproven (no emulator).

- New HDFC and PNB logins start at "Fill my login, I tap Login": Refresh asks for the vault passphrase, fills the saved login and waits for the person to tap Login (LIVE).
- The Add dialog offers the three modes, in BankrollTracker's words (LIVE in tests).
- The login card shows one line, "Logs in: Fill my login, I tap Login", with Change opening a sheet of the three modes ([after-d-sheet-desktop-dark.png](after-d-sheet-desktop-dark.png), [after-d-card-phone-light.png](after-d-card-phone-light.png); LIVE in the dev preview).
- The screenshots predate the review fixes (wording and focus); the fixes are LIVE in tests only.
- The switch kupraki described, a "Fully automatic" login going to manual after it fails, is the security-prompt cap BankrollTracker has, and this app's engine already had (see below).

## Cause

- Every login gets `login_mode = 'user_types'` from the column default ([supabase/DB_Setup.sql:98](supabase/DB_Setup.sql)), and nothing at origin/main 80961f8 writes the column (LIVE, code read and falsifier).
- With every login at user_types, Refresh asks for no vault and the engine fills nothing, then ends the step with `login_timeout`, as kupraki saw (LIVE in test, INFERRED for the APK).
- Ruled out: R8 stripping and the HDFC adapter ([baseline-hdfc-engine.log](baseline-hdfc-engine.log)) (LIVE).

## Confidence and falsifiers

HIGH. The falsifier drives Settings and Refresh against the fake backend: red at main ([falsifier-red.log](falsifier-red.log)), green with the fix ([falsifier-green.log](falsifier-green.log)) (LIVE). Option D: [d-red.log](d-red.log), [d-green.log](d-green.log). Each review round's fixes went red without them and green with them: [d1-red.log](d1-red.log)/[d1-green.log](d1-green.log), [d1-sql-red.log](d1-sql-red.log)/[d1-sql-green.log](d1-sql-green.log), [d2-red.log](d2-red.log)/[d2-green.log](d2-green.log), [d3-red.log](d3-red.log)/[d3-green.log](d3-green.log) (LIVE).

## The switch to typing, as in BankrollTracker

- BankrollTracker (read only, HEAD 22369fa) lowers a login only after a bank security prompt: `capAfterSecurityPrompt` caps it at "I type the login" for 7 days and keeps the person's choice (INFERRED from BankrollTracker's code).
- A rejected password, a wrong CAPTCHA or a locked account does not lower the mode there; it blocks retries until `clearLoginBlock` (INFERRED from BankrollTracker's code). This app does the same.
- New test: a "Fully automatic" HDFC login lands on the password-reset prompt; the run stops, the row keeps `auto` with a `user_types` cap, the card reads "Logs in: I type the login" with a Paused badge and the prompt's date, and the next run asks for no passphrase and fills nothing (LIVE in Vitest).

## kupraki's answers

- "all logins should autofill. This is the point of having vault": new logins start at filling (LIVE, fea9c32).
- Picked option D and asked for BankrollTracker's behaviour; built in 752bcc9 without another ask.

## Saved logins and the data

- Every login saved before this release is at user_types (INFERRED from the code; the live database was not read).
- [20261224000000_logins_fill_by_default.sql](20261224000000_logins_fill_by_default.sql) moves existing HDFC and PNB logins to filling, with [verify_20261224_logins_fill_by_default.sql](verify_20261224_logins_fill_by_default.sql) and [ROLLBACK_20261224_logins_fill_by_default.md](ROLLBACK_20261224_logins_fill_by_default.md). Data only; a capped login keeps its cap (LIVE, schema read; static checks).
- Applied by kupraki in the Supabase SQL editor, then its check script: all 7 rows true, "all checks" true (LIVE, kupraki's pasted output in [DECISIONS.md](DECISIONS.md)). The refresh-autofill worker ran no SQL.
- The rows match the check script at f1fe3ba; the current one adds two rows not in that run (INFERRED from the names).

## Decisions to evaluate

Full list in [DECISIONS.md](DECISIONS.md). The main ones: the Add dialog starts at "Fill my login, I tap Login"; the card shows the mode the next run uses; while paused the sheet checks the saved choice, where BankrollTracker checks "I type the login".

## Open questions

- kupraki said push to main; the landing run had one test timeout, so nothing is pushed. Rerun and push, or not?

## Review

The redesign had its own series of three rounds, D1 to D3, with four reviewers each (correctness, security, accessibility against the CCRs, BankrollTracker parity): 32, 24 and 19 findings. One blocker, in D1 (focus not returned to Change), fixed. No round came back clean; no should-fix is open; open nits and the earlier R1 to R6 series are in [code-review.md](code-review.md).

## Checks

Every ci.yml lane, each judged by its own log and exit code:
- On fb68342 (after the review): every lane exit 0 (LIVE, `review-*.log`).
- On a37d010, the merge of origin/main 6219497 (no conflicts): every lane exit 0, `npm test` 2568 passed on rerun after 5 load timeouts (LIVE, `merge-*.log`).
- Landing 6840f4f (a fast-forward of origin/main 6219497): every lane exit 0 but `npm test`, 1 timeout in 2582 at load 36 (`land-*.log`); the test passes alone in 845 ms. Not pushed (LIVE).

## Residuals

- Native fill on a device is unproven.
- R3-S1 and R6-S1: the hold after deleting a capped login is device-side, and a second login of the same bank starts uncapped. A full fix needs a schema change.
- R3-S5: a refusal reads as host_error.
- The migration cannot tell a choice from the old default when every HDFC and PNB login is at typing; a run-once mark in DB_Setup.sql would, but needs a schema change.

## Scratch files

scratch-*.png, mockups-option-a.png, earlier mockup-option-c/-d files and after-d-sheet-desktop-light*.png are superseded.

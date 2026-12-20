# Findings: Refresh waits on the HDFC page and never fills the login

## Outcome

The fix and kupraki's option D are on branch `pf-refresh-autofill`, local commits only, none pushed. LIVE in the dev preview and in Vitest with made-up data. On a real device, unproven (no emulator).

- New HDFC and PNB logins start at "Fill my login, I tap Login": Refresh asks for the vault passphrase, fills the saved login and waits for the person to tap Login (LIVE).
- The Add dialog offers the three modes, in BankrollTracker's words: "I type the login", "Fill my login, I tap Login" and "Fully automatic" (LIVE in tests).
- The login card shows one line, "Logs in: Fill my login, I tap Login", with Change opening a sheet of the three modes ([after-d-card-desktop-light.png](after-d-card-desktop-light.png), [after-d-sheet-desktop-dark.png](after-d-sheet-desktop-dark.png), [after-d-card-phone-light.png](after-d-card-phone-light.png); LIVE in the dev preview).
- The switch kupraki described, a "Fully automatic" login going to manual after it fails, is the security-prompt cap BankrollTracker has, and this app's engine already had (see below).

## Cause

- Every login gets `login_mode = 'user_types'` from the column default ([supabase/DB_Setup.sql:98](supabase/DB_Setup.sql)), and nothing at origin/main 80961f8 writes the column (LIVE, code read and falsifier).
- With every login at user_types, Refresh asks for no vault and the engine fills nothing, then ends the step with `login_timeout`, as kupraki saw (LIVE in test, INFERRED for the APK).
- Ruled out: R8 stripping ([v001-apk-bundle-check.txt](v001-apk-bundle-check.txt)) and the HDFC adapter ([baseline-hdfc-engine.log](baseline-hdfc-engine.log)) (LIVE).

## Confidence and falsifiers

HIGH. The falsifier drives Settings and Refresh against the fake backend: red at main ([falsifier-red.log](falsifier-red.log)), green with the fix ([falsifier-green.log](falsifier-green.log)) (LIVE). The Add dialog's mode group: red without it ([d-red.log](d-red.log)), green with it ([d-green.log](d-green.log)) (LIVE). The sheet opening on the checked option: [focus-red.log](focus-red.log), [focus-green.log](focus-green.log) (LIVE).

## The switch to typing, as in BankrollTracker

- BankrollTracker (read only, HEAD 22369fa) lowers a login only after a bank security prompt: `capAfterSecurityPrompt` caps it at "I type the login" for 7 days and keeps the person's choice (INFERRED from BankrollTracker's code).
- A rejected password, a wrong CAPTCHA or a locked account does not lower the mode there; it blocks retries until `clearLoginBlock` (INFERRED from BankrollTracker's code). This app does the same.
- New test: a "Fully automatic" HDFC login lands on the password-reset prompt; the run stops, the row keeps `auto` with a `user_types` cap, the card reads "Logs in: I type the login" with a Paused badge and the prompt's date, and the next run asks for no passphrase and fills nothing (LIVE in Vitest).

## kupraki's answers

- "all logins should autofill. This is the point of having vault": new logins start at filling (LIVE, fea9c32).
- Picked option D, and asked for BankrollTracker's behaviour; then "no point in asking me for confirmation, build that feature please". Built in 752bcc9 without another ask.

## Saved logins and the data

- Every login saved before this release is at user_types (INFERRED from the code; the live database was not read).
- [20261224000000_logins_fill_by_default.sql](20261224000000_logins_fill_by_default.sql) moves existing HDFC and PNB logins to filling, with [verify_20261224_logins_fill_by_default.sql](verify_20261224_logins_fill_by_default.sql) and [ROLLBACK_20261224_logins_fill_by_default.md](ROLLBACK_20261224_logins_fill_by_default.md). Data only; the column default stays user_types; a capped login keeps its cap (LIVE, schema read; static checks [sql-static.log](sql-static.log)).
- Not run against any database. Applying it needs kupraki's go-ahead.

## Decisions to evaluate

Full list in [DECISIONS.md](DECISIONS.md). The main ones: the Add dialog starts at "Fill my login, I tap Login"; the card line shows the mode the next run will use, so a paused login reads "I type the login"; BankrollTracker has the mode choice on the card only, and the Add dialog choice follows kupraki's description instead.

## Open questions

- May the migration be applied, together with the release? Default taken: not applied anywhere.

## Review

Six rounds of three reviewers, stopped at round 6 by the Project Agent. R6's 16 findings (0 blocking) are open in [code-review.md](code-review.md). The option D screen and the Add dialog choice came after round 6 and have had no review round.

## Checks

On 752bcc9, each ci.yml lane judged by its own log and exit code: lint, typecheck, publish script 40 passed, `npm test` 2540 passed in 138 files, build and check-export, cap sync, Gradle, check-apk (LIVE, `ci-*.log`).

## Residuals

- Native fill on a device is unproven.
- R3-S1 and R6-S1: the hold after deleting a capped login is device-side, and a second login of the same bank starts uncapped. A full fix needs a schema change.
- R3-S5: a refusal reads as host_error.

## Scratch files

scratch-*.png, mockups-option-a.png, the mockup-option-c and -d files without -2, and after-d-sheet-desktop-light.png (taken before the focus fix) are superseded. after-d-sheet-desktop-light-2.png is a dark-theme duplicate.

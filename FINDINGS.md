# Findings: Refresh waits on the HDFC page and never fills the login

## Outcome

The fix is on branch `pf-refresh-autofill` (local commits up to 179c043, plus a docs and migration commit, none pushed). Settings > Accounts now saves a new HDFC or PNB login at "Fill my login, I tap Login", as kupraki chose: Refresh asks for the vault passphrase, fills the saved login and waits for the person to tap Login. LIVE in the dev preview and in Vitest with made-up data. On a real device, unproven (no emulator).

Open: kupraki picks how the fill choice shows on the login card, from four mockups in [login-fill-mockups.html](login-fill-mockups.html).

## Cause

- Every login gets `login_mode = 'user_types'` from the column default ([supabase/DB_Setup.sql:98](supabase/DB_Setup.sql)), and nothing at origin/main 80961f8 writes the column (LIVE, code read and falsifier).
- With every login at user_types, Refresh asks for no vault and the engine fills nothing, then ends the step with `login_timeout`, as kupraki saw (LIVE in test, INFERRED for the APK).
- Ruled out: R8 stripping ([v001-apk-bundle-check.txt](v001-apk-bundle-check.txt)) and the HDFC adapter ([baseline-hdfc-engine.log](baseline-hdfc-engine.log)) (LIVE).

## Confidence and falsifier

HIGH. The falsifier drives Settings and Refresh against the fake backend: red at main ([falsifier-red.log](falsifier-red.log)), green with the fix ([falsifier-green.log](falsifier-green.log)) (LIVE). A capped login asks for no passphrase: [capped-red.log](capped-red.log), [capped-green.log](capped-green.log) (LIVE).

## kupraki's answers

- "all logins should autofill. This is the point of having vault": new HDFC and PNB logins start at filling (LIVE in code, fea9c32).
- "Show mockup options first": no more app code; four options were drawn instead.

## Saved logins and the data

- Every login saved before this release is at user_types, since nothing could change it (INFERRED from the code; the live database was not read).
- Moving existing HDFC and PNB logins to filling is a data migration, not a schema change: [20261224000000_logins_fill_by_default.sql](20261224000000_logins_fill_by_default.sql), with [verify_20261224_logins_fill_by_default.sql](verify_20261224_logins_fill_by_default.sql) and [ROLLBACK_20261224_logins_fill_by_default.md](ROLLBACK_20261224_logins_fill_by_default.md). The column default stays user_types. A capped login keeps its cap, because the cap trigger runs only when the cap columns change (LIVE, schema read).
- Nothing was run against the live database or any database. Static checks pass, 197 tests ([sql-static.log](sql-static.log), LIVE). Applying it needs kupraki's go-ahead.

## Decisions to evaluate

Full list in [DECISIONS.md](DECISIONS.md). The main ones: existing HDFC and PNB logins move to filling by a data migration that keeps the column default; a capped login keeps its cap; the cap hold after a delete lives on the device.

## Open questions

- Which login-card layout, A to D? Asked of kupraki. Default taken until then: the built option cards (C) stay in the branch.
- May the migration be applied, together with the release? Default taken: not applied anywhere.

## Mockups

[login-fill-mockups.html](login-fill-mockups.html): one self-contained file, phone and desktop, light and dark, app tokens, made-up data. Each option shows the HDFC pause after its password-reset prompt and the PNB CAPTCHA.

- A, always fills, no choice: [mockup-option-a-always-fills.png](mockup-option-a-always-fills.png).
- B, one "Type the login myself" switch: [mockup-option-b-switch.png](mockup-option-b-switch.png).
- C, the three option cards as built, filling first: [mockup-option-c-option-cards-2.png](mockup-option-c-option-cards-2.png).
- D, recommended, a "Logs in:" line with Change opening a sheet: [mockup-option-d-line-and-sheet-2.png](mockup-option-d-line-and-sheet-2.png).

## Review

Six rounds of three reviewers. No round came back clean; R3 had one blocker, fixed. The Project Agent stopped reviews at round 6, past the cap, because the screen is changing. R6's 16 findings (0 blocking) are open, listed in [code-review.md](code-review.md). The focus fix from R2 is INFERRED: jsdom cannot tell the old code from the new.

## Checks

On 179c043 every ci.yml lane exited 0, each judged by its own log: lint, typecheck, publish script 40 passed, `npm test` 2533 passed in 137 files, build and check-export, cap sync, Gradle, check-apk (LIVE, `ci-*.log`).

## Residuals

- Native fill on a device is unproven.
- R3-S1 and R6-S1: the hold after deleting a capped login is device-side, and a second login of the same bank starts uncapped. A full fix needs a schema change.
- R3-S5 (refusal reads as host_error) and R3-S3 (the Add dialog does not say the app will fill) are deferred to the mockup pick.

## Scratch files

scratch-*.png, mockups-option-a.png, mockup-option-c-option-cards.png and mockup-option-d-line-and-sheet.png are scratch or superseded shots. Ignore them; the -2 files above replace the last two.

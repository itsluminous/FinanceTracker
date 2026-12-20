# Code review: Refresh fills the saved login when the login asks for it

Reviewer: an adversarial subagent pipeline with three lenses (correctness, security, accessibility), run on the full uncommitted diff (16 files, +880/−12). It found no blocker. The refresh-autofill worker then fixed or deferred each finding below and re-ran every ci.yml step.

## Should-fix

| ID | Finding | Disposition |
|---|---|---|
| CR-1 | `/dev/refresh-from-settings` had no preview guard, so plain `npm run dev` would list and decrypt real logins against real Supabase. | **Fixed.** The page shows only "Start the app with npm run dev:preview…" unless `BACKEND_KIND === 'preview'`. New test `__tests__/dev-preview/refresh-from-settings-guard.test.tsx`, red without the check (`devguard-red.log`), green with it (`devguard-green.log`). |
| CR-2 | In auto mode, or in autofill before the fill, the login hint said "Type your login…". | **Fixed.** `needs_user` now carries `loginHelp`: `tap_login` right after the app filled the form, `finish` for any other login page outside user_types. user_types keeps the old hint. |
| CR-3 | PNB autofill asks the person for the CAPTCHA on the page, which the hint did not mention. | **Fixed in the copy.** The `tap_login` hint says "Type anything else the page asks for, such as the characters in a picture, then tap the site's own Login button." PNB keeps all three modes (DECISIONS.md). |
| CR-4 | `needsVault` used the saved mode, so a login capped after a security prompt still asked for the passphrase. | **Fixed.** The controller asks for the vault only if `effectiveLoginMode(saved, adapter max, cap)` is not user_types. New test in `login-mode-refresh.test.tsx`: 1 unlock with the old controller (`capped-red.log`), 0 with the fix (`capped-green.log`). |
| CR-5 | A cap read that failed showed a made-up cool-off date, and the raise button then said cool_off. | **Fixed.** A cap with no security prompt on record shows "…or the app could not check this login's setting" and a Check again button, never a date. Test added. |
| CR-6 | `disabled = busy` dropped focus during a save, and the choice jumped back until the save ended. | **Fixed.** Radios stay enabled. The new choice shows at once and reverts if the save fails. The test checks focus and checked state during the save. |
| CR-7 | The raise button announced nothing and left focus on a removed node. | **Fixed.** A status line says filling is allowed again, and focus moves to the checked radio. Tested. |
| CR-8 | Paused options were not explained where they are. | **Fixed.** Each paused option's description starts "Paused.", and the group's `aria-describedby` points to the notice. Tested. |
| CR-9 | Only the 16 px radio was a tap target. | **Fixed.** Each option is a `<label>` card, `min-h-11`, with a focus ring, as in accounts-settings. |
| CR-10 | The selected card's description was about 3.9:1 contrast. | **Fixed.** Descriptions use `text-foreground`. |
| CR-11 | Every card's group and button had the same accessible name. | **Fixed.** "How the app logs in to HDFC Bank, Savings", and the same for the raise and Check again buttons. |
| CR-12 | Weak tests: a loose `/offline\|could not save/i`, no capped-run test, a stale comment. | **Fixed:** exact alert text, the capped-run test, the comment. **Not added:** a separate engine test per mode. The auto path is covered by the existing HDFC engine tests (30/30, INFERRED as sufficient). |

## Nits

| ID | Finding | Disposition |
|---|---|---|
| CR-13 | The cap test depended on the time zone. | **Fixed.** NOW is local noon; the file passes under `TZ=America/Los_Angeles`. |
| CR-14 | `lib/db/refresh.ts` cast `login_mode` without checking it. | **Fixed.** An unknown value reads as user_types. |
| CR-15 | The login hint is not in a live region. | **Deferred.** It sits in the run bar beside "Needs you: log in on the page", which the run screen already shows; changing announcements there is outside this fix. |
| CR-16 | "for 7 days" and "faster login" were unclear. | **Fixed.** "for at least 7 days, until you allow filling again"; button "Allow filling my login again". |
| CR-17 | No `onSaved` callback to the parent. | **Deferred.** Nothing else on the page reads the mode; the card is keyed by the saved mode, so a reload shows it. |
| CR-18 | Status and error not tied to the group. | **Fixed.** The error id joins the group's `aria-describedby`; the status line is `role=status`. |
| CR-19 | Mode lists duplicated; `needsUser` has 9 positional parameters. | **Deferred.** A refactor outside the bug. |
| CR-20 | The fake's merged-row check applied to every table. | **Fixed.** Only provider_logins checks the merged row. |
| CR-21 | Stale closure in the dev page's seed button. | **Deferred.** Dev-only; the seed works from a fresh load, which is how the page is used. |
| CR-22 | `evidence-work/` is not in .gitignore. | **Handled.** It is not staged or committed. |
| CR-23 | New logins still start at user_types. | **Kept, open question for kupraki** (FINDINGS.md). |

## Rejected

- The hard-coded HDFC note: intended, since only HDFC has the documented password-reset reaction.
- `allow-same-origin` on the dev stand-in iframe: the iframe runs no script.
- Part of a nit on the fake's defaults: they match `supabase/DB_Setup.sql`.

## Checks after the fixes

lint 0, typecheck 0, publish script 40 passed, `npm test` 135 files / 2502 tests passed, build + `out/index.html` + check-export 0, cap sync 0, Gradle `assembleDebug testDebugUnitTest lintDebug assembleRelease` BUILD SUCCESSFUL, check-apk 0. Each lane was judged by its own log and exit code.

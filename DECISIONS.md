# Decisions: Refresh fills the saved login

kupraki reported that on the installed v0.0.1 APK, Refresh opens the HDFC page and only waits: no vault prompt and no fill. The cause: every login gets the column default `login_mode = 'user_types'` ([supabase/DB_Setup.sql:98](supabase/DB_Setup.sql)), and no screen could change it, because the port from BankrollTracker left out the login-mode control. These are the calls the refresh-autofill worker made.

## Decided by kupraki

- **Every login fills by default.** kupraki answered on 20 Dec 2026: "Start new HDFC logins at filling — all logins should autofill. This is the point of having vault". Settings > Accounts saves a new HDFC or PNB login at "Fill my login, I tap Login" (`defaultLoginMode`, commit fea9c32). This replaces the first round's call to keep new logins at typing.
- **Mockups before keeping the screen.** Asked whether to keep the built "How the app logs in" radio group, kupraki chose "Show mockup options first". Four options were drawn in [login-fill-mockups.html](login-fill-mockups.html).
- **Option D, and BankrollTracker's behaviour.** kupraki picked "One 'Logs in:' line with Change" and wrote: "I want the automation to behave exactly as it does in /Users/kupraki/repo/BankrollTracker. When adding logins in account, users can choose whether it is fully automatic, or autofill with user login, or user types login. Also, in Bankrolltracker, if user chooses automatic, and if login fails, the app automatically switches that toggle to manual for next run for that account". He then said not to ask again and to build it.

## Decisions to evaluate

- **The Add dialog offers the three modes.** After the provider is picked, a "How the app logs in" group lists "I type the login", "Fill my login, I tap Login" and "Fully automatic", starting at "Fill my login, I tap Login", kupraki's earlier default. A provider that offers one mode shows no group. Under a deleted capped login's hold the group is replaced by a line saying the new login starts at "I type the login" and why; the database then restarts a 7-day cool-off on the new row. If the hold changes while the dialog is open, Save stops once and says why, so what is saved is what the dialog said. BankrollTracker's own add dialog has no mode choice (its choice is on the card); this follows kupraki's description instead.
- **"Fully automatic" is the label for auto**, BankrollTracker's word. The other two labels already matched.
- **The switch to typing after a failed login is the security-prompt cap, as in BankrollTracker.** BankrollTracker lowers a login only in `onSecurityPrompt`: `capAfterSecurityPrompt` caps it at user_types for 7 days and keeps the person's choice. This app's engine is a port of the same logic. The card now shows it: "Logs in: I type the login", a Paused badge, the date of the prompt and the date filling can be allowed again.
- **A rejected password does not lower the mode**, as in BankrollTracker, where `login_rejected`, `captcha_wrong` and `locked` block retries until `clearLoginBlock` and leave the mode alone.
- **The card line shows the mode the next run will use**, from what the database holds (not a choice still saving), so a paused login reads "I type the login". The card re-reads the cap whenever the app writes it, so a run started from Settings changes the line at once.
- **The sheet checks the saved choice while paused, where BankrollTracker checks the lowered mode.** Three differences kupraki would see after a security prompt: (a) BankrollTracker's checked radio is "I type the login", here it is the saved choice, with "Paused." before it and the sentence "Your saved choice is ... The app goes back to it once you allow filling your login again"; (b) BankrollTracker has a "Keep "I type the login" from now on" button, here picking "I type the login" in the sheet does the same; (c) BankrollTracker disables every option above the cap, here the choice made before the pause stays choosable (the cap still applies) and the others are refused with a message. Kept for the earlier accessibility rounds (a disabled checked radio leaves the Tab order).
- **The sheet opens on the checked option and gives focus back to Change.** Radix focuses the first radio and, with no trigger, returns focus to nothing. A save or check that ends after the sheet closes is said on the card.

- **Logins saved before this release move to filling, as a data migration.** Every existing login is at user_types, because nothing could set the mode. `supabase/migrations/20261224000000_logins_fill_by_default.sql` moves HDFC and PNB logins at user_types to autofill, and records each one in an owner-only list table so `supabase/ROLLBACK_20261224_logins_fill_by_default.md` can put them back. No table, column, default or policy changes. The column default stays user_types, because the app writes the mode on insert and a row made any other way should still start at typing. The cap trigger runs only when the cap columns change, so a capped login keeps its cap and still types nothing until its cool-off ends. It must run just before the release is deployed: it stops with an error, changing nothing, when any HDFC or PNB login already fills, because those mean the new app is in use and some logins at typing may be chosen. The list table stays after the release (emptied, never dropped) as the mark that it ran. It cannot tell a choice from the old default when every login is at typing; a run-once mark in DB_Setup.sql would, but that is a schema change. **Applied by kupraki** on 21 Dec 2026 in the Supabase SQL editor, with its check script after it; every row came back true (output below). The refresh-autofill worker ran no SQL. The row names match the check script as of f1fe3ba; the current one adds two rows (service_role has no rights on the list table; every listed login is now at autofill), not part of that run.

  ```
  check_name,ok
  all checks,true
  every listed login was at user_types and is HDFC or PNB,true
  no HDFC or PNB login is left at user_types that was there before the migration,true
  no other provider was moved to filling,true
  the app's roles cannot read the list table,true
  the column default is still user_types,true
  the list table is there with row level security on,true
  ```
- **Only HDFC and PNB.** They are the only providers whose reader can fill (`offeredLoginModes` gives all three modes). Every other provider offers typing only and is not touched.
- **PNB keeps filling.** PNB's page has a picture CAPTCHA. With filling, the app fills the user ID and password and the person types the CAPTCHA and taps Login. Offering PNB typing only would take away a mode its reader supports.
- **HDFC note.** It says HDFC has asked for a password reset after an app filled in the login, and that the app then taps nothing, stops and goes back to "I type the login" for at least 7 days. This is the existing engine behaviour (`capAfterSecurityPrompt`).
- **A capped login asks for no passphrase.** Refresh asks for the vault only when the mode the engine will use (saved mode, lowered by the reader's max and any cap) fills something.
- **A cap the app could not read is not shown as a cool-off.** The control says it could not check and offers Check again.
- **The hold after deleting a capped login lives on the device** (`lib/refresh-ui/deleted-cap-hold.ts`). Re-adding the login on the same device keeps the cap. A hold that survives other devices needs a schema change, which was not made (residual in [code-review.md](code-review.md)).
- **R2-S2's proposed fix rejected**, because it conflicts with R2-C3.
- **Mode-aware login hint.** The run bar says type the login, tap Login on the filled form, or finish the bank's own step, as fits the mode.
- **Dev page for the whole chain.** `/dev/refresh-from-settings` (a `page.dev.tsx`, never built) runs Refresh on the dev preview's HDFC logins against a made-up stand-in bank page, and only on the preview backend.
- **The dev fake applies the column defaults** and refuses an invalid mode, as the real table does. Its missing default is why the preview never showed the bug.
- **Review stopped at round 6**, past the five-round cap, because the screen is being redesigned. The R6 findings are recorded as open in [code-review.md](code-review.md).
- **The redesign had its own series, D1 to D3**, the three-round default. No round came back clean; the last blocker was in D1. What was deferred or accepted is in [code-review.md](code-review.md).

## Not changed

- No package.json or Gradle dependency, no .env.local, nothing run against live Supabase.
- No change to the HDFC or PNB adapters, the native fill code or Settings > Vault.
- No change to the engine or the cap logic: the BankrollTracker behaviour was already ported, and only the screens changed.

# Decisions: login modes for every provider with a reader

kupraki asked, on v0.0.2, for every provider with a reader to offer the login modes HDFC and PNB have, working as BankrollTracker does, with the same screens. These are the calls the login-modes worker made. FINDINGS.md has the provider table and the evidence.

## Decisions to evaluate

- **Filling hands over after the fill.** A new adapter flag, `handsOverAfterFill`, makes the engine fill each saved field once on the sign-in page, tap nothing, and then wait on the page's address as "I type the login" does. The person does the CAPTCHA, OTP, checkbox or date of birth and taps the site's own Login. Without the flag, the engine drives every page after the fill itself, and the OTP pages of EPFO and SBI (six one-digit boxes) and ICICI's reCAPTCHA would end the login as layout_changed.
- **Eight providers offer filling, none new offers fully automatic.** EPFO, Protean CRA, ICICI, SBI, Canara, Zerodha, MF Central and Tata AIA. Fully automatic needs the app to tap Login and to tell a refused login from a puzzle, and no wrong-password page of these eight was captured. HDFC and PNB are unchanged.
- **A saved "Fully automatic" on a hand-over provider runs as filling.** The engine records `requested: auto, used: autofill` and never taps Login. The Add dialog and Change offer only the modes the registry lists, so only a row written outside the app reaches it.
- **Tata AIA fills the username only.** Its sign-in form asks for the date of birth, which the vault does not save.
- **Groww stays at typing, and its PIN mapping was fixed.** The vault's password field holds the Groww PIN. The old `loginForm` mapped it onto Groww's login password, which would have typed the PIN as the password in any mode above typing.
- **No data migration.** New logins of the eight start at filling (`defaultLoginMode`), as kupraki decided for HDFC and PNB. Existing logins keep their mode. `logins-fill-by-default.static.test.ts` now pins the shipped migration's list (HDFC, PNB) instead of following the registry, so the test stays true to the migration that ran.
- **The engine checks every target before typing.** A field is typed only when its selector matches exactly one element, the password only into an INPUT of type password, and only while the page's address is the sign-in page, on the page read and again on the page typed on. Anything else types nothing and the person is told to type the login.
- **MF Central fills only on /investor/signin.** Every /investor route is signed out, and no other one was captured.
- **A page with no form yet is waited for.** MF Central opens on an intro with its own Login. The fill gives up only on a form it will not type into, or a page that keeps changing, after three tries.
- **A quick login right after the fill still fails as a session left open.** It fails closed. The case needs the person to finish within one poll of the fill.
- **The dev page covers two shapes.** `/dev/refresh-login-modes` runs EPFO (CAPTCHA, then an OTP page) and Zerodha (no CAPTCHA, 2FA after Login) on made-up stand-in pages and vault entries.
- **The before state came from a throwaway worktree at 8ea72fe.** Its server was stopped and the worktree removed after use.
- **L1-A6 accepted.** "The app could not fill your saved login" stays, though one field may be in. In the common case nothing was typed.

## Decided by kupraki

- **Existing logins keep their mode.** Asked whether existing logins of the eight should move from typing to filling, kupraki answered on 21 Dec 2026: "Keep existing logins as they are". No migration is written; each login can be switched with Change.

- **Any failed login is skipped until the person allows it (L1-S5).** Asked whether the app should stop filling a saved password the site refused, kupraki replied on 21 Dec 2026: "this does not have to be specific to wrong password. Learn from BankrollTracker project. Essentially any login failure would disable next login." BankrollTracker blocks only a refused login, and only on a bank with an attempt limit (HDFC and PNB here); it lowers a login to typing only after a security prompt. Offered the two ways to apply it to every failure, kupraki chose "Skip the login until the person allows it". Built in 6b22ee8 and 877bd21: for every provider, a login whose newest ended login step failed is skipped by "Retry failed only" and "Full refresh" until the person taps "I checked. Try this login again". This is the existing notice and clear, with a new cause, `login_failed`. No database change.

- **Superseded on 26 Dec 2026: only a login the site may have counted is skipped.** kupraki asked that a page that did not draw, a field not saved, or a login whose details were never entered no longer block, and chose to record it in the error code with no schema change. A login step whose password, PIN or date of birth may have reached the site and that stops with a code not saying how the site answered is stored as the new code `login_unconfirmed`. Blocking codes: `login_rejected`, `captcha_wrong`, `locked`, `otp_timeout`, `otp_wrong`, `security_prompt`, `login_blocked`, `login_unconfirmed`, and a failed step with no code (an unknown code from another app version reads as none). The exceptions below are kept only for a stop before anything was sent; a cancelled run after a send does not block (residual).

## Decisions to evaluate (the failed-login block)

- **What does not count as a failure:** a run the person stopped, a locked vault (nothing typed), and a provider with no reader. These are the exceptions stated when kupraki chose. Everything else counts, including a maintenance stop, a security prompt (also capped at typing, as before), a session left open and an unreadable saved password.
- **The block is read from the run history, not from a new stored flag.** It holds on every device that shares the history, and a run that skips the login records the skip, which keeps it blocked. A stored flag would need a change to the device's saved record format (an old record would then read as unreadable and fail closed for every login) or a database column.
- **The clear is the existing one**, which settles at the newest ended login step on this device. A login done since, on any device, also ends the block.
- **For HDFC and PNB the attempt count stays.** A clear settles the count, so after a clear the bank gets its full tries again, as BankrollTracker's clear does.
- **"Retry failed only" is hidden while every failed login is blocked**, as before for a refused login. It returns when the person clears the block.
- **Review series F ran after the three L rounds.** It is separate work from kupraki's answer, so it got its own rounds: F1 (three lenses) found three wording issues, fixed; F2 clean.

# Findings: Refresh waits on the HDFC page and never fills the login

## Outcome

Fixed on branch `pf-refresh-autofill` (local commits, not pushed). Each HDFC or PNB login in Settings > Accounts now has "How the app logs in". With "Fill my login, I tap Login", Refresh asks for the vault passphrase, fills the saved login on the bank page and waits for the person to tap Login. Shown with made-up data in the dev preview (LIVE) and in Vitest (LIVE). On a real device, unproven (no emulator).

## Cause

- Every login gets `login_mode = 'user_types'` from the column default, [supabase/DB_Setup.sql:98](supabase/DB_Setup.sql). No screen or code path at origin/main 80961f8 writes the column, so every login stays at "I type the login" (LIVE, code read and falsifier).
- [hooks/use-refresh-controller.ts](hooks/use-refresh-controller.ts) at main: with every login at user_types, `needsVault` is false, so no unlock prompt appears and the `noCredentials` resolver is used (LIVE).
- [lib/refresh/engine.ts:455](lib/refresh/engine.ts): the effective mode is user_types, so the engine fills nothing, shows "Type your login…" and ends the step with `login_timeout` after 5 minutes. This matches kupraki's report (LIVE in test, INFERRED for the APK).
- [lib/refresh-ui/vault-resolver.ts:51](lib/refresh-ui/vault-resolver.ts) also refuses to decrypt a user_types login (LIVE).
- Ruled out: R8 stripping or a missing plugin (the release bundle has the fill code, [v001-apk-bundle-check.txt](v001-apk-bundle-check.txt)); the HDFC adapter (its tests pass 30/30, [baseline-hdfc-engine.log](baseline-hdfc-engine.log)). The dev preview hid the bug because its fake database had no column default (LIVE).

## Confidence and falsifier

Confidence: HIGH. Falsifier RAN: `__tests__/settings/login-mode-refresh.test.tsx` drives Settings > Accounts and Refresh against the fake backend and a stand-in HDFC page with SENTINEL values.

- Red at main ([falsifier-red.log](falsifier-red.log)), 2 of 2 failed: the fake stored no mode at all (`expected undefined to be 'user_types'`), and Settings has no "How the app logs in" control.
- Green with the fix ([falsifier-green.log](falsifier-green.log)): at the default mode, 0 vault unlocks, nothing filled, step `login_timeout`, as kupraki saw. After choosing "Fill my login, I tap Login": 1 unlock, both fields filled, login and read steps done.
- A capped login asks for no passphrase: red with the old controller ([capped-red.log](capped-red.log)), green with the fix ([capped-green.log](capped-green.log)).

If the APK had stripped the fill code, the falsifier would pass while the device still failed. The bundle check rules that out.

## Recommendation

Merge the fix. In Settings > Accounts, kupraki chooses "Fill my login, I tap Login" for the HDFC login, then runs Refresh on the phone to confirm the native fill. All ci.yml lanes pass ([code-review.md](code-review.md), Checks after the fixes).

## Decisions to evaluate

Full list in [DECISIONS.md](DECISIONS.md). The main ones:

- New logins still start at "I type the login"; filling is opt-in per login.
- HDFC and PNB offer all three modes; HDFC's card explains its password-reset risk.
- Refresh asks for the vault only when the mode it will really use fills something, so a capped login skips the prompt.
- The run bar's login hint now matches the mode.
- No schema, RLS, migration or dependency change: the fix writes the existing `login_mode` column.

## Open questions

- Should new HDFC logins start at a filling mode instead of typing? Default taken: keep "I type the login".
- No Android emulator was available (`no_emulator_binary`). Default taken: prove the chain in the browser dev preview and in Vitest; leave the device check to kupraki.

## Evidence

- Before: [before-accounts-card-no-mode-choice.png](before-accounts-card-no-mode-choice.png), [before-refresh-waits-no-fill.png](before-refresh-waits-no-fill.png), [before-refresh-waits-take2.mp4](before-refresh-waits-take2.mp4).
- After: [after-accounts-mode-card-saved.png](after-accounts-mode-card-saved.png), [after-refresh-asks-unlock-and-fills.mp4](after-refresh-asks-unlock-and-fills.mp4), [after-refresh-asks-vault-passphrase.png](after-refresh-asks-vault-passphrase.png), [after-login-hint-tap-login.png](after-login-hint-tap-login.png), [after-refresh-finished.png](after-refresh-finished.png).
- Tests: [hint-red.log](hint-red.log) / [hint-green.log](hint-green.log), [devguard-red.log](devguard-red.log) / [devguard-green.log](devguard-green.log), [control.log](control.log).
- CI lanes: [ci-lint.log](ci-lint.log), [ci-typecheck.log](ci-typecheck.log), [ci-publish-script.log](ci-publish-script.log), [ci-test.log](ci-test.log), [ci-build.log](ci-build.log), [ci-check-export.log](ci-check-export.log), [ci-cap-sync.log](ci-cap-sync.log), [ci-gradle.log](ci-gradle.log), [ci-check-apk.log](ci-check-apk.log).
- Review: [code-review.md](code-review.md). Method: [method-and-environment.md](method-and-environment.md).

## Residuals

- The native fill on a device is unproven; the browser stand-in uses the same engine but not the Android WebView plugin.
- A cap stored with a reason other than a security prompt shows as "could not check" with Check again (INFERRED: no such reason is written today).
- Deferred review nits CR-15, CR-17, CR-19 and CR-21 ([code-review.md](code-review.md)).

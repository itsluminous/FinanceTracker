# Decisions: Refresh fills the saved login

kupraki reported that on the installed v0.0.1 APK, Refresh opens the HDFC page and only waits: no vault prompt and no fill. The cause: every login gets the column default `login_mode = 'user_types'` ([supabase/DB_Setup.sql:98](supabase/DB_Setup.sql)), and no screen could change it, because the port from BankrollTracker left out the login-mode control. These are the calls the refresh-autofill worker made.

## Decided by kupraki

- **Every login fills by default.** kupraki answered on 20 Dec 2026: "Start new HDFC logins at filling — all logins should autofill. This is the point of having vault". Settings > Accounts saves a new HDFC or PNB login at "Fill my login, I tap Login" (`defaultLoginMode`, commit fea9c32). This replaces the first round's call to keep new logins at typing.
- **Mockups before keeping the screen.** Asked whether to keep the built "How the app logs in" radio group, kupraki chose "Show mockup options first". The pick is open: four options in [login-fill-mockups.html](login-fill-mockups.html).

## Decisions to evaluate

- **Logins saved before this release move to filling, as a data migration.** Every existing login is at user_types, because nothing could set the mode. `supabase/migrations/20261224000000_logins_fill_by_default.sql` moves HDFC and PNB logins at user_types to autofill, and records each one in an owner-only list table so `supabase/ROLLBACK_20261224_logins_fill_by_default.md` can put them back. No table, column, default or policy changes. The column default stays user_types, because the app writes the mode on insert and a row made any other way should still start at typing. The cap trigger runs only when the cap columns change, so a capped login keeps its cap and still types nothing until its cool-off ends. Not run against any database; applying it needs kupraki's go-ahead.
- **Only HDFC and PNB.** They are the only providers whose reader can fill (`offeredLoginModes` gives all three modes). Every other provider offers typing only and is not touched.
- **PNB keeps filling.** PNB's page has a picture CAPTCHA. With filling, the app fills the user ID and password and the person types the CAPTCHA and taps Login. Offering PNB typing only would take away a mode its reader supports.
- **HDFC note.** HDFC's card says HDFC has asked for a password reset after an app filled the login, and that the app then types nothing for at least 7 days. This is the existing engine behaviour (`capAfterSecurityPrompt`).
- **A capped login asks for no passphrase.** Refresh asks for the vault only when the mode the engine will use (saved mode, lowered by the reader's max and any cap) fills something.
- **A cap the app could not read is not shown as a cool-off.** The control says it could not check and offers Check again.
- **The hold after deleting a capped login lives on the device** (`lib/refresh-ui/deleted-cap-hold.ts`). Re-adding the login on the same device keeps the cap. A hold that survives other devices needs a schema change, which was not made (residual in [code-review.md](code-review.md)).
- **R2-S2's proposed fix rejected**, because it conflicts with R2-C3.
- **Mode-aware login hint.** The run bar says type the login, tap Login on the filled form, or finish the bank's own step, as fits the mode.
- **Dev page for the whole chain.** `/dev/refresh-from-settings` (a `page.dev.tsx`, never built) runs Refresh on the dev preview's HDFC logins against a made-up stand-in bank page, and only on the preview backend.
- **The dev fake applies the column defaults** and refuses an invalid mode, as the real table does. Its missing default is why the preview never showed the bug.
- **Review stopped at round 6**, past the five-round cap, because the screen is being redesigned. The R6 findings are recorded as open in [code-review.md](code-review.md).

## Not changed

- No package.json or Gradle dependency, no .env.local, nothing run against live Supabase.
- No change to the HDFC or PNB adapters, the native fill code or Settings > Vault.
- No app code after 179c043: the mockups are a standalone HTML file.

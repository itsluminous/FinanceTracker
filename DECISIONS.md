# Decisions: Refresh fills the saved login

kupraki reported that on the installed v0.0.1 APK, Refresh opens the HDFC page and only waits: no vault prompt and no fill. The cause: every login gets the column default `login_mode = 'user_types'` ([supabase/DB_Setup.sql:98](supabase/DB_Setup.sql)), and no screen could change it, because the port from BankrollTracker left out the login-mode control. These are the calls the refresh-autofill worker made in the fix.

## Decisions to evaluate

- **New logins keep "I type the login".** The default stays user_types, and the person opts into filling per login in Settings > Accounts. Filling needs the vault passphrase and puts a saved password on a bank page, so the app does not start doing it without being asked. Open question for kupraki in FINDINGS.md.
- **Where the choice lives.** A "How the app logs in" radio group on each login's card in Settings > Accounts. It writes only `provider_logins.login_mode`, which already exists and which the RLS owner "for all" policy already allows. No schema, RLS or migration change. Settings > Vault was not touched, as another worker is changing it.
- **Which modes a provider offers.** A webview provider with a ported reader offers user_types up to its adapter's `maxLoginMode`. HDFC and PNB offer all three. Every other provider offers user_types only, so the control is hidden for them.
- **HDFC note.** HDFC's card says HDFC has asked for a password reset after an app typed the login, and that the app then stops and goes back to typing for at least 7 days. This is the existing engine behaviour (`capAfterSecurityPrompt`), now explained where the choice is made.
- **PNB keeps autofill and auto.** PNB's login page has a picture CAPTCHA. In autofill the person types it; in auto the app asks for it. The autofill hint now says to type anything else the page asks for, such as the characters in a picture. The alternative, offering PNB typing only, would take away a mode its reader supports.
- **A capped login asks for no passphrase.** The Refresh controller now asks for the vault only when the mode the engine will actually use (saved mode, lowered by the reader's max and any cap) fills something. A cap that cannot be read counts as no cap here, so the vault is asked for and the engine still applies the real cap.
- **A cap the app could not read is not shown as a cool-off.** The policy store returns a closed cap when it cannot read the row. The control now says it could not check and offers Check again, instead of a cool-off date that is not real.
- **Mode-aware login hint.** The run bar's hint on the bank page now depends on what the person has to do: type the login (user_types), tap Login on the form the app filled (autofill, just filled), or finish the bank's own step (any other login page outside user_types). The event carries this as `loginHelp`.
- **Dev page for the whole chain.** `/dev/refresh-from-settings` (a `page.dev.tsx`, never in a build) runs Refresh on the HDFC logins saved in the dev preview's Settings, with the app's own VaultProvider and a made-up stand-in bank page. It runs only on the preview backend and shows a notice on plain `npm run dev`. Buttons seed a made-up vault and login, and unlock after 8 s, because the browser tool cannot type into password fields.
- **The dev fake now applies the column defaults.** New provider_logins rows in `lib/dev-preview/fake-supabase.ts` get `login_mode = 'user_types'`, `login_mode_cap = null` and `sort_order = 0`, and an invalid mode is refused, as in the real table. The fake had no default, which is why the preview never showed the bug.

## Not changed

- No package.json or Gradle dependency, no .env.local, nothing against live Supabase.
- No change to the HDFC or PNB adapters or to the native fill code.

# Decisions: login cards in Settings, Accounts

## Outcome
Login cards no longer show the Reads line, account names or internal ids. A card keeps the login's name, "Not saved: ..." or "All details saved.", "Logs in:" with Change, the PNB pause line, Edit and Delete. Commits 28718b6, b8719ba, e8dde06 and 1e9108a are local on pf-accounts-card-text and not pushed.

## Decisions to evaluate
- D1 A dev-only seed adds made-up logins to /dev/preview (`logins=1`). Why: the screenshots and the test needed cards to look at. If overruled: drop 28718b6, and the test loses its seed.
- D2 "All details saved." stays. Why: login-mode-refresh.test.tsx and vault-ui.test.tsx wait for it. If overruled: change those tests.
- D3 The line for a login the app cannot read yet stays, shortened and now shown for every such login. Why: it is the only line that says how to count its balance. If overruled: delete `accounts.readerPlanned` and its line.
- D4 The Groww line now begins "This login does not read ...". Why: its "It" referred to the removed Reads sentence. If overruled: revert the one string.
- D5 The holdings query, the 9 locale keys and the registry `yields` are removed. Why: nothing reads them now. If overruled: restore them from 4302a53.
- D6 "I checked. Try this login again" is not added to the card. Why: it only ever showed in the refresh panel and dialog, which are unchanged. If overruled: a separate change.
- D7 Kotak and Tata AIA show no "Logs in:" line. This is not changed. Why: it is how those providers already were. If overruled: a separate change.

## Open questions
- A login whose provider is gone shows the raw key as its name ("old_bank"). Default taken: leave as is.
- Should the "cannot read yet" line go too? Default taken: keep it (D3).

## Gate facts
- Lanes on commit 1e9108a, clean tree, CI env: lint 0, typecheck 0, publish-script 0, build 0, out-index 0, check-export 0. The first test run exited 1: vault-ui.test.tsx:654 failed once, in a 1 s wait under 300 ms fake latency, in a file this change does not touch. The file passed 3 of 3 on its own, and the rerun exited 0 (152 files and 2776 tests passed, 14 skipped). Logs: ci.log, ci-<lane>.log, ci-test-run1.log.
- Red-first (red-first.log): the 4 tests fail on the old sources (exit 1) and pass at 1e9108a (exit 0).
- Review rounds: 3. Rounds to pass: 2 (code-review.md).
- Call sites: none touched. `listProviderLogins` keeps its signature and its one caller. No schema, migration, dependency or live Supabase change.

## Evidence
- Before: before-desktop-light.png, before-desktop-dark-2.png, before-phone-light.png, before-phone-dark.png. before-desktop-dark.png is phone width, so it is not cited.
- After, on 1e9108a: after-desktop-light-2.png, after-desktop-dark-2.png, after-phone-light-2.png, after-phone-dark-2.png. The earlier after-*.png and after-phone-dark-lower.png show the earlier wording of the Groww and "cannot read yet" lines.
- code-review.md, FINDINGS.md, ci.log and the lane logs, red-first.log.

## Residuals
- Two logins with the same provider and name get the same button names (R1-6). This was already so before the change.
- `ProviderEntry.needs` is never read (R2-6). This was already so before the change.

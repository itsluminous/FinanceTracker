# Findings: US stocks in dollars

## What changed

kupraki now types US stocks in dollars. The app fetches the ECB USD to INR rate for the value's day from api.frankfurter.dev and works out the rupees to the paisa. It saves the dollars, the rate and the rate's date with each value. Totals, the pie and the trend still read the rupee column, so nothing else changed.

- **Settings, Accounts.** The Update dialog for a US stocks account asks for dollars. It shows the ECB rate with its date and "In rupees". If the rate is from an earlier day, a note says it is the last rate published on or before that day. The card shows dollars, rupees and the rate line, and the dollars hide with the balances.
- **Offline or failed rate.** The dialog says why, offers the last rate the app has with its date, or lets kupraki type one. Try again asks again.
- **Refresh balances.** Each run updates the rate first and saves today's value with the same dollars at the new rate. Then it asks for the dollars when they are due.
- **Home.** When a rate is 3 months old or more, the app updates it quietly. If that fails, a pill says how old the rate is and offers Update rate.

Each saved value also keeps the day its dollars were typed. A Refresh copy keeps that day. Dollars typed for an earlier day, or a corrected amount, replace the dollars in the later copies, each at its own rate. Typing the same dollars again counts as typing them. kupraki chose this on 20 Dec 2026.

Branch pf-p3-us-stocks, on base 99f062a, not pushed. Migration 20261222000000 was run by kupraki, and all 10 verify checks passed. Migration 20261223000000 (the typed-on day) was run by kupraki with its verify script on 20 Dec 2026, reported done. It had to run before the app is deployed, because the app cannot list typed accounts without the new column.

## Evidence

- Video: us-stocks-entry-flow.mp4 (H.264, 18 s, desktop, light) with its step transcript. It types $1,620.40 at ₹92.45 and shows ₹1,49,805.98, then saves.
- After the change:
  - after-accounts-desktop-light-hidden.png and -shown.png: the card, masked and shown.
  - after-update-dialog-desktop-light.png: the rate from Friday for a Saturday, with the note.
  - after-update-rate-failed-phone-dark.png and after-update-typed-rate-phone-dark.png: the failure choices.
  - after-home-pill-phone-dark-hidden.png and after-home-pill-desktop-dark-hidden.png: the pill.
  - after-home-no-pill-desktop-light-hidden.png: no pill for a recent rate.
  - after-refresh-rate-line-desktop-light.png: the rate line in Refresh.
- Before the change (base 99f062a): before-accounts-desktop-light-hidden-2.png, before-update-dialog-desktop-light.png, before-home-desktop-1440-dark-hidden.png and before-home-phone-dark-hidden.png.
- Ignore before-home-desktop-dark-hidden.png, after-update-typed-rate-desktop-dark.png and after-home-pill-desktop-dark-shown.png. They were captured at phone width despite their names.
- Logs at a9cd476:
  - lint, typecheck, build and check-export: exit 0.
  - test: 2339 passed. Three 5 second timeouts in two refresh test files this change does not touch, which pass alone (59 of 59).
  - out/ has no dev-preview rate fake.
- code-review.md: 4 rounds, passed on round 4.

## Limits

- **Equal dollars typed again before the new migration** count as one run. A later correction of the run's first day changes them too.
- **Builds of this branch from before the typed-on change** must not be used after the new migration runs. Their rate copies would count as typed that day.
- **A rate typed on a weekend** stays until the ECB publishes a later day.
- **Table rule (R1-7).** The "dollars only on US stocks" rule is in the save function. A direct table write by a member could put dollars on their own other rows.
- **Rupee-only US stocks** from before this change get no pill. Refresh still asks for them weekly.
- **Very large amounts.** Above about ₹100 crore, Postgres can round differently in rare cases, and the save is refused. Nothing is saved wrong.
- **Refused redirects.** A redirect from the rate service is refused and reads as "offline".
- **Home reads every typed value** to decide whether to show the pill.
- **Rupee prefill.** The rupee box of other typed accounts still prefills while balances are hidden, as it did before.
- **The review read code only.** The subagent had no browser. Screen reader behaviour was checked through the DOM in tests, not with a real screen reader.

## Confidence

High that dollars, the rate, its date and the rupees save and show correctly, and that the dollars mask with the balances. Medium on screen reader announcements, which were not tried on a device.

## Falsifier

RAN. If the rupees were not cents times the rate rounded half up to the paisa:

- The fast-check property in __tests__/lib/fx.test.ts would fail. It compares usdToPaise with exact integer rounding over random amounts and rates.
- The database check that kupraki's verify script ran would refuse the saves.

Both passed. In the browser the dialog showed ₹1,49,805.98 for $1,620.40 at ₹92.45, which is the exact value 149,805.98.

RAN. If a rate error still landed on the dollar box in Refresh, the UI test "puts a rate error on the rate box" would fail on focus and aria-invalid. It passes, 17 of 17 in the file.

RAN. If a corrected amount skipped its own copies, the test "a corrected amount for the day already typed reaches its copies" would fail. With the old rule put back in the fake it failed, and with the fix it passes.

NOT RUN by the US stocks worker: the typed-on migration on Postgres (kupraki ran it), the app on an Android phone, and a real screen reader.

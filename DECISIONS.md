# Decisions: US stocks in dollars

## kupraki's answer to the entry question

kupraki answered the mockup in their own words (19 Dec 2026):

> whenever user triggers refresh for accounts, then dollar value is also refreshed automatically. And if there is no dollar value fetched as of the point of showing dashboard or if it is older than 3 months, then it should show a small pill to refresh the dollar value (or do in background automatically if possible).

The US stocks worker reads this as:

- kupraki types US stocks in dollars. There is no rate box.
- Each Refresh balances run fetches the ECB rate and saves a new value for the day: the same dollars at the new rate. Older days keep their own rate.
- When the newest rate is 3 months old or more, Home first updates it quietly. A pill shows only when that fails.

## Decisions to evaluate

- **Rate source.** `https://api.frankfurter.dev/v2/rate/USD/INR?providers=ECB&date=D`. v1 is deprecated, and v2 without `providers=ECB` mixes in other banks. A weekend or a holiday gets the last ECB working day, and the app shows that date.
- **New outbound origin.** `api.frankfurter.dev` is the first site the app calls besides Supabase. No CSP or Capacitor allowlist exists to change. The request carries only a date: no cookie, credentials, referrer, amount or account. Redirects are refused.
- **Storage.** Three new empty columns on holding_values: `usd_cents`, `fx_rate_micros` and `fx_rate_date`. value_paise stays the rupee amount, so totals, the pie and the trend are unchanged.
- **Rounding.** paise = cents times rate, rounded half up. The database check refuses a mismatch.
- **History.** The migration changed no row and compared every member's daily totals before and after. kupraki ran it on 19 Dec 2026, and all 10 verify checks passed.
- **Which day is asked for.** The earlier of the value's day and the UTC day, because the Indian day starts 5.5 hours sooner.
- **No rate.** Only a day before 13 Jan 2000, the first rupee rate the service has, counts as "no rate". Any other 404 is a fault with Try again.
- **A rate typed by hand.** Refresh replaces it with the ECB rate for the same day. A typed rate for a later day stays.
- **Typed-on day (kupraki's choice, 20 Dec 2026).** Migration 20261223000000 adds `usd_typed_on`. A rate copy keeps the day of the dollars it copies. Dollars typed for a day replace the dollars in later copies of that day's or older dollars, each at its own rate. Existing rows get the first day of their run of equal dollars. kupraki ran it and its verify script on 20 Dec 2026 and reported them done.
- **Hidden balances.** The Update dialog starts the dollar box empty while balances are hidden. The rupee box for other accounts still prefills, as it did before this change.

## Open questions

- Should Refresh update the rate on days with no new dollars? Assumed yes.
- Is 3 months the right age for the pill? Kept as written.

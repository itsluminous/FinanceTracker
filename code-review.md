# Code review: US stocks in dollars

A review subagent read the committed diff from 99f062a with three lenses: correctness (rate date, rounding to the paisa, history unchanged), security (the new origin, what is sent, logs) and accessibility. It had no browser or server, so it read the code and ran the tests.

Round 1: CHANGES. 1 major, 11 minor, 5 nits. Fixed in 327db88, except the items marked below.
Round 2: PASS. 0 major, 3 minor, 7 nits. Fixed in 454227d, except the items marked below.
Round 3: CHANGES. 1 major, 2 minor, 3 nits, on the typed-on column kupraki chose for R1-1 (0a12702). Fixed in 8c771de.
Round 4: PASS. 0 major, 1 minor, 3 nits. Fixed in a9cd476.

## Round 1

| Id | Severity | What | Status |
|---|---|---|---|
| R1-1 | major | A rate copy and a typed value looked the same, so dollars typed for an earlier day, or a corrected amount, never reached the later copies or the card | fixed: kupraki chose a typed-on column (0a12702, 8c771de), tested |
| R1-2 | minor | Typing the same dollars again did not clear "Due for a new value" | fixed with R1-1, tested |
| R1-3 | minor | In Refresh, a rate error was shown and focused on the dollar box | fixed, tested |
| R1-4 | minor | A hand-typed rate was kept when the ECB rate for the same day arrived | fixed, tested |
| R1-5 | minor | The time limit stopped at the headers, so a stalled body could hang the dialog and Refresh | fixed, tested |
| R1-6 | minor | The Update dialog prefilled the dollars while balances were hidden | fixed, tested |
| R1-7 | minor | "Dollars only on US stocks" is checked in the save function, not on the table | limit, recorded in FINDINGS.md |
| R1-8 | minor | A typed rate "92,31" became 9231 | fixed, tested |
| R1-9 | minor | From 00:00 to 05:29 IST the app could ask for a day still in the future in UTC | fixed, tested |
| R1-10 | minor | The Home pill's failure might not be read out, and focus dropped on success | fixed, tested |
| R1-11 | minor | The rate arrived in a new live region, and Try again lost the focus | fixed, tested |
| R1-12 | minor | A US stocks account saved in rupees only never shows the pill | limit, recorded |
| R1-13 | nit | Above about ₹100 crore Postgres and the app can round differently, and the save is refused | limit, recorded |
| R1-14 | nit | Any 404 read as "no rate", and redirects were followed | fixed, tested |
| R1-15 | nit | An unused locale key and helper | fixed |
| R1-16 | nit | The fake database skipped the digit limits and the real-date check | fixed |
| R1-17 | nit | Home reads every typed value to decide on the pill | limit, recorded |

## Round 2

| Id | Severity | What | Status |
|---|---|---|---|
| R2-1 | minor | The rate region reread everything on each typed digit | fixed |
| R2-2 | minor | Focus moved when the answer came even if the person had moved on | fixed, tested |
| R2-3 | nit | A late answer after the limit could still hang on the body | fixed, tested |
| R2-4 | nit | The first day with a rupee rate is 13 Jan 2000, not 4 Jan 1999 | fixed, checked against the service, tested |
| R2-5 | nit | With two accounts the "latest rate" line could name a rate only one uses | fixed, tested |
| R2-6 | nit | A rate typed on a weekend stays until the next ECB day | limit, same cause as R1-1 |
| R2-7 | nit | A retry that ended in "no rate" left the focus lost | fixed |
| R2-8 | minor | The earlier-day note blamed weekends on a weekday morning | fixed, tested |
| R2-9 | nit | A refused redirect reads as offline | limit, recorded |
| R2-10 | nit | Some new branches had no assertion | fixed |

## Round 3

| Id | Severity | What | Status |
|---|---|---|---|
| R3-1 | major | A corrected amount for a day already typed skipped that day's own copies | fixed, tested, and the test fails on the old rule |
| R3-2 | minor | The migration did not say it must run before the app that reads the column | fixed in the header |
| R3-3 | minor | Older builds of the branch would mark their copies as typed that day | stated in the header |
| R3-4 | nit | The fake accepted an unreal typed-on date | fixed, tested |
| R3-5 | nit | No test for another account | fixed |
| R3-6 | nit | The records still called R1-1 and R1-2 open | fixed |

## Round 4

| Id | Severity | What | Status |
|---|---|---|---|
| R4-1 | minor | Equal dollars typed again before the migration count as one run, so a correction of the first day changes them too | stated in the header, no data can tell them apart |
| R4-2 | nit | A stale comment on usdTypedOn | fixed |
| R4-3 | nit | No test for a later rupee-only value | fixed |
| R4-4 | nit | No test for the typed-on checks in the fake | fixed |

Rounds to pass: 4

Why 4 rounds: round 2 passed the first approach. kupraki's answer to R1-1 then added a schema change, a typed-on column with a migration that rewrites saved rows, so rounds 3 and 4 reviewed that new code.

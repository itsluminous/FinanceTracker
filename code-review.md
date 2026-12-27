# Code review: login cards in Settings, Accounts

Reviewer: an adversarial subagent (correctness, security and accessibility lenses, Amazon CCR). It got the diff and kupraki's requirement, not the author's reasoning. From round 2 it got only the delta since the last reviewed commit, with the earlier findings and what became of each.

Round 1: commit b8719ba (4302a53..b8719ba), 6 findings, 1 blocking, 1 pre-existing. Dispositions: R1-1 fixed, R1-2 fixed, R1-3 kept and shortened (D3), R1-4 fixed, R1-5 fixed, R1-6 accepted as a residual.
Round 2: commit e8dde06 (b8719ba..e8dde06), 6 findings, 0 blocking, 4 pre-existing. Dispositions: R2-1 closed by the CI rerun on 1e9108a, R2-2 left as an open question, R2-3 fixed, R2-4 fixed, R2-5 fixed, R2-6 left as is.
Round 3: commit 1e9108a (e8dde06..1e9108a), 3 findings, 0 blocking, 0 pre-existing. Dispositions: R3-1 closed by the reruns on 1e9108a, R3-2 and R3-3 left as is.
Rounds to pass: 2

Round 2 was the first with no blocking finding. Round 3 checked the round 2 fixes.

## Round 1 (b8719ba)

- **R1-1, blocking, correctness.** `ProviderYield`, `ProviderEntry.yields` and the `YIELDS` map in lib/providers/registry.ts had no reader once the Reads line was gone. The only reference left was an assertion in `__tests__/providers/registry.test.ts`. **Fixed in e8dde06:** the type, the field, the map, the line in `planned()` and the 11 per-provider `yields:` values are removed, and so is the assertion. grep finds no `yields` left in lib, components, app, `__tests__`, docs, .github or android.
- **R1-2, copy and accessibility.** `accounts.typedToo` began "It does not read ...". Its "It" pointed back to the Reads sentence, which is gone. **Fixed:** "This login does not read {categories}. Add those under Accounts you type in." Both tests that check it are updated.
- **R1-3, scope.** `accounts.readerPlanned` belonged to the old Reads slot and is not on kupraki's keep list. **Kept and shortened** (DECISIONS.md D3), because it is the only line that says how to count such a login's balance.
- **R1-4, test.** The PNB pause line was read synchronously, but it renders after an async read. **Fixed:** the test now uses `findByText`.
- **R1-5, test.** The `/Reads nothing/` check could never fail, and the card wait of 10 s was longer than Vitest's 5 s test timeout. **Fixed:** the test now seeds a login whose provider is gone and checks that card, and the wait is 3 s.
- **R1-6, pre-existing, accessibility.** Two logins with the same provider and name get the same button names (WCAG 2.4.6 and 4.1.2). **Accepted as a residual.** `accounts.labelHint` already asks for distinct names.
- Security: nothing found. Screen readers lose nothing they need.

## Round 2 (e8dde06)

- **R2-1, evidence.** The CI logs dated from before e8dde06. **Closed:** every lane was rerun on the committed tree at 1e9108a.
- **R2-2, pre-existing.** A login whose provider is gone shows the raw provider key as its name ("old_bank"), and the buttons announce that key too. **Open question.** Default: leave as is (DECISIONS.md).
- **R2-3, copy.** "To count its balance now, add it ..." had an unclear "it", and "balance" does not fit providers that are not banks. **Fixed:** "The app cannot read this login yet. To count what it holds now, add an account under Accounts you type in."
- **R2-4, test.** A 4 s wait followed by a 1 s find could pass 5 s. **Fixed:** the wait is 3 s.
- **R2-5, pre-existing.** A test title in adapter-registry.test.ts named the removed yields. **Fixed:** retitled.
- **R2-6, pre-existing.** `ProviderEntry.needs` is never read. **Left as is.** It was unread before this change, so it is out of scope.
- The reviewer accepted all six round 1 dispositions.

## Round 3 (1e9108a)

- **R3-1, evidence.** Nothing had run on 1e9108a yet. **Closed:** red-first and every CI lane were rerun on 1e9108a.
- **R3-2, optional.** One "it" is left in "what it holds". The reviewer counts R2-3 as fixed. **Left as is.**
- **R3-3, optional.** Several 3 s waits can stack past 5 s in a slow failing run. This changes only the failure message. **Left as is.**
- The reviewer accepted all six round 2 dispositions.

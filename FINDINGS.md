# Findings: login cards in Settings, Accounts

## Outcome
kupraki asked for the extra text under each login in Settings, Accounts to go. It is gone for every provider.

Before this change, a card listed every account its login reads, with the internal id of each in brackets. For example: "Reads HDFC Bank savings (hdfc.sb-preview-0001), ...". A login with no reader yet showed "Reads nothing yet." instead. Now a card shows only what a person reads or acts on:

- the provider and the login's name;
- "All details saved." or "Not saved: ...";
- "Logs in:" with Change, and the pause line after a security prompt;
- for Groww, what to add by hand;
- for a login the app cannot read yet, how to count it;
- Edit and Delete.

The worker also removed what the Reads line used and nothing else does:

- the holdings query in lib/db/provider-logins.ts;
- the `yields` data in lib/providers/registry.ts;
- 9 locale keys.

docs/release-notes/next.md gets a Settings entry.

The work is in four local commits, none of them pushed:

- 28718b6 adds a dev-only preview seed;
- b8719ba is the fix;
- e8dde06 and 1e9108a are the review fixes.

## Confidence
High.

- The new test (`__tests__/settings/login-card-text.test.tsx`) renders the real Accounts screen with made-up logins. It fails on the old code and passes on the new.
- All CI lanes pass on the committed tree.
- The screenshots at phone and desktop width, in light and dark, show the cards without the Reads line.

## Falsifier status
The change would be wrong if:

1. a card still showed a Reads line or an internal id;
2. a line a person needs had gone;
3. something else had depended on what was removed.

What the worker checked:

- Point 1: the new test checks the text of every card for "Reads", "Will read" and the preview's ids. It found none.
- Point 2: the test checks for the name, the saved line, "Logs in", the pause line, Edit and Delete. All are there.
  - Two other tests wait for "All details saved.", so that line stays.
  - "I checked. Try this login again" was never on this card. It belongs to the refresh panel and dialog, which this change does not touch.
- Point 3: the full test suite, typecheck and build all pass, and grep finds no reference left.

None of the three held. The falsifier was not met.

## Open questions
- A login for a provider that is no longer in the app shows the raw provider key as its name ("old_bank"). Screen readers also announce that key on its buttons. This was already so before the change. Default taken: leave it as it is.
- The line for a login the app cannot read yet was part of the old Reads slot. It stays, in a shorter form, because it is the only line that says how to count that login's balance. Default taken: keep it.

## Decisions to evaluate
- The Reads line, its 9 strings, the holdings query and the registry `yields` are removed. If overruled, they come back from 4302a53.
- The Groww line now starts "This login does not read ..." instead of "It does not read ...". The old "It" pointed back to the removed sentence.
- The "cannot read yet" line now shows for every such login. Before, it showed only when the login read nothing.
- A login whose provider is gone no longer says "Reads nothing yet." It keeps "This provider is not in the app any more. You can delete the login."
- A dev-only seed of made-up logins was added for /dev/preview and for the test. It is excluded from the build, and check-export confirms that.

## Review and checks
- The adversarial review ran 3 rounds and passed at round 2 (code-review.md). Its only blocking finding, the unused `yields`, is fixed.
- The worker ran all CI lanes on the committed tree, and each lane's log is captured. vault-ui.test.tsx failed once on timing, in a file this change does not touch. It passed alone three times and passed on the rerun (DECISIONS.md, Gate facts).
- The screenshots and the test use made-up data only. Nobody read .env.local. The live Supabase project and the main checkout were not touched.

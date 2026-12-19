# Next release

Rename this file to the version you tag, for example `0.2.0.md`, before you push the tag.

## Type in balances the app cannot read yet

- Settings, Accounts has a new part called "Accounts you type in". Add an account there for any provider the app cannot read yet, such as a PPF account or a US stocks account.
- Refresh balances now asks for each typed account whose last value is a week old or more. Type today's balance and tap Next, or tap Skip to keep the last value.
- Add or edit my values shows these categories as "Set by your accounts". Change them in Settings, Accounts.

## Endowment plans

- Add a login has a new kind, Endowment plans, with Tata AIA Life and Aditya Birla Sun Life. The app cannot read them yet. Until it can, add them under Accounts you type in.
- Property now holds real estate only.

## Totals no longer drop after a partial save

- Each category and account now keeps its last value until you save a new one. Before, a refresh that read only one bank could make the home total fall.
- The database now refuses a balance below 0, except for a bank account a refresh reads as overdrawn.

## Before you install

Run the database change first, in the Supabase SQL editor:

1. Run `supabase/migrations/20261220000000_carry_values_forward.sql`.
2. Run `supabase/verify_20261220_carry_values_forward.sql`. Every row should say ok = true.

To undo it, follow `supabase/ROLLBACK_20261220_carry_values_forward.md`.

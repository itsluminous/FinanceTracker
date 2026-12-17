# Rollback: 20261213010000_migrate_history

Migration: `supabase/migrations/20261213010000_migrate_history.sql`.

This note sits outside `supabase/migrations/` on purpose. No tool runs it as a migration. kupraki runs each step by hand in the Supabase SQL editor, and only after deciding to.

Once `supabase/migrations/20261221000000_drop_old_tables.sql` has run, the old tables are gone. Sections (a) and (c) then no longer apply. To bring the old tables back, see `supabase/ROLLBACK_20261221_drop_old_tables.md` first.

## What the migration leaves to roll back with

- The old tables are all still there, with every row. The migration only took away the API's right to write to them.
- Four backups, taken before any change:

| Backup | Copy of |
|---|---|
| `public.backup_20261213_user_profiles` | `public.user_profiles` |
| `public.backup_20261213_profiles` | `public.profiles` |
| `public.backup_20261213_user_profile_links` | `public.user_profile_links` |
| `public.backup_20261213_financial_entries` | `public.financial_entries` |

Only the database owner can read the backups. They have RLS on, no policy and no API grants.

The migration checks every copied value before it commits. If any check fails, nothing at all changes. So a rollback is only needed to go back to the old app, or to run the migration again.

## (a) Let the old app write again

The old app reads as before. Run this only if it must save new entries again. The grants match what Supabase gives a new table.

```sql
begin;
grant insert, update, delete, truncate, references, trigger
  on table public.user_profiles, public.profiles, public.user_profile_links, public.financial_entries
  to anon, authenticated, service_role;
commit;
```

Anything the old app saves after this is not in the new tables. Run (b) and then the migration again to copy it.

## (b) Remove the copied history

This deletes the family the migration made, its members and every value saved under them. It runs in one transaction.

Warning: it also deletes anything saved in that family after the migration. That includes new values, invitations and provider logins of its members. Check first with the query under "Check the result".

```sql
begin;
delete from public.families f
where f.id in (select m.family_id from public.family_members m where m.legacy_profile_id is not null);
commit;
```

Members and values go with the family (on delete cascade). The old tables and the backups are not touched.

## (c) Put an old table back from its backup

Not normally needed. The migration made no change to any old row, and its row checks prove it. Use this only if an old table was changed by hand later. Example for `financial_entries`. The generated total columns fill themselves, so they are left out.

```sql
begin;
delete from public.financial_entries;
insert into public.financial_entries (
  id, profile_id, entry_date, direct_equity, esops, equity_pms, ulip, real_estate,
  real_estate_funds, private_equity, equity_mutual_funds, structured_products_equity, us_stocks,
  bank_balance, debt_mutual_funds, endowment_plans, fixed_deposits, nps, epf, ppf,
  structured_products_debt, gold_etfs_funds, bonds, created_at, updated_at, created_by)
select
  id, profile_id, entry_date, direct_equity, esops, equity_pms, ulip, real_estate,
  real_estate_funds, private_equity, equity_mutual_funds, structured_products_equity, us_stocks,
  bank_balance, debt_mutual_funds, endowment_plans, fixed_deposits, nps, epf, ppf,
  structured_products_debt, gold_etfs_funds, bonds, created_at, updated_at, created_by
from public.backup_20261213_financial_entries;
commit;
```

## Check the result

After (b), this should return 0 and 0.

```sql
select
  (select count(*) from public.family_members where legacy_profile_id is not null) as placeholders,
  (select count(*) from public.category_values where source = 'migrated') as migrated_values;
```

## Run the migration again

The migration stops if the backups exist or the new tables hold any data. Data can get there if someone uses the new app before the migration runs. Look first at what is there:

```sql
select f.id, f.name, f.created_at,
  (select count(*) from public.family_members m where m.family_id = f.id) as members,
  (select count(*) from public.category_values v
     join public.family_members m on m.id = v.member_id where m.family_id = f.id) as values_saved,
  (select count(*) from public.holdings h
     join public.family_members m on m.id = h.member_id where m.family_id = f.id) as holdings,
  (select count(*) from public.provider_logins l
     join public.family_members m on m.id = l.member_id where m.family_id = f.id) as logins
from public.families f order by f.created_at;
```

If kupraki agrees that nothing in them is needed, remove every family. Everything under them goes too: members, values, holdings, provider logins with their encrypted secrets, and refresh steps tied to those logins or holdings.

```sql
begin;
delete from public.families;
commit;
```

Then, after (b):

1. Rename the four backups, for example to `backup_20261213_old_*`, or drop them once you are sure you do not need them.
2. Run (a) only if the old app must keep writing. The migration takes the write rights away again.
3. Run the migration file again.

## Remove the backups

Only after kupraki has confirmed in the new app that the history matches. The drop migration (`20261221000000_drop_old_tables.sql`) keeps these backups, and its verify script compares against them. Remove them only after that, as `supabase/ROLLBACK_20261221_drop_old_tables.md` says.

```sql
begin;
drop table public.backup_20261213_user_profiles, public.backup_20261213_profiles,
  public.backup_20261213_user_profile_links, public.backup_20261213_financial_entries;
commit;
```

# Rollback: 20261221000000_drop_old_tables

Migration: `supabase/migrations/20261221000000_drop_old_tables.sql`.

This note sits outside `supabase/migrations/` on purpose. No tool runs it as a migration. kupraki runs each step by hand, and only after deciding to.

kupraki ran this migration on the app's project on 2026-12-15, after a backup and the pre-check. Every check of the verify file passed.

The migration deletes the four old tables and their rows. A rollback can only bring back what a backup holds. So the backup comes first, before the drop.

## What the migration keeps

The four backups the history migration took stay in the database:

| Backup | Copy of |
|---|---|
| `public.backup_20261213_user_profiles` | `public.user_profiles` |
| `public.backup_20261213_profiles` | `public.profiles` |
| `public.backup_20261213_user_profile_links` | `public.user_profile_links` |
| `public.backup_20261213_financial_entries` | `public.financial_entries` |

Only the database owner can read them. The migration stops if an old table differs from its backup, apart from two expected changes. One is a `user_profiles` row the old sign-up trigger added for a new account. The other is a row that went away because its account was deleted. So for history, each backup holds the same rows as the table it copies. A backup inside the same database is lost along with the database, so take one outside it as well.

## Before the drop: take a backup

Do one of these. The first is the simplest if the project has it.

### Option 1. A Supabase backup

1. Open the project in the Supabase dashboard.
2. Go to Database, then Backups.
3. If Point in Time recovery is on, note the current time. You can restore to any moment before the drop.
4. If you see daily backups, check that one from today is listed. If the newest is older than today's changes in the new app, use option 2 or 3 as well, because a restore to that backup also loses what was saved after it.
5. If the page offers no backups (the free plan has none), use option 2 or 3.

### Option 2. A CSV export of each old table

1. Go to Table Editor and pick the `public` schema.
2. Open `financial_entries`. Choose Export, then Export table as CSV. Save the file.
3. Do the same for `profiles`, `user_profile_links` and `user_profiles`.
4. Open each file and check that its row count matches the pre-check (query 1 of `supabase/verify_20261221_drop_old_tables.sql`).

Keep the files somewhere private. They hold the family's amounts.

### Option 3. A pg_dump of the old tables and the backups

Needs `pg_dump` and `psql` on your computer, at the project's Postgres version or later (Settings, then Infrastructure, shows it). In the dashboard, click Connect and copy the connection string for a direct or session connection. Leave the password out of the command. pg_dump asks for it.

```sh
DB="postgresql://postgres.<project-ref>@<host>:5432/postgres"
pg_dump "$DB" --data-only --column-inserts \
  -t public.user_profiles -t public.profiles -t public.user_profile_links -t public.financial_entries \
  -f old_tables_data.sql
pg_dump "$DB" --column-inserts --no-owner --no-privileges \
  -t 'public.backup_20261213_*' \
  -f old_backups.sql
grep -c "INSERT INTO public.financial_entries" old_tables_data.sql
grep -c "ENABLE ROW LEVEL SECURITY" old_backups.sql
```

The first `grep` prints the number of `financial_entries` rows. It should match the pre-check. The second should print 4. Keep both files somewhere private. They hold the family's amounts.

## Then run the drop

1. Run query 1 of `supabase/verify_20261221_drop_old_tables.sql` alone. It lists what the drop removes, with row counts. It should show no row of kind `blocker`.
2. Run the migration file.
3. Run the whole verify file. Every row of the result should say ok = true.

If the migration stops, it says why with a count, and nothing changes. In the SQL editor, run `rollback;` once after an error, so the stopped transaction does not keep its locks. The common reasons:

- A new table is "not in this database". The SQL editor is most likely open on another project than the one the app uses. Check the project name at the top of the dashboard against the Supabase address in the app's settings. This read-only query shows what the open database holds, as yes or no and table names only:

```sql
select current_database() as database,
  to_regclass('public.family_members') is not null as has_family_members,
  to_regclass('public.category_values') is not null as has_category_values,
  to_regclass('public.financial_entries') is not null as has_old_tables,
  to_regclass('public.backup_20261213_financial_entries') is not null as has_backups,
  (select string_agg(n.nspname || '.' || c.relname, ', ')
   from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where c.relname in ('family_members', 'category_values')) as new_tables_found_in;
```

- An old table changed since the history migration. Someone edited it by hand. Compare it with its backup before going on.
- An old value is not in the new tables, or a total on an old date differs. Someone changed a past day in the new app. The old tables then still hold the old amounts. Decide whether the change was meant. The drop stays blocked until the new tables hold the old values again.
- Something else uses the old tables or functions, or an old table has a trigger or policy the drop does not list by name. Query 1 names it as a `blocker`. Remove it or move it off the old tables first.

## Put the old tables back

Only needed to get the old rows back. The new app never uses these tables, and the old app's code is gone, so this brings back the data, not the old app.

Every path below starts with the same SQL, step A. It makes the four tables empty, with the old columns, and locks them down before any row goes in: row level security on with no policy, and no rights for the API roles. So only the database owner can read them, like the backups. It leaves out what only the old app needed: the old sign-up trigger, policies and functions, the links to `auth.users`, the checks on `role` and `permission`, the secondary indexes and the cascades on delete. A row of a deleted account then still fits.

### Step A. Make the empty tables

Run this alone when a path below says so. It runs in one transaction.

```sql
begin;
create table public.user_profiles (
  id uuid primary key, email text not null, name text, role text not null default 'pending',
  approved_at timestamptz, approved_by uuid,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table public.profiles (
  id uuid primary key default gen_random_uuid(), name text not null,
  created_at timestamptz default now(), updated_at timestamptz default now());
create table public.user_profile_links (
  id uuid primary key default gen_random_uuid(), user_id uuid not null,
  profile_id uuid not null references public.profiles(id), permission text not null,
  created_at timestamptz default now(), unique (user_id, profile_id));
create table public.financial_entries (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id), entry_date date not null,
  direct_equity numeric(15,2) default 0, esops numeric(15,2) default 0, equity_pms numeric(15,2) default 0,
  ulip numeric(15,2) default 0, real_estate numeric(15,2) default 0, real_estate_funds numeric(15,2) default 0,
  private_equity numeric(15,2) default 0, equity_mutual_funds numeric(15,2) default 0,
  structured_products_equity numeric(15,2) default 0, us_stocks numeric(15,2) default 0,
  bank_balance numeric(15,2) default 0, debt_mutual_funds numeric(15,2) default 0,
  endowment_plans numeric(15,2) default 0, fixed_deposits numeric(15,2) default 0,
  nps numeric(15,2) default 0, epf numeric(15,2) default 0, ppf numeric(15,2) default 0,
  structured_products_debt numeric(15,2) default 0, gold_etfs_funds numeric(15,2) default 0,
  bonds numeric(15,2) default 0,
  total_assets numeric(15,2) generated always as (
    direct_equity + esops + equity_pms + ulip + real_estate + real_estate_funds + private_equity
    + equity_mutual_funds + structured_products_equity + us_stocks + bank_balance + debt_mutual_funds
    + endowment_plans + fixed_deposits + nps + epf + ppf + structured_products_debt + gold_etfs_funds
    + bonds) stored,
  created_at timestamptz default now(), updated_at timestamptz default now(), created_by uuid not null,
  unique (profile_id, entry_date));
alter table public.user_profiles enable row level security;
alter table public.profiles enable row level security;
alter table public.user_profile_links enable row level security;
alter table public.financial_entries enable row level security;
revoke all on table public.user_profiles, public.profiles, public.user_profile_links, public.financial_entries
  from public, anon, authenticated, service_role;
commit;
```

The old table also had `total_high_medium_risk` and `total_low_risk`, the sums of the first ten and the last ten amount columns. They are left out. Add them the same way as `total_assets` if needed.

These tables are not the ones the drop migration expects, so do not run the migration on them. To remove them again, run:

```sql
begin;
drop table public.financial_entries;
drop table public.user_profile_links;
drop table public.profiles;
drop table public.user_profiles;
commit;
```

### From the backups in the database

The simplest path. Run step A, then this. It copies every row of each backup, parents first.

```sql
begin;
insert into public.user_profiles (id, email, name, role, approved_at, approved_by, created_at, updated_at)
select id, email, name, role, approved_at, approved_by, created_at, updated_at
from public.backup_20261213_user_profiles;
insert into public.profiles (id, name, created_at, updated_at)
select id, name, created_at, updated_at from public.backup_20261213_profiles;
insert into public.user_profile_links (id, user_id, profile_id, permission, created_at)
select id, user_id, profile_id, permission, created_at from public.backup_20261213_user_profile_links;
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

Then run query 1 of `supabase/verify_20261221_drop_old_tables.sql`. Each table's row count should equal its backup's. Accounts made after the history migration have no `user_profiles` row, because the backups were taken before them.

### From the pg_dump files

Run step A, then load the rows. Set `DB` to the connection string again if this is a new shell. psql runs the whole file in one transaction:

```sh
DB="postgresql://postgres.<project-ref>@<host>:5432/postgres"
psql "$DB" -v ON_ERROR_STOP=1 --single-transaction -f old_tables_data.sql
```

Then run query 1. Each table's row count should match the pre-check you ran before the drop. The file names its columns, so the column order of the old table does not matter.

If the backup tables are gone too and you want them back, load `old_backups.sql` and lock the backups down in the same transaction. Supabase gives a new table to the API roles by default, so the lock-down must land with the rows. Save this as `lock_backups.sql`:

```sql
alter table public.backup_20261213_user_profiles enable row level security;
alter table public.backup_20261213_profiles enable row level security;
alter table public.backup_20261213_user_profile_links enable row level security;
alter table public.backup_20261213_financial_entries enable row level security;
revoke all on table public.backup_20261213_user_profiles, public.backup_20261213_profiles,
  public.backup_20261213_user_profile_links, public.backup_20261213_financial_entries
  from public, anon, authenticated, service_role;
```

Then run both files as one transaction:

```sh
psql "$DB" -v ON_ERROR_STOP=1 --single-transaction -f old_backups.sql -f lock_backups.sql
```

Query 2 of the verify file checks that only the database owner can read the backups.

### From the CSV files

Run step A. Then in Table Editor open each table and choose Insert, then Import data from CSV. Import `profiles` first, then `user_profiles`, `user_profile_links` and `financial_entries`. For `financial_entries`, delete the three total columns (`total_high_medium_risk`, `total_low_risk` and `total_assets`) from the file first. They fill themselves, and an import that sets them fails. Then run query 1. The row counts should match the pre-check.

### From a Supabase backup

In Database, then Backups, pick the backup or the moment before the drop and restore. This puts the whole database back to that point, the old tables included. Anything saved in the new app after that point is lost, so export it first.

## Remove the backups

Only after kupraki has decided the old data is no longer needed, and has a copy outside the database:

```sql
begin;
drop table public.backup_20261213_user_profiles, public.backup_20261213_profiles,
  public.backup_20261213_user_profile_links, public.backup_20261213_financial_entries;
commit;
```

After this, query 2 of the verify file can no longer run, because it compares against the backups.

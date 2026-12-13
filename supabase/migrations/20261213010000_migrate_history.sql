-- History migration (data). Copies every old value into the families schema.
-- Follows 20261213000000_families_schema.sql, which must already be applied.
--
-- What this does, in one transaction. It first stops unless the server is
-- Postgres 15 or later, the families schema is applied and still empty, the
-- old tables are all there with all 20 amount columns, and this migration has
-- not run. Then it locks the old tables against writes (reads keep working)
-- and the new tables against all access, and runs the numbered sections:
--   0. Stops, with counts only, if there is no old admin, a profile name is
--      blank or longer than 200 characters, or an amount is not a whole
--      number of paise.
--   1. Backs up every old table (backup_20261213_user_profiles, _profiles,
--      _user_profile_links, _financial_entries). Only the database owner can
--      read the backups.
--   2. Creates one family. The old first admin (the earliest admin in
--      user_profiles) becomes its first admin, active, as a creator is.
--   3. Adds one placeholder member per old profile, with the profile's name.
--      legacy_profile_id keeps the old profile id. Nobody claims a placeholder
--      here: kupraki invites each person later, and they accept.
--   4. Copies every non-zero amount of financial_entries into category_values,
--      one row per profile, date and column, source 'migrated', rupees times
--      100 as paise. The multiplication is exact numeric arithmetic, never
--      floating point.
--   5. Makes the old tables read-only for the API roles (public, anon,
--      authenticated, service_role). Nothing is dropped. Reads keep working.
--      The old sign-up trigger still adds user_profiles rows, because it runs
--      as the table owner.
--   6. Row checks. The transaction aborts, and nothing at all is changed, if
--      an old table differs from its backup, a row count is off, any single
--      value differs, or any profile's total on any date differs from the
--      new sum in paise.
--
-- Not copied: user_profiles roles and user_profile_links (access is by
-- invitation now, and a link is only a hint for who should claim which
-- placeholder), financial_entries.created_by, and an entry whose amounts are
-- all zero (it has no non-zero value to copy).
--
-- Apply with the Supabase SQL editor (as the default postgres role) or with
-- `psql -v ON_ERROR_STOP=1 -f <this file>`, at a quiet time. The locks hold
-- until the commit (seconds). If a table stays busy for 10 seconds the lock
-- times out and nothing changes. The file carries its own BEGIN and COMMIT,
-- so do not wrap it in another transaction.
-- Check: supabase/verify_20261213_migrate_history.sql.
-- Undo: supabase/ROLLBACK_20261213_migrate_history.md.

begin;

do $$
begin
  if current_setting('server_version_num')::integer < 150000 then
    raise exception 'The history migration needs Postgres 15 or later. Nothing was changed.';
  end if;
  if to_regclass('public.families') is null or to_regclass('public.family_members') is null
     or to_regclass('public.category_values') is null
     or to_regprocedure('public.family_daily_totals(uuid,uuid[],date,date)') is null then
    raise exception 'Apply 20261213000000_families_schema first. Nothing was changed.';
  end if;
  if to_regclass('public.user_profiles') is null or to_regclass('public.profiles') is null
     or to_regclass('public.user_profile_links') is null or to_regclass('public.financial_entries') is null then
    raise exception 'The old tables are not all there. Nothing was changed.';
  end if;
  if (select count(*) from information_schema.columns
      where table_schema = 'public' and table_name = 'financial_entries'
        and column_name in (
          'direct_equity', 'esops', 'equity_pms', 'ulip', 'real_estate', 'real_estate_funds',
          'private_equity', 'equity_mutual_funds', 'structured_products_equity', 'us_stocks',
          'bank_balance', 'debt_mutual_funds', 'endowment_plans', 'fixed_deposits', 'nps', 'epf',
          'ppf', 'structured_products_debt', 'gold_etfs_funds', 'bonds')) <> 20 then
    raise exception 'financial_entries is missing amount columns. Apply sql/migrations/2026-10-02-add-bonds-us-stocks.sql first. Nothing was changed.';
  end if;
  if to_regclass('public.backup_20261213_financial_entries') is not null
     or exists (select 1 from public.family_members m where m.legacy_profile_id is not null) then
    raise exception 'The history migration has already run. Nothing was changed.';
  end if;
  if exists (select 1 from public.families) or exists (select 1 from public.family_members)
     or exists (select 1 from public.category_values) or exists (select 1 from public.holding_values) then
    raise exception 'The new tables already hold data. The history migration needs them empty. Nothing was changed.';
  end if;
end
$$;

set local lock_timeout = '10s';
lock table public.user_profiles, public.profiles, public.user_profile_links, public.financial_entries in exclusive mode;
lock table public.families, public.family_members, public.category_values, public.holding_values in access exclusive mode;

-- 0. Pre-flight data checks. Messages carry counts only, never values.
do $$
declare
  v_bad bigint;
begin
  if not exists (select 1 from public.user_profiles up where up.role = 'admin') then
    raise exception 'The old app has no admin to make the family admin. Nothing was changed.';
  end if;
  select count(*) into v_bad from public.profiles p
  where p.name is null or char_length(btrim(p.name)) not between 1 and 200;
  if v_bad > 0 then
    raise exception '% profiles have a blank name or one longer than 200 characters. Fix them first. Nothing was changed.', v_bad;
  end if;
  select count(*) into v_bad
  from public.financial_entries fe
  cross join lateral (values
    (fe.direct_equity), (fe.esops), (fe.equity_pms), (fe.ulip), (fe.real_estate),
    (fe.real_estate_funds), (fe.private_equity), (fe.equity_mutual_funds),
    (fe.structured_products_equity), (fe.us_stocks), (fe.bank_balance), (fe.debt_mutual_funds),
    (fe.endowment_plans), (fe.fixed_deposits), (fe.nps), (fe.epf), (fe.ppf),
    (fe.structured_products_debt), (fe.gold_etfs_funds), (fe.bonds)) as c(amount)
  where c.amount is not null and c.amount * 100 <> trunc(c.amount * 100);
  if v_bad > 0 then
    raise exception '% amounts are not a whole number of paise. Nothing was changed.', v_bad;
  end if;
end
$$;

-- 1. Backups of every old table. RLS on with no policy and every API grant
-- revoked (service_role included), so only the database owner can read them.
create table public.backup_20261213_user_profiles as table public.user_profiles;
create table public.backup_20261213_profiles as table public.profiles;
create table public.backup_20261213_user_profile_links as table public.user_profile_links;
create table public.backup_20261213_financial_entries as table public.financial_entries;

alter table public.backup_20261213_user_profiles enable row level security;
alter table public.backup_20261213_profiles enable row level security;
alter table public.backup_20261213_user_profile_links enable row level security;
alter table public.backup_20261213_financial_entries enable row level security;

revoke all on table public.backup_20261213_user_profiles from public, anon, authenticated, service_role;
revoke all on table public.backup_20261213_profiles from public, anon, authenticated, service_role;
revoke all on table public.backup_20261213_user_profile_links from public, anon, authenticated, service_role;
revoke all on table public.backup_20261213_financial_entries from public, anon, authenticated, service_role;

comment on table public.backup_20261213_user_profiles is 'Backup taken by migration 20261213010000_migrate_history. Remove it once it is no longer needed.';
comment on table public.backup_20261213_profiles is 'Backup taken by migration 20261213010000_migrate_history. Remove it once it is no longer needed.';
comment on table public.backup_20261213_user_profile_links is 'Backup taken by migration 20261213010000_migrate_history. Remove it once it is no longer needed.';
comment on table public.backup_20261213_financial_entries is 'Backup taken by migration 20261213010000_migrate_history. Remove it once it is no longer needed.';

-- 2 to 4. The copy.
do $$
declare
  v_admin uuid;
  v_admin_name text;
  v_email text;
  v_family uuid := gen_random_uuid();
begin
  -- 2. The family and its first admin.
  select up.id, nullif(btrim(up.name), '') into v_admin, v_admin_name
  from public.user_profiles up
  where up.role = 'admin'
  order by up.approved_at asc nulls last, up.created_at asc nulls last, up.id
  limit 1;
  select nullif(lower(btrim(u.email)), '') into v_email from auth.users u where u.id = v_admin;

  insert into public.families (id, name, created_by) values (v_family, 'Family', v_admin);
  insert into public.family_members (family_id, invited_email, user_id, display_name, level, status)
  values (v_family, v_email, v_admin,
          left(coalesce(v_admin_name, split_part(v_email, '@', 1), 'Admin'), 200), 'admin', 'active');

  -- 3. One placeholder per old profile.
  insert into public.family_members (family_id, display_name, level, status, legacy_profile_id, created_at)
  select v_family, btrim(p.name), 'member', 'placeholder', p.id, coalesce(p.created_at, now())
  from public.profiles p;

  -- 4. Every non-zero amount, as exact paise.
  insert into public.category_values (member_id, value_date, category, value_paise, source, created_at, updated_at)
  select m.id, fe.entry_date, c.category, (c.amount * 100)::bigint, 'migrated',
         coalesce(fe.created_at, now()), coalesce(fe.updated_at, fe.created_at, now())
  from public.financial_entries fe
  join public.family_members m on m.legacy_profile_id = fe.profile_id
  cross join lateral (values
    ('direct_equity', fe.direct_equity),
    ('esops', fe.esops),
    ('equity_pms', fe.equity_pms),
    ('ulip', fe.ulip),
    ('real_estate', fe.real_estate),
    ('real_estate_funds', fe.real_estate_funds),
    ('private_equity', fe.private_equity),
    ('equity_mutual_funds', fe.equity_mutual_funds),
    ('structured_products_equity', fe.structured_products_equity),
    ('us_stocks', fe.us_stocks),
    ('bank_balance', fe.bank_balance),
    ('debt_mutual_funds', fe.debt_mutual_funds),
    ('endowment_plans', fe.endowment_plans),
    ('fixed_deposits', fe.fixed_deposits),
    ('nps', fe.nps),
    ('epf', fe.epf),
    ('ppf', fe.ppf),
    ('structured_products_debt', fe.structured_products_debt),
    ('gold_etfs_funds', fe.gold_etfs_funds),
    ('bonds', fe.bonds)) as c(category, amount)
  where c.amount is not null and c.amount <> 0;
end
$$;

-- 5. The old tables become read-only for the API. The old app can still read
-- them. Undo: supabase/ROLLBACK_20261213_migrate_history.md.
revoke insert, update, delete, truncate, references, trigger
  on table public.user_profiles, public.profiles, public.user_profile_links, public.financial_entries
  from public, anon, authenticated, service_role;

-- 6. Row checks. Any failure aborts the whole transaction.
do $$
declare
  v_family uuid;
  v_profiles bigint;
  v_bad bigint;
begin
  -- The old tables are exactly as backed up.
  if (select count(*) from public.user_profiles) <> (select count(*) from public.backup_20261213_user_profiles)
     or (select count(*) from public.profiles) <> (select count(*) from public.backup_20261213_profiles)
     or (select count(*) from public.user_profile_links) <> (select count(*) from public.backup_20261213_user_profile_links)
     or (select count(*) from public.financial_entries) <> (select count(*) from public.backup_20261213_financial_entries) then
    raise exception 'History migration stopped: old row counts differ from the backups. Nothing was changed.';
  end if;
  select count(*) into v_bad from (
    (table public.financial_entries except all table public.backup_20261213_financial_entries)
    union all
    (table public.backup_20261213_financial_entries except all table public.financial_entries)
  ) d;
  if v_bad > 0 then
    raise exception 'History migration stopped: % financial_entries rows differ from the backup. Nothing was changed.', v_bad;
  end if;
  -- One count per table: each EXCEPT compares rows of the same shape.
  select (select count(*) from (
            (table public.profiles except all table public.backup_20261213_profiles)
            union all
            (table public.backup_20261213_profiles except all table public.profiles)) d)
       + (select count(*) from (
            (table public.user_profiles except all table public.backup_20261213_user_profiles)
            union all
            (table public.backup_20261213_user_profiles except all table public.user_profiles)) d)
       + (select count(*) from (
            (table public.user_profile_links except all table public.backup_20261213_user_profile_links)
            union all
            (table public.backup_20261213_user_profile_links except all table public.user_profile_links)) d)
    into v_bad;
  if v_bad > 0 then
    raise exception 'History migration stopped: % profile or user rows differ from the backups. Nothing was changed.', v_bad;
  end if;

  -- One family, one active admin, one placeholder per profile.
  if (select count(*) from public.families) <> 1 then
    raise exception 'History migration stopped: expected exactly one family. Nothing was changed.';
  end if;
  select f.id into v_family from public.families f;
  select count(*) into v_profiles from public.profiles;
  if (select count(*) from public.family_members m where m.family_id = v_family) <> v_profiles + 1
     or (select count(*) from public.family_members m
         where m.family_id = v_family and m.status = 'active' and m.level = 'admin'
           and m.user_id is not null and m.legacy_profile_id is null) <> 1
     or (select count(*) from public.family_members m
         join public.profiles p on p.id = m.legacy_profile_id
         where m.family_id = v_family and m.status = 'placeholder'
           and m.display_name = btrim(p.name)) <> v_profiles then
    raise exception 'History migration stopped: member counts are off. Nothing was changed.';
  end if;

  -- Every non-zero old value is one new row, and only those.
  if (select count(*) from public.category_values) <> (
       select count(*)
       from public.financial_entries fe
       cross join lateral (values
         (fe.direct_equity), (fe.esops), (fe.equity_pms), (fe.ulip), (fe.real_estate),
         (fe.real_estate_funds), (fe.private_equity), (fe.equity_mutual_funds),
         (fe.structured_products_equity), (fe.us_stocks), (fe.bank_balance), (fe.debt_mutual_funds),
         (fe.endowment_plans), (fe.fixed_deposits), (fe.nps), (fe.epf), (fe.ppf),
         (fe.structured_products_debt), (fe.gold_etfs_funds), (fe.bonds)) as c(amount)
       where c.amount is not null and c.amount <> 0)
     or exists (select 1 from public.category_values cv where cv.source <> 'migrated') then
    raise exception 'History migration stopped: the number of copied values is off. Nothing was changed.';
  end if;

  -- Each value matches exactly, compared in numeric (old rupees times 100
  -- against new paise), both ways.
  select count(*) into v_bad from (
    (select fe.profile_id, fe.entry_date, c.category, c.amount * 100 as paise
     from public.financial_entries fe
     cross join lateral (values
       ('direct_equity', fe.direct_equity), ('esops', fe.esops), ('equity_pms', fe.equity_pms),
       ('ulip', fe.ulip), ('real_estate', fe.real_estate), ('real_estate_funds', fe.real_estate_funds),
       ('private_equity', fe.private_equity), ('equity_mutual_funds', fe.equity_mutual_funds),
       ('structured_products_equity', fe.structured_products_equity), ('us_stocks', fe.us_stocks),
       ('bank_balance', fe.bank_balance), ('debt_mutual_funds', fe.debt_mutual_funds),
       ('endowment_plans', fe.endowment_plans), ('fixed_deposits', fe.fixed_deposits),
       ('nps', fe.nps), ('epf', fe.epf), ('ppf', fe.ppf),
       ('structured_products_debt', fe.structured_products_debt),
       ('gold_etfs_funds', fe.gold_etfs_funds), ('bonds', fe.bonds)) as c(category, amount)
     where c.amount is not null and c.amount <> 0
     except all
     select m.legacy_profile_id, cv.value_date, cv.category, cv.value_paise::numeric
     from public.category_values cv join public.family_members m on m.id = cv.member_id)
    union all
    (select m.legacy_profile_id, cv.value_date, cv.category, cv.value_paise::numeric
     from public.category_values cv join public.family_members m on m.id = cv.member_id
     except all
     select fe.profile_id, fe.entry_date, c.category, c.amount * 100
     from public.financial_entries fe
     cross join lateral (values
       ('direct_equity', fe.direct_equity), ('esops', fe.esops), ('equity_pms', fe.equity_pms),
       ('ulip', fe.ulip), ('real_estate', fe.real_estate), ('real_estate_funds', fe.real_estate_funds),
       ('private_equity', fe.private_equity), ('equity_mutual_funds', fe.equity_mutual_funds),
       ('structured_products_equity', fe.structured_products_equity), ('us_stocks', fe.us_stocks),
       ('bank_balance', fe.bank_balance), ('debt_mutual_funds', fe.debt_mutual_funds),
       ('endowment_plans', fe.endowment_plans), ('fixed_deposits', fe.fixed_deposits),
       ('nps', fe.nps), ('epf', fe.epf), ('ppf', fe.ppf),
       ('structured_products_debt', fe.structured_products_debt),
       ('gold_etfs_funds', fe.gold_etfs_funds), ('bonds', fe.bonds)) as c(category, amount)
     where c.amount is not null and c.amount <> 0)
  ) d;
  if v_bad > 0 then
    raise exception 'History migration stopped: % values differ from the old ones. Nothing was changed.', v_bad;
  end if;

  -- Per profile and date, the old total_assets in paise equals the new sum.
  -- A date on one side only counts as a difference unless its total is zero.
  select count(*) into v_bad from (
    select coalesce(o.profile_id, n.profile_id) as profile_id
    from (
      select fe.profile_id, fe.entry_date,
             coalesce(fe.total_assets,
               coalesce(fe.direct_equity, 0) + coalesce(fe.esops, 0) + coalesce(fe.equity_pms, 0)
               + coalesce(fe.ulip, 0) + coalesce(fe.real_estate, 0) + coalesce(fe.real_estate_funds, 0)
               + coalesce(fe.private_equity, 0) + coalesce(fe.equity_mutual_funds, 0)
               + coalesce(fe.structured_products_equity, 0) + coalesce(fe.us_stocks, 0)
               + coalesce(fe.bank_balance, 0) + coalesce(fe.debt_mutual_funds, 0)
               + coalesce(fe.endowment_plans, 0) + coalesce(fe.fixed_deposits, 0) + coalesce(fe.nps, 0)
               + coalesce(fe.epf, 0) + coalesce(fe.ppf, 0) + coalesce(fe.structured_products_debt, 0)
               + coalesce(fe.gold_etfs_funds, 0) + coalesce(fe.bonds, 0)) * 100 as paise
      from public.financial_entries fe
    ) o
    full outer join (
      select m.legacy_profile_id as profile_id, cv.value_date as entry_date, sum(cv.value_paise) as paise
      from public.category_values cv join public.family_members m on m.id = cv.member_id
      group by m.legacy_profile_id, cv.value_date
    ) n on n.profile_id = o.profile_id and n.entry_date = o.entry_date
    where coalesce(o.paise, 0) <> coalesce(n.paise, 0)
  ) d;
  if v_bad > 0 then
    raise exception 'History migration stopped: % profile totals by date differ. Nothing was changed.', v_bad;
  end if;

  -- The old tables are read-only for the API now.
  if has_table_privilege('authenticated', 'public.financial_entries', 'INSERT')
     or has_table_privilege('authenticated', 'public.financial_entries', 'UPDATE')
     or has_table_privilege('authenticated', 'public.financial_entries', 'DELETE')
     or has_table_privilege('authenticated', 'public.profiles', 'INSERT')
     or has_table_privilege('authenticated', 'public.user_profile_links', 'INSERT')
     or has_table_privilege('authenticated', 'public.user_profiles', 'UPDATE')
     or has_table_privilege('service_role', 'public.financial_entries', 'INSERT') then
    raise exception 'History migration stopped: the old tables are still writable. Nothing was changed.';
  end if;
end
$$;

commit;

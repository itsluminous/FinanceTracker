-- Drop the old tables. Runs after the history migration
-- (20261213010000_migrate_history.sql) and after kupraki confirmed that the
-- new app shows the same history. This file deletes data, so take a backup
-- first: supabase/ROLLBACK_20261221_drop_old_tables.md says how.
--
-- Run the pre-check first. It is query 1 of
-- supabase/verify_20261221_drop_old_tables.sql and lists what this removes,
-- with row counts only.
--
-- What this does, in one transaction:
--   1. Stops unless the families schema is there. Stops if the two data
--      tables (profiles, financial_entries) are not both there or both gone.
--      When the old tables and functions are all gone already, it says so
--      and changes nothing, so running it twice is safe.
--   2. Drops the old sign-up trigger on auth.users (on_auth_user_created).
--      It writes to user_profiles, so sign-up would fail once that table is
--      gone. It goes first so the lock on auth.users is taken before the
--      locks on the other tables, in the same order a sign-up takes them.
--      If a later check stops the file, the trigger comes back with
--      everything else.
--   3. Locks the old tables against all access and the new member and value
--      tables against writes, for the few seconds until the commit.
--   4. Stops, with counts only, if any of these is true:
--      a. A backup from the history migration is missing.
--      b. An old table changed since the history migration made it
--         read-only. It compares each old table with its backup, columns
--         first, then rows. Two changes
--         are expected and allowed: a new user_profiles row from the old
--         sign-up trigger, and a user_profiles or user_profile_links row
--         that went away because its account was deleted.
--      c. An old profile has no member row of its own in the new tables.
--      d. An old non-zero value is not in category_values with the same
--         amount in paise.
--      e. A profile's total on an old date differs from the new sum on that
--         date. This is the check the history migration made. New dates are
--         not compared, because the new app adds them.
--      f. Something outside the list below uses the old tables or the old
--         functions: a view, a foreign key or policy on another table, a
--         trigger or policy on an old table that is not in the list, or a
--         function whose body names an old table or an old function.
--   5. Drops, by exact name and never with CASCADE:
--      * the old triggers and policies on the four tables.
--      * the tables financial_entries, user_profile_links, profiles and
--        user_profiles, in that order, so no foreign key between them is in
--        the way. Each table's own indexes and constraints go with it.
--      * the functions handle_new_user(), set_first_user_as_admin(),
--        delete_own_account(), has_edit_permission(uuid, uuid),
--        is_admin(uuid) and update_updated_at_column(). Older versions of
--        the old app made the second and third. Each is skipped when it is
--        not there.
--
-- What CASCADE would also have removed, and how this file handles each:
--   * the old sign-up trigger on auth.users, which uses handle_new_user():
--     dropped by name first.
--   * the policies and triggers on the old tables: dropped by name.
--   * the indexes, the unique constraint unique_profile_entry_date and the
--     foreign keys of the old tables: part of each table, so DROP TABLE
--     removes them without CASCADE.
--   * the foreign keys from user_profile_links and financial_entries to
--     profiles: gone with those two tables, which are dropped first.
--   * a table's place in a publication, such as Supabase Realtime: goes
--     with the table.
--   * anything else (step 4f): this file stops instead.
--
-- Also kept: the uuid-ossp extension the old setup enabled. Other code may
-- use it, and it holds no data.
--
-- Kept: the four backup_20261213_* tables. Only the database owner can read
-- them. The verify script compares against them, and they are a second copy
-- to restore from. Removing them is a separate step, in the rollback note.
--
-- Apply with the Supabase SQL editor (as the default postgres role) or with
-- `psql -v ON_ERROR_STOP=1 -f <this file>`, at a quiet time. Sign-ups and
-- sign-ins wait while it runs: usually a few seconds, and never more than 10
-- seconds per lock it waits for. If a table stays busy that long, or a
-- sign-up takes its locks at the same moment, Postgres stops one side and
-- nothing changes. Run the file again. After an error in the SQL editor,
-- run `rollback;` once, so the stopped transaction lets go of its locks.
-- The file carries its own BEGIN and COMMIT, so do not wrap it in another
-- transaction.
-- Check: supabase/verify_20261221_drop_old_tables.sql.
-- Undo: supabase/ROLLBACK_20261221_drop_old_tables.md.

begin;

set local lock_timeout = '10s';

-- 1. Guards.
do $$
declare
  v_fe boolean := to_regclass('public.financial_entries') is not null;
  v_pr boolean := to_regclass('public.profiles') is not null;
begin
  -- The new tables must be in this database. If the new app works but this
  -- stops, the SQL editor is most likely open on another project.
  if to_regclass('public.family_members') is null then
    raise exception 'public.family_members is not in this database. Check that the SQL editor is on the project the app uses, or apply 20261213000000_families_schema first. Nothing was changed.';
  end if;
  if to_regclass('public.category_values') is null then
    raise exception 'public.category_values is not in this database. Check that the SQL editor is on the project the app uses, or apply 20261213000000_families_schema first. Nothing was changed.';
  end if;
  if v_fe <> v_pr then
    raise exception 'Only one of profiles and financial_entries is there. Someone dropped one by hand. Nothing was changed.';
  end if;
  if not v_fe
     and to_regclass('public.user_profiles') is null
     and to_regclass('public.user_profile_links') is null
     and to_regprocedure('public.handle_new_user()') is null
     and to_regprocedure('public.set_first_user_as_admin()') is null
     and to_regprocedure('public.delete_own_account()') is null
     and to_regprocedure('public.has_edit_permission(uuid,uuid)') is null
     and to_regprocedure('public.is_admin(uuid)') is null
     and to_regprocedure('public.update_updated_at_column()') is null
     and not exists (select 1 from pg_catalog.pg_trigger t
                     where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created') then
    raise notice 'The old tables are already dropped. Nothing to do.';
  end if;
end
$$;

-- 2. The old sign-up trigger, first. See the header.
drop trigger if exists on_auth_user_created on auth.users;

-- 3. Locks. Only the old tables that are still there.
do $$
declare
  v_name text;
begin
  foreach v_name in array array['public.user_profiles', 'public.profiles',
                                'public.user_profile_links', 'public.financial_entries'] loop
    if to_regclass(v_name) is not null then
      execute format('lock table %s in access exclusive mode', v_name);
    end if;
  end loop;
  lock table public.family_members, public.category_values in share mode;
end
$$;

-- 4. Checks. Any failure aborts the whole transaction. Messages carry
-- counts only, never values.
do $$
declare
  v_bad bigint;
  v_name text;
  v_old regclass[] := array[]::regclass[];
begin
  -- a. The backups.
  foreach v_name in array array['user_profiles', 'profiles', 'user_profile_links', 'financial_entries'] loop
    if to_regclass('public.' || v_name) is not null then
      v_old := v_old || to_regclass('public.' || v_name);
      if to_regclass('public.backup_20261213_' || v_name) is null then
        raise exception 'The backup of % is missing, so a change since the history migration cannot be ruled out. Nothing was changed.', v_name;
      end if;
    end if;
  end loop;

  -- b. No change since the old tables became read-only. First, each old
  -- table still has its backup's columns, in the same order.
  select count(*) into v_bad
  from unnest(v_old) as o(rel)
  where (select array_agg(a.attname::text || ':' || a.atttypid::regtype::text order by a.attnum)
         from pg_catalog.pg_attribute a where a.attrelid = o.rel and a.attnum > 0 and not a.attisdropped)
        is distinct from
        (select array_agg(a.attname::text || ':' || a.atttypid::regtype::text order by a.attnum)
         from pg_catalog.pg_attribute a
         where a.attrelid = to_regclass('public.backup_20261213_' || (select c.relname from pg_catalog.pg_class c where c.oid = o.rel))
           and a.attnum > 0 and not a.attisdropped);
  if v_bad > 0 then
    raise exception '% old tables have other columns than their backups. They may have been put back by hand. Nothing was changed.', v_bad;
  end if;
  if to_regclass('public.financial_entries') is not null then
    select count(*) into v_bad from (
      (table public.financial_entries except all table public.backup_20261213_financial_entries)
      union all
      (table public.backup_20261213_financial_entries except all table public.financial_entries)
    ) d;
    if v_bad > 0 then
      raise exception '% financial_entries rows differ from the backup. Nothing was changed.', v_bad;
    end if;
    select count(*) into v_bad from (
      (table public.profiles except all table public.backup_20261213_profiles)
      union all
      (table public.backup_20261213_profiles except all table public.profiles)
    ) d;
    if v_bad > 0 then
      raise exception '% profiles rows differ from the backup. Nothing was changed.', v_bad;
    end if;
  end if;

  if to_regclass('public.user_profile_links') is not null then
    -- A row may only be gone because its account was deleted.
    select count(*) into v_bad from (
      (table public.user_profile_links except all table public.backup_20261213_user_profile_links)
      union all
      (select b.* from (table public.backup_20261213_user_profile_links
                        except all table public.user_profile_links) b
       where exists (select 1 from auth.users u where u.id = b.user_id))
    ) d;
    if v_bad > 0 then
      raise exception '% user_profile_links rows differ from the backup. Nothing was changed.', v_bad;
    end if;
  end if;

  if to_regclass('public.user_profiles') is not null then
    -- New rows are allowed only for accounts that had no row in the backup
    -- (the old sign-up trigger). A row may only be gone because its account
    -- was deleted.
    select count(*) into v_bad from (
      (select n.* from (table public.user_profiles except all table public.backup_20261213_user_profiles) n
       where exists (select 1 from public.backup_20261213_user_profiles b where b.id = n.id))
      union all
      (select b.* from (table public.backup_20261213_user_profiles except all table public.user_profiles) b
       where exists (select 1 from auth.users u where u.id = b.id))
    ) d;
    if v_bad > 0 then
      raise exception '% user_profiles rows differ from the backup. Nothing was changed.', v_bad;
    end if;
  end if;

  -- c to e. The new tables still hold every old value.
  if to_regclass('public.financial_entries') is not null then
    select count(*) into v_bad
    from public.profiles p
    where (select count(*) from public.family_members m where m.legacy_profile_id = p.id) <> 1;
    if v_bad > 0 then
      raise exception '% old profiles have no member row of their own. Nothing was changed.', v_bad;
    end if;

    select count(*) into v_bad from (
      select fe.profile_id, fe.entry_date, c.category, c.amount * 100 as paise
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
      from public.category_values cv join public.family_members m on m.id = cv.member_id
      where m.legacy_profile_id is not null
    ) d;
    if v_bad > 0 then
      raise exception '% old values are not in the new tables with the same amount. Nothing was changed.', v_bad;
    end if;

    -- Per profile and old date, the old total in paise equals the new sum.
    select count(*) into v_bad
    from public.financial_entries fe
    left join lateral (
      select sum(cv.value_paise) as paise
      from public.category_values cv join public.family_members m on m.id = cv.member_id
      where m.legacy_profile_id = fe.profile_id and cv.value_date = fe.entry_date
    ) n on true
    where coalesce(fe.total_assets,
            coalesce(fe.direct_equity, 0) + coalesce(fe.esops, 0) + coalesce(fe.equity_pms, 0)
            + coalesce(fe.ulip, 0) + coalesce(fe.real_estate, 0) + coalesce(fe.real_estate_funds, 0)
            + coalesce(fe.private_equity, 0) + coalesce(fe.equity_mutual_funds, 0)
            + coalesce(fe.structured_products_equity, 0) + coalesce(fe.us_stocks, 0)
            + coalesce(fe.bank_balance, 0) + coalesce(fe.debt_mutual_funds, 0)
            + coalesce(fe.endowment_plans, 0) + coalesce(fe.fixed_deposits, 0) + coalesce(fe.nps, 0)
            + coalesce(fe.epf, 0) + coalesce(fe.ppf, 0) + coalesce(fe.structured_products_debt, 0)
            + coalesce(fe.gold_etfs_funds, 0) + coalesce(fe.bonds, 0)) * 100
          <> coalesce(n.paise, 0);
    if v_bad > 0 then
      raise exception '% profile totals on old dates differ from the new tables. Nothing was changed.', v_bad;
    end if;
  end if;

  -- f. Nothing else uses what this drops.
  select count(*) into v_bad
  from pg_catalog.pg_depend d
  where d.refobjid = any (v_old::oid[])
    and d.classid <> 0
    and d.deptype in ('n', 'a')
    and not (
      -- The old tables' own rows: columns, constraints, indexes, triggers,
      -- policies, rules and the row type.
      (d.classid = 'pg_catalog.pg_constraint'::regclass
       and (select c.conrelid from pg_catalog.pg_constraint c where c.oid = d.objid) = any (v_old::oid[]))
      or (d.classid = 'pg_catalog.pg_class'::regclass and d.objid = any (v_old::oid[]))
      or (d.classid = 'pg_catalog.pg_class'::regclass
          and exists (select 1 from pg_catalog.pg_index i
                      where i.indexrelid = d.objid and i.indrelid = any (v_old::oid[])))
      or (d.classid = 'pg_catalog.pg_trigger'::regclass
          and (select t.tgrelid from pg_catalog.pg_trigger t where t.oid = d.objid) = any (v_old::oid[]))
      or (d.classid = 'pg_catalog.pg_policy'::regclass
          and (select p.polrelid from pg_catalog.pg_policy p where p.oid = d.objid) = any (v_old::oid[]))
      or (d.classid = 'pg_catalog.pg_type'::regclass
          and (select t.typrelid from pg_catalog.pg_type t where t.oid = d.objid) = any (v_old::oid[]))
      or (d.classid = 'pg_catalog.pg_attrdef'::regclass
          and (select a.adrelid from pg_catalog.pg_attrdef a where a.oid = d.objid) = any (v_old::oid[]))
      -- A table's place in a publication (Supabase Realtime) goes with it.
      or d.classid = 'pg_catalog.pg_publication_rel'::regclass
      or (d.classid = 'pg_catalog.pg_class'::regclass
          and (select c.relkind from pg_catalog.pg_class c where c.oid = d.objid) = 'S'
          and exists (select 1 from pg_catalog.pg_depend s
                      where s.objid = d.objid and s.deptype = 'a' and s.refobjid = any (v_old::oid[])))
    );
  if v_bad > 0 then
    raise exception '% objects outside the old tables depend on them. The pre-check query lists them. Nothing was changed.', v_bad;
  end if;

  select count(*) into v_bad
  from pg_catalog.pg_depend d
  where d.refclassid = 'pg_catalog.pg_proc'::regclass
    and d.refobjid in (
      select p.oid from pg_catalog.pg_proc p
      where p.oid in (coalesce(to_regprocedure('public.handle_new_user()'), 0),
                      coalesce(to_regprocedure('public.set_first_user_as_admin()'), 0),
                      coalesce(to_regprocedure('public.delete_own_account()'), 0),
                      coalesce(to_regprocedure('public.has_edit_permission(uuid,uuid)'), 0),
                      coalesce(to_regprocedure('public.is_admin(uuid)'), 0),
                      coalesce(to_regprocedure('public.update_updated_at_column()'), 0)))
    and not (
      (d.classid = 'pg_catalog.pg_trigger'::regclass
       and exists (select 1 from pg_catalog.pg_trigger t
                   where t.oid = d.objid
                     and (t.tgrelid = any (v_old::oid[])
                          or (t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created'))))
      or (d.classid = 'pg_catalog.pg_policy'::regclass
          and (select p.polrelid from pg_catalog.pg_policy p where p.oid = d.objid) = any (v_old::oid[]))
    );
  if v_bad > 0 then
    raise exception '% objects outside the old tables use the old functions. The pre-check query lists them. Nothing was changed.', v_bad;
  end if;

  select count(*) into v_bad
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname not in ('pg_catalog', 'information_schema')
    and p.prokind in ('f', 'p')
    and p.oid not in (coalesce(to_regprocedure('public.handle_new_user()'), 0),
                      coalesce(to_regprocedure('public.set_first_user_as_admin()'), 0),
                      coalesce(to_regprocedure('public.delete_own_account()'), 0),
                      coalesce(to_regprocedure('public.has_edit_permission(uuid,uuid)'), 0),
                      coalesce(to_regprocedure('public.is_admin(uuid)'), 0),
                      coalesce(to_regprocedure('public.update_updated_at_column()'), 0))
    and p.prosrc ~* '\m(user_profiles|user_profile_links|financial_entries|public\.profiles|is_admin|has_edit_permission|handle_new_user|set_first_user_as_admin|delete_own_account|update_updated_at_column)\M';
  if v_bad > 0 then
    raise exception '% other functions name an old table or an old function and would break. The pre-check query lists them. Nothing was changed.', v_bad;
  end if;

  -- Every trigger and policy on an old table is one this file drops by name.
  select count(*) into v_bad
  from pg_catalog.pg_trigger t
  where t.tgrelid = any (v_old::oid[]) and not t.tgisinternal
    and (t.tgrelid::regclass::text, t.tgname) not in (
      ('financial_entries', 'update_financial_entries_updated_at'),
      ('profiles', 'update_profiles_updated_at'),
      ('user_profiles', 'update_user_profiles_updated_at'),
      ('user_profiles', 'trigger_first_user_admin'));
  if v_bad > 0 then
    raise exception '% triggers on the old tables are not in the list this file drops. The pre-check query lists them. Nothing was changed.', v_bad;
  end if;
  select count(*) into v_bad
  from pg_catalog.pg_policy p
  where p.polrelid = any (v_old::oid[])
    and (p.polrelid::regclass::text, p.polname) not in (
      ('financial_entries', 'Users view linked entries'),
      ('financial_entries', 'Users insert entries'),
      ('financial_entries', 'Users update entries'),
      ('financial_entries', 'Users delete entries'),
      ('user_profile_links', 'Users view own links'),
      ('user_profile_links', 'Admins manage links'),
      ('profiles', 'Users view linked profiles'),
      ('profiles', 'Approved users create profiles'),
      ('profiles', 'Admins update profiles'),
      ('profiles', 'Admins delete profiles'),
      ('user_profiles', 'Users can view their own profile.'),
      ('user_profiles', 'Admins can view all profiles.'),
      ('user_profiles', 'Admins update profiles'),
      ('user_profiles', 'Users insert own profile'));
  if v_bad > 0 then
    raise exception '% policies on the old tables are not in the list this file drops. The pre-check query lists them. Nothing was changed.', v_bad;
  end if;
end
$$;

-- 5. The drops, by exact name. Each one is skipped when it is gone already.

drop trigger if exists update_financial_entries_updated_at on public.financial_entries;
drop trigger if exists update_profiles_updated_at on public.profiles;
drop trigger if exists update_user_profiles_updated_at on public.user_profiles;
drop trigger if exists trigger_first_user_admin on public.user_profiles;

drop policy if exists "Users view linked entries" on public.financial_entries;
drop policy if exists "Users insert entries" on public.financial_entries;
drop policy if exists "Users update entries" on public.financial_entries;
drop policy if exists "Users delete entries" on public.financial_entries;
drop policy if exists "Users view own links" on public.user_profile_links;
drop policy if exists "Admins manage links" on public.user_profile_links;
drop policy if exists "Users view linked profiles" on public.profiles;
drop policy if exists "Approved users create profiles" on public.profiles;
drop policy if exists "Admins update profiles" on public.profiles;
drop policy if exists "Admins delete profiles" on public.profiles;
drop policy if exists "Users can view their own profile." on public.user_profiles;
drop policy if exists "Admins can view all profiles." on public.user_profiles;
drop policy if exists "Admins update profiles" on public.user_profiles;
drop policy if exists "Users insert own profile" on public.user_profiles;

drop table if exists public.financial_entries;
drop table if exists public.user_profile_links;
drop table if exists public.profiles;
drop table if exists public.user_profiles;

drop function if exists public.handle_new_user();
drop function if exists public.set_first_user_as_admin();
drop function if exists public.delete_own_account();
drop function if exists public.has_edit_permission(uuid, uuid);
drop function if exists public.is_admin(uuid);
drop function if exists public.update_updated_at_column();

-- 6. Everything is gone.
do $$
begin
  if to_regclass('public.user_profiles') is not null or to_regclass('public.profiles') is not null
     or to_regclass('public.user_profile_links') is not null or to_regclass('public.financial_entries') is not null
     or to_regprocedure('public.handle_new_user()') is not null
     or to_regprocedure('public.set_first_user_as_admin()') is not null
     or to_regprocedure('public.delete_own_account()') is not null
     or to_regprocedure('public.has_edit_permission(uuid,uuid)') is not null
     or to_regprocedure('public.is_admin(uuid)') is not null
     or to_regprocedure('public.update_updated_at_column()') is not null
     or exists (select 1 from pg_catalog.pg_trigger t
                where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created') then
    raise exception 'An old object is still there after the drops. Nothing was changed.';
  end if;
end
$$;

commit;

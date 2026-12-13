-- Check for supabase/migrations/20261213000000_families_schema.sql.
--
-- Read-only. It only reads the system catalogs and changes nothing. Run it in
-- the Supabase SQL editor after the schema migration. It needs the cron
-- schema, which the migration enables. It returns one row per
-- check, failures first. Every row should say ok = true. The last row,
-- "all checks", sums it up.

with
new_tables(name, owner_only) as (
  values
    ('families', false), ('family_members', false), ('vault_keys', true),
    ('provider_logins', true), ('provider_login_secrets', true), ('holdings', false),
    ('holding_values', false), ('category_values', false), ('refresh_runs', true),
    ('refresh_steps', true)
),
helpers(name) as (
  values ('is_family_member'), ('is_family_admin'), ('is_family_invitee'),
         ('is_new_family_creator'), ('is_own_member'), ('is_member_visible')
),
rpcs(name) as (
  values ('create_family'), ('claim_placeholder'), ('save_category_values'),
         ('save_holding_values'), ('family_daily_totals')
),
fns as (
  select p.proname, p.prosecdef, p.proconfig, p.oid
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
),
checks(check_name, ok) as (
  select 'table ' || t.name || ' exists with row level security on',
         coalesce((select c.relrowsecurity from pg_catalog.pg_class c
                   where c.oid = to_regclass('public.' || t.name)), false)
  from new_tables t
  union all
  select 'anon has no access to ' || t.name,
         to_regclass('public.' || t.name) is not null
         and not has_table_privilege('anon', 'public.' || t.name, 'SELECT')
         and not has_table_privilege('anon', 'public.' || t.name, 'INSERT')
         and not has_table_privilege('anon', 'public.' || t.name, 'UPDATE')
         and not has_table_privilege('anon', 'public.' || t.name, 'DELETE')
  from new_tables t
  union all
  select 'authenticated has no TRUNCATE, REFERENCES or TRIGGER on ' || t.name,
         to_regclass('public.' || t.name) is not null
         and not has_table_privilege('authenticated', 'public.' || t.name, 'TRUNCATE')
         and not has_table_privilege('authenticated', 'public.' || t.name, 'REFERENCES')
         and not has_table_privilege('authenticated', 'public.' || t.name, 'TRIGGER')
  from new_tables t
  union all
  select 'authenticated cannot hard delete ' || t.name,
         to_regclass('public.' || t.name) is not null
         and not has_table_privilege('authenticated', 'public.' || t.name, 'DELETE')
  from (values ('families'), ('family_members')) as t(name)
  union all
  select 'owner-only table ' || t.name || ' has exactly one policy, owner only',
         (select count(*) from pg_catalog.pg_policies p
          where p.schemaname = 'public' and p.tablename = t.name) = 1
         and exists (select 1 from pg_catalog.pg_policies p
                     where p.schemaname = 'public' and p.tablename = t.name
                       and p.cmd = 'ALL' and p.roles = '{authenticated}'
                       and replace(p.qual, ' ', '') like '%auth.uid()%=user_id%'
                       and replace(p.with_check, ' ', '') like '%auth.uid()%=user_id%')
  from new_tables t where t.owner_only
  union all
  select 'helper ' || h.name || ' is security definer with an empty search_path',
         exists (select 1 from fns f where f.proname = h.name and f.prosecdef
                 and f.proconfig @> array['search_path=""'])
  from helpers h
  union all
  select 'RPC ' || r.name || ' runs as the caller with an empty search_path',
         exists (select 1 from fns f where f.proname = r.name and not f.prosecdef
                 and f.proconfig @> array['search_path=""'])
  from rpcs r
  union all
  select 'anon cannot run ' || r.name,
         exists (select 1 from fns f where f.proname = r.name)
         and not exists (select 1 from fns f where f.proname = r.name
                         and has_function_privilege('anon', f.oid, 'EXECUTE'))
  from (select name from rpcs union all select name from helpers) r
  union all
  select 'family table ' || t.name || ' has its ' || t.policies || ' policies',
         (select count(*) from pg_catalog.pg_policies p
          where p.schemaname = 'public' and p.tablename = t.name) = t.policies
  from (values ('families', 3), ('family_members', 3), ('holdings', 4),
               ('holding_values', 4), ('category_values', 4)) as t(name, policies)
  union all
  select 'no family table policy is open to everyone',
         not exists (select 1 from pg_catalog.pg_policies p
                     where p.schemaname = 'public'
                       and p.tablename in ('families', 'family_members', 'holdings', 'holding_values', 'category_values')
                       and (p.roles <> '{authenticated}' or p.qual = 'true' or p.with_check = 'true'))
  union all
  select 'no API role can run purge_refresh_history',
         exists (select 1 from fns f where f.proname = 'purge_refresh_history')
         and not exists (select 1 from fns f, (values ('anon'), ('authenticated'), ('service_role')) as r(role)
                         where f.proname = 'purge_refresh_history'
                           and has_function_privilege(r.role, f.oid, 'EXECUTE'))
  union all
  select 'nightly purge job is scheduled at 21:30 UTC',
         exists (select 1 from cron.job j
                 where j.jobname = 'purge-refresh-history' and j.schedule = '30 21 * * *'
                   and j.command = 'select public.purge_refresh_history(10)')
  union all
  select 'membership guard triggers are in place',
         (select count(*) from pg_catalog.pg_trigger tg
          where tg.tgrelid = to_regclass('public.family_members') and not tg.tgisinternal
            and tg.tgname in ('family_members_10_guard_insert', 'family_members_10_guard_update',
                              'family_members_20_link', 'family_members_counts')) = 4
         and exists (select 1 from pg_catalog.pg_trigger tg
                     where tg.tgrelid = to_regclass('public.families') and tg.tgname = 'families_10_guard')
  union all
  select 'member counts are checked at commit (deferred)',
         exists (select 1 from pg_catalog.pg_trigger tg
                 where tg.tgrelid = to_regclass('public.family_members')
                   and tg.tgname = 'family_members_counts' and tg.tgdeferrable and tg.tginitdeferred)
  union all
  select 'sign-up links invitations (trigger on auth.users)',
         exists (select 1 from pg_catalog.pg_trigger tg
                 where tg.tgrelid = to_regclass('auth.users')
                   and tg.tgname = 'on_auth_user_link_family_invitations')
  union all
  select 'the old tables are all still there (or none, on a fresh install)',
         (select count(*) from (values ('public.user_profiles'), ('public.profiles'),
                                       ('public.user_profile_links'), ('public.financial_entries')) as o(name)
          where to_regclass(o.name) is not null) in (0, 4)
)
select check_name, ok
from (
  select check_name, ok, 0 as last from checks
  union all
  select 'all checks', bool_and(ok), 1 from checks
) x
order by last, ok nulls first, check_name;

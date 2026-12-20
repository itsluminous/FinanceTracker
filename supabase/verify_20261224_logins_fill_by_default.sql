-- Check for supabase/migrations/20261224000000_logins_fill_by_default.sql.
--
-- Read-only. It reads the system catalogs, provider_logins and the
-- migration's list table, and changes nothing. Run it in the Supabase SQL
-- editor right after the migration, as the database owner. Later, a person's
-- own choice in Settings can make a check fail. It returns one row per
-- check, failures first. If the list table does not exist, the migration
-- stopped before it changed anything, and this script fails with "relation
-- does not exist". Every row should say ok = true. The last row,
-- "all checks", sums it up.

with
listed as (
  select b.login_id, b.login_mode as before_mode, l.login_mode as now_mode, l.provider
  from public.migration_20261224_login_mode_before b
  left join public.provider_logins l on l.id = b.login_id
),
list_table as (
  select c.relrowsecurity
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'migration_20261224_login_mode_before'
),
checks(check_name, ok) as (
  select 'the list table is there with row level security on',
         exists (select 1 from list_table where relrowsecurity)
  union all
  select 'the app''s roles and service_role have no rights on the list table',
         not has_table_privilege('authenticated', 'public.migration_20261224_login_mode_before', 'select,insert,update,delete,truncate,references,trigger')
         and not has_table_privilege('anon', 'public.migration_20261224_login_mode_before', 'select,insert,update,delete,truncate,references,trigger')
         and not has_table_privilege('service_role', 'public.migration_20261224_login_mode_before', 'select,insert,update,delete,truncate,references,trigger')
  union all
  select 'every listed login was at user_types and is HDFC or PNB',
         not exists (select 1 from listed where before_mode <> 'user_types' or provider not in ('hdfc', 'pnb'))
  union all
  select 'every listed login is now at autofill',
         not exists (select 1 from listed where now_mode is distinct from 'autofill' and now_mode is not null)
  union all
  select 'no HDFC or PNB login is left at user_types that was there before the migration',
         not exists (select 1 from public.provider_logins l
                     where l.provider in ('hdfc', 'pnb') and l.login_mode = 'user_types'
                       and l.created_at < (select coalesce(min(changed_at), now()) from public.migration_20261224_login_mode_before)
                       and not exists (select 1 from listed where listed.login_id = l.id))
  union all
  select 'no other provider was moved to filling',
         not exists (select 1 from public.provider_logins l
                     where l.provider not in ('hdfc', 'pnb') and l.login_mode <> 'user_types')
  union all
  select 'the column default is still user_types',
         exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'provider_logins'
                   and column_name = 'login_mode' and column_default like '%user_types%')
)
select check_name, ok from checks
union all
select 'all checks', bool_and(ok) from checks
order by 2, 1;

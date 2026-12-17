-- Check for supabase/migrations/20261220000000_carry_values_forward.sql.
--
-- Read-only. It only reads the system catalogs and the value tables, and
-- changes nothing. Run it in the Supabase SQL editor after the migration. It
-- returns one row per check, failures first. Every row should say ok = true.
-- The last row, "all checks", sums it up.
--
-- Run it right after the migration. The last check looks at the days the
-- migration filled in. After the app saves a day with only some categories,
-- that check turns false, and that is expected: the app now carries the other
-- categories forward from earlier days.

with
fns as (
  select p.proname, p.prosrc, p.prosecdef, p.proconfig, p.oid
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname in ('save_category_values', 'save_holding_values', 'family_daily_totals')
),
save_days as (
  select distinct c.member_id, c.value_date from public.category_values c
),
firsts as (
  select c.member_id, c.category, min(c.value_date) as first_date
  from public.category_values c group by c.member_id, c.category
),
checks(check_name, ok) as (
  select 'save_category_values keeps a 0 as a row',
         exists (select 1 from fns f where f.proname = 'save_category_values')
         and not exists (select 1 from fns f where f.proname = 'save_category_values'
                         and f.prosrc like '%delete from%')
  union all
  select 'family_daily_totals carries values forward',
         exists (select 1 from fns f where f.proname = 'family_daily_totals'
                 and f.prosrc like '%join lateral%' and f.prosrc like '%value_date <= d.value_date%')
  union all
  select 'save_category_values refuses a negative amount',
         exists (select 1 from fns f where f.proname = 'save_category_values'
                 and f.prosrc like '%''^[0-9]{1,18}$''%'
                 and f.prosrc not like '%^-?[0-9]{1,18}$%')
  union all
  select 'save_holding_values lets only a bank account go below 0',
         exists (select 1 from fns f where f.proname = 'save_holding_values'
                 and f.prosrc like '%h.kind in (''savings'', ''current'', ''account'')%')
  union all
  select 'all three functions run as the caller with an empty search_path',
         (select count(*) from fns f
          where not f.prosecdef and f.proconfig @> array['search_path=""']) = 3
  union all
  select 'only signed-in users can run them',
         (select count(*) from fns f
          where has_function_privilege('authenticated', f.oid, 'EXECUTE')
            and not has_function_privilege('anon', f.oid, 'EXECUTE')) = 3
  union all
  select 'right after the migration, every save day names every category saved before it',
         not exists (select 1 from save_days d
                     join firsts k on k.member_id = d.member_id and k.first_date < d.value_date
                     where not exists (select 1 from public.category_values c
                                       where c.member_id = d.member_id and c.value_date = d.value_date
                                         and c.category = k.category))
)
select check_name, ok
from (
  select check_name, ok, 0 as last from checks
  union all
  select 'all checks', bool_and(ok), 1 from checks
) x
order by last, ok nulls first, check_name;

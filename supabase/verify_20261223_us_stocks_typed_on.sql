-- Check for supabase/migrations/20261223000000_us_stocks_typed_on.sql.
--
-- Read-only. It only reads the system catalogs and the value tables, and
-- changes nothing. Run it in the Supabase SQL editor after the migration. It
-- returns one row per check, failures first. Every row should say ok = true.
-- The last row, "all checks", sums it up.
--
-- The migration itself compared every member's total per day before and
-- after, inside its own transaction, and would have stopped if any differed.

with
fns as (
  select p.proname, p.prosrc, p.prosecdef, p.proconfig, p.oid,
         pg_catalog.pg_get_function_identity_arguments(p.oid) as args
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'save_holding_values'
),
cols as (
  select a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) as col_type, a.attnotnull
  from pg_catalog.pg_attribute a
  where a.attrelid = 'public.holding_values'::regclass and a.attnum > 0 and not a.attisdropped
    and a.attname = 'usd_typed_on'
),
typed_check as (
  select c.convalidated, pg_catalog.pg_get_constraintdef(c.oid) as def
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.holding_values'::regclass and c.conname = 'holding_values_usd_typed_on_check'
),
day_totals as (
  select v.member_id, v.value_date,
         sum(v.value_paise) as stored_paise,
         sum(case when v.usd_cents is null then v.value_paise
                  else round(v.usd_cents::numeric * v.fx_rate_micros / 1000000) end) as from_dollars_paise
  from public.holding_values v
  group by v.member_id, v.value_date
),
checks(check_name, ok) as (
  select 'holding_values has usd_typed_on as a date that can be empty',
         exists (select 1 from cols where col_type = 'date' and not attnotnull)
  union all
  select 'the typed-on check is on the table and every row passed it',
         exists (select 1 from typed_check where convalidated
                 and def like '%usd_typed_on IS NULL%' and def like '%usd_typed_on <= value_date%')
  union all
  select 'every row with dollars has the day they were typed',
         not exists (select 1 from public.holding_values v where v.usd_cents is not null and v.usd_typed_on is null)
  union all
  select 'no row without dollars has a typed-on day',
         not exists (select 1 from public.holding_values v where v.usd_cents is null and v.usd_typed_on is not null)
  union all
  select 'save_holding_values reads usd_typed_on and updates later rate copies',
         exists (select 1 from fns f
                 where f.prosrc like '%usd_typed_on%' and f.prosrc like '%h.usd_typed_on <= p_date%')
  union all
  select 'save_holding_values keeps the same arguments',
         (select count(*) from fns) = 1
         and exists (select 1 from fns f
                     where f.args = 'p_member uuid, p_date date, p_values jsonb, p_source text')
  union all
  select 'save_holding_values runs as the caller with an empty search_path',
         exists (select 1 from fns f where not f.prosecdef and f.proconfig @> array['search_path=""'])
  union all
  select 'only signed-in users can run save_holding_values',
         exists (select 1 from fns f
                 where has_function_privilege('authenticated', f.oid, 'EXECUTE')
                   and not has_function_privilege('anon', f.oid, 'EXECUTE'))
  union all
  select 'every member''s holdings total per day matches the total worked out from the dollars',
         not exists (select 1 from day_totals where stored_paise <> from_dollars_paise)
)
select check_name, ok
from (
  select check_name, ok, 0 as last from checks
  union all
  select 'all checks', bool_and(ok), 1 from checks
) x
order by last, ok nulls first, check_name;

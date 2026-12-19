-- Check for supabase/migrations/20261222000000_us_stocks_dollars.sql.
--
-- Read-only. It only reads the system catalogs and the value tables, and
-- changes nothing. Run it in the Supabase SQL editor after the migration. It
-- returns one row per check, failures first. Every row should say ok = true.
-- The last row, "all checks", sums it up.
--
-- The migration itself compared every member's total per day before and
-- after, inside its own transaction, and would have stopped if any differed.
-- The checks below look at the result from outside. The last check looks at
-- the rows right after the migration. After the app saves a US stocks value
-- in dollars, that check turns false, and that is expected.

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
    and a.attname in ('usd_cents', 'fx_rate_micros', 'fx_rate_date')
),
usd_check as (
  select c.convalidated, pg_catalog.pg_get_constraintdef(c.oid) as def
  from pg_catalog.pg_constraint c
  where c.conrelid = 'public.holding_values'::regclass and c.conname = 'holding_values_usd_check'
),
dollar_rows as (
  select v.member_id, v.value_date, v.value_paise, v.usd_cents, v.fx_rate_micros, v.fx_rate_date, h.category
  from public.holding_values v
  join public.holdings h on h.id = v.holding_id
  where v.usd_cents is not null or v.fx_rate_micros is not null or v.fx_rate_date is not null
),
-- Per member and day: the holdings total the charts read, and the same total
-- worked out again from the dollars wherever a row has them.
day_totals as (
  select v.member_id, v.value_date,
         sum(v.value_paise) as stored_paise,
         sum(case when v.usd_cents is null then v.value_paise
                  else round(v.usd_cents::numeric * v.fx_rate_micros / 1000000) end) as from_dollars_paise
  from public.holding_values v
  group by v.member_id, v.value_date
),
checks(check_name, ok) as (
  select 'holding_values has usd_cents, fx_rate_micros and fx_rate_date',
         (select count(*) from cols) = 3
         and exists (select 1 from cols where attname = 'usd_cents' and col_type = 'bigint')
         and exists (select 1 from cols where attname = 'fx_rate_micros' and col_type = 'bigint')
         and exists (select 1 from cols where attname = 'fx_rate_date' and col_type = 'date')
  union all
  select 'the three new columns can be empty', not exists (select 1 from cols where attnotnull)
  union all
  select 'the dollar check is on the table and every row passed it',
         exists (select 1 from usd_check where convalidated
                 and def like '%usd_cents IS NULL%' and def like '%fx_rate_date <= value_date%'
                 and def like '%round%')
  union all
  select 'save_holding_values reads the dollar fields and keeps them to US stocks',
         exists (select 1 from fns f
                 where f.prosrc like '%usd_cents%' and f.prosrc like '%fx_rate_micros%'
                   and f.prosrc like '%fx_rate_date%' and f.prosrc like '%h.category = ''us_stocks''%')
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
  select 'every row with dollars is a US stocks holding', not exists (select 1 from dollar_rows where category <> 'us_stocks')
  union all
  select 'every member''s holdings total per day matches the total worked out from the dollars',
         not exists (select 1 from day_totals where stored_paise <> from_dollars_paise)
  union all
  select 'no row has a dollar value right after the migration', not exists (select 1 from dollar_rows)
)
select check_name, ok
from (
  select check_name, ok, 0 as last from checks
  union all
  select 'all checks', bool_and(ok), 1 from checks
) x
order by last, ok nulls first, check_name;

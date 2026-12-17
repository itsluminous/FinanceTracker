-- Carry each value forward until it is replaced (additive, no table change).
--
-- Why. family_daily_totals treated each saved day as a member's whole
-- picture. A refresh saves only the holdings it read, so on a day with no
-- typed values the member's total became just those holdings. A hand-entered
-- value for one account on its own date did the same.
--
-- What this does, in one transaction:
--   1. save_category_values keeps a 0 as a row instead of deleting the row.
--      A cleared category then stays cleared when values are carried forward.
--   2. Backfill: on every day a member already saved category values, each
--      category that member saved on an earlier day but not on that day gets
--      a 0 row (source 'migrated'). Old saves deleted a zeroed category, so
--      this keeps every saved day's total exactly as it was.
--   3. family_daily_totals returns, for every day a member saved anything,
--      each category's carried value: the sum of each of the member's
--      holdings at its latest value on or before that day, or, for a category
--      with no such holding, the latest category value on or before that day.
--      A holding valued on or before the day replaces the category value, as
--      a holding on the same day did before.
--   4. save_category_values refuses a negative amount. save_holding_values
--      allows one only for a bank account (kind savings, current or
--      account), which a bank read saves when the account is overdrawn.
--      These are the same rules the app keeps.
--
-- Same function signatures, same grants (create or replace keeps them). Both
-- functions still run as the caller, so row level security decides what they
-- read and write. The only DELETE left in save_category_values is gone. No
-- existing row is changed or deleted, including any negative one saved
-- before. Running this file twice is safe.
--
-- Needs supabase/migrations/20261213000000_families_schema.sql first.
-- Apply with the Supabase SQL editor or `psql -v ON_ERROR_STOP=1 -f <this
-- file>`. The file carries its own BEGIN and COMMIT. supabase/DB_Setup.sql
-- holds the same function bodies for a fresh install.
-- Undo: supabase/ROLLBACK_20261220_carry_values_forward.md.
-- Check: supabase/verify_20261220_carry_values_forward.sql.

begin;

do $$
begin
  if to_regclass('public.category_values') is null or to_regclass('public.holding_values') is null then
    raise exception 'Run the families schema migration first. Nothing was changed.';
  end if;
end
$$;

create or replace function public.save_category_values(
  p_member uuid, p_date date, p_values jsonb, p_source text default 'manual')
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_key text;
  v_val jsonb;
  v_paise bigint;
  v_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  if p_member is null or not public.is_own_member(p_member) then
    raise exception 'You can only save your own values.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Pick a date for these values.' using errcode = '22023';
  end if;
  if p_source is null or p_source not in ('manual', 'refresh', 'import') then
    raise exception 'This kind of save is not allowed.' using errcode = '22023';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'The values could not be read.' using errcode = '22023';
  end if;
  if octet_length(p_values::text) > 8192 then
    raise exception 'Too many values in one save.' using errcode = '22023';
  end if;

  for v_key, v_val in select e.key, e.value from jsonb_each(p_values) as e loop
    if v_key not in (
      'direct_equity', 'esops', 'equity_pms', 'ulip', 'real_estate', 'real_estate_funds',
      'private_equity', 'equity_mutual_funds', 'structured_products_equity', 'us_stocks',
      'bank_balance', 'debt_mutual_funds', 'endowment_plans', 'fixed_deposits', 'nps', 'epf',
      'ppf', 'structured_products_debt', 'gold_etfs_funds', 'bonds') then
      raise exception 'One of the categories is not known.' using errcode = '22023';
    end if;
    if jsonb_typeof(v_val) is distinct from 'number' or (v_val #>> '{}') !~ '^[0-9]{1,18}$' then
      raise exception 'Each amount must be a whole number of paise, 0 or more.' using errcode = '22023';
    end if;
    v_paise := (v_val #>> '{}')::bigint;
    insert into public.category_values (member_id, value_date, category, value_paise, source)
    values (p_member, p_date, v_key, v_paise, p_source)
    on conflict (member_id, value_date, category)
    do update set value_paise = excluded.value_paise, source = excluded.source;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

create or replace function public.save_holding_values(
  p_member uuid, p_date date, p_values jsonb, p_source text default 'refresh')
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item jsonb;
  v_holding uuid;
  v_units numeric;
  v_price bigint;
  v_count integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  if p_member is null or not public.is_own_member(p_member) then
    raise exception 'You can only save your own values.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Pick a date for these values.' using errcode = '22023';
  end if;
  if p_source is null or p_source not in ('manual', 'refresh', 'import') then
    raise exception 'This kind of save is not allowed.' using errcode = '22023';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'array'
     or jsonb_array_length(p_values) < 1 or jsonb_array_length(p_values) > 200 then
    raise exception 'Send 1 to 200 holdings in one save.' using errcode = '22023';
  end if;
  if octet_length(p_values::text) > 65536 then
    raise exception 'Too many values in one save.' using errcode = '22023';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_values) as e loop
    if jsonb_typeof(v_item) <> 'object'
       or jsonb_typeof(v_item -> 'holding_id') is distinct from 'string'
       or (v_item ->> 'holding_id') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       or jsonb_typeof(v_item -> 'value_paise') is distinct from 'number'
       or (v_item ->> 'value_paise') !~ '^-?[0-9]{1,18}$' then
      raise exception 'Each holding needs its id and a whole number of paise.' using errcode = '22023';
    end if;
    v_holding := (v_item ->> 'holding_id')::uuid;
    v_units := null;
    v_price := null;
    if jsonb_typeof(v_item -> 'units') = 'number' then
      if (v_item ->> 'units') !~ '^[0-9]{1,22}(\.[0-9]{1,8})?$' then
        raise exception 'Units must be a positive number.' using errcode = '22023';
      end if;
      v_units := (v_item ->> 'units')::numeric;
    elsif v_item ? 'units' and jsonb_typeof(v_item -> 'units') <> 'null' then
      raise exception 'Units must be a number or left out.' using errcode = '22023';
    end if;
    if jsonb_typeof(v_item -> 'price_micros') = 'number' then
      if (v_item ->> 'price_micros') !~ '^[0-9]{1,18}$' then
        raise exception 'The price must be a whole number.' using errcode = '22023';
      end if;
      v_price := (v_item ->> 'price_micros')::bigint;
    elsif v_item ? 'price_micros' and jsonb_typeof(v_item -> 'price_micros') <> 'null' then
      raise exception 'The price must be a number or left out.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.holdings h where h.id = v_holding and h.member_id = p_member) then
      raise exception 'One of the holdings is not yours.' using errcode = '42501';
    end if;
    if (v_item ->> 'value_paise')::bigint < 0 and not exists (
        select 1 from public.holdings h
        where h.id = v_holding and h.kind in ('savings', 'current', 'account')) then
      raise exception 'Only a bank account can be below 0.' using errcode = '22023';
    end if;
    insert into public.holding_values (holding_id, member_id, value_date, value_paise, units, price_micros, source, refreshed_at)
    values (v_holding, p_member, p_date, (v_item ->> 'value_paise')::bigint, v_units, v_price, p_source,
            case when p_source = 'refresh' then now() end)
    on conflict (holding_id, value_date)
    do update set value_paise = excluded.value_paise, units = excluded.units,
                  price_micros = excluded.price_micros, source = excluded.source,
                  refreshed_at = excluded.refreshed_at;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

insert into public.category_values (member_id, value_date, category, value_paise, source)
select d.member_id, d.value_date, k.category, 0, 'migrated'
from (select distinct c.member_id, c.value_date from public.category_values c) d
join (select c.member_id, c.category, min(c.value_date) as first_date
      from public.category_values c group by c.member_id, c.category) k
  on k.member_id = d.member_id and k.first_date < d.value_date
on conflict (member_id, value_date, category) do nothing;

create or replace function public.family_daily_totals(
  p_family uuid, p_members uuid[], p_from date, p_to date)
returns table (member_id uuid, value_date date, category text, value_paise bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_family is null then
    raise exception 'Pick a family.' using errcode = '22023';
  end if;
  if p_from is not null and p_to is not null and p_from > p_to then
    raise exception 'The start date must not be after the end date.' using errcode = '22023';
  end if;
  return query
  with members as (
    select m.id from public.family_members m
    where m.family_id = p_family and m.deleted_at is null
      and (p_members is null or m.id = any(p_members))
  ), days as (
    select v.member_id, v.value_date from public.holding_values v
    where v.member_id in (select id from members)
      and (p_from is null or v.value_date >= p_from)
      and (p_to is null or v.value_date <= p_to)
    union
    select c.member_id, c.value_date from public.category_values c
    where c.member_id in (select id from members)
      and (p_from is null or c.value_date >= p_from)
      and (p_to is null or c.value_date <= p_to)
  ), held as (
    select d.member_id, d.value_date, h.category, sum(lv.value_paise)::bigint as value_paise
    from days d
    join public.holdings h on h.member_id = d.member_id
    join lateral (
      select v.value_paise from public.holding_values v
      where v.holding_id = h.id and v.value_date <= d.value_date
      order by v.value_date desc
      limit 1
    ) lv on true
    group by d.member_id, d.value_date, h.category
  ), typed as (
    select d.member_id, d.value_date, lc.category, lc.value_paise
    from days d
    join lateral (
      select distinct on (c.category) c.category, c.value_paise
      from public.category_values c
      where c.member_id = d.member_id and c.value_date <= d.value_date
      order by c.category, c.value_date desc
    ) lc on true
  )
  select held.member_id, held.value_date, held.category, held.value_paise from held
  union all
  select typed.member_id, typed.value_date, typed.category, typed.value_paise from typed
  where not exists (
    select 1 from held
    where held.member_id = typed.member_id and held.value_date = typed.value_date
      and held.category = typed.category);
end
$$;

commit;

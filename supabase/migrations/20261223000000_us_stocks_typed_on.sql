-- Record the day US stocks dollars were typed, so a rate copy is told apart
-- from typed dollars (additive).
--
-- Why. Each Refresh balances run saves a copy of the last US stocks dollars at
-- the new ECB rate. Nothing told a copy from dollars kupraki typed, so dollars
-- typed for an earlier day, or a corrected amount, did not reach the later
-- copies, and typing the same dollars again did not count as typing them.
-- kupraki chose a typed-on date column on 20 Dec 2026.
--
-- What this does:
--   1. In one statement: lists every member's total per day, adds one empty
--      (null) column usd_typed_on to holding_values, fills it on every row that
--      has dollars, adds its check, lists the totals again and stops, changing
--      nothing, if any total differs. The fill gives each row the first day of
--      its run of equal dollars, the rule the app used until now. Equal dollars
--      typed again on a later day before this file count as a copy, so a later
--      correction of the run's first day changes them too. Type that later day
--      again to set it apart. The check:
--      usd_typed_on is set exactly when usd_cents is, and is on or before the
--      value's date. value_paise is not touched.
--   2. save_holding_values takes usd_typed_on, optional, in each item of
--      p_values. Left out, dollars count as typed for p_date. When dollars are
--      typed for p_date, the later rows of that holding that copy that day's or
--      an older typed value get the new dollars at their own rate.
--
-- Same function signature, same grants. The function still runs as the
-- caller, so row level security decides what it reads and writes. Step 1
-- changes only the new column, and updated_at, on rows that have dollars.
-- Each step is safe to run again.
--
-- Run this before the app that reads usd_typed_on is deployed. That app cannot
-- list typed accounts without the column. Once it has run, stop using builds of
-- the US stocks branch from before this file: they leave usd_typed_on out, so
-- their rate copies would count as typed that day.
--
-- Needs supabase/migrations/20261222000000_us_stocks_dollars.sql first.
-- Apply with the Supabase SQL editor or `psql -v ON_ERROR_STOP=1 -f <this
-- file>`. The file carries its own BEGIN and COMMIT. supabase/DB_Setup.sql
-- holds the same column, check and function body for a fresh install.
-- Undo: supabase/ROLLBACK_20261223_us_stocks_typed_on.md.
-- Check: supabase/verify_20261223_us_stocks_typed_on.sql.

begin;

do $$
begin
  if to_regclass('public.holding_values') is null
     or not exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = 'public.holding_values'::regclass and a.attname = 'usd_cents' and not a.attisdropped) then
    raise exception 'Run the US stocks dollars migration first. Nothing was changed.';
  end if;
end
$$;

-- 1. The typed-on column, filled and checked, with every member's total per
-- day compared before and after.
do $$
declare
  v_before text[];
  v_after text[];
begin
  select array_agg(t.member_id::text || ' ' || t.value_date::text || ' ' || t.total_paise::text || ' ' || t.row_count::text
                   order by t.member_id, t.value_date)
  into v_before
  from (
    select x.member_id, x.value_date, sum(x.value_paise) as total_paise, count(*) as row_count
    from (
      select v.member_id, v.value_date, v.value_paise from public.holding_values v
      union all
      select c.member_id, c.value_date, c.value_paise from public.category_values c
    ) x
    group by x.member_id, x.value_date
  ) t;

  alter table public.holding_values
    add column if not exists usd_typed_on date;

  -- A run is a holding's rows in date order with the same usd_cents. Each row
  -- with dollars gets the first day of its run.
  with ordered as (
    select v.id, v.holding_id, v.value_date, v.usd_cents,
           case when v.usd_cents is not distinct from lag(v.usd_cents) over w then 0 else 1 end as starts
    from public.holding_values v
    window w as (partition by v.holding_id order by v.value_date)
  ),
  runs as (
    select o.id, o.holding_id, o.value_date, o.usd_cents,
           sum(o.starts) over (partition by o.holding_id order by o.value_date) as run
    from ordered o
  ),
  firsts as (
    select r.id, min(r.value_date) over (partition by r.holding_id, r.run) as typed_on
    from runs r
    where r.usd_cents is not null
  )
  update public.holding_values v
  set usd_typed_on = f.typed_on
  from firsts f
  where v.id = f.id and v.usd_typed_on is null;

  alter table public.holding_values
    drop constraint if exists holding_values_usd_typed_on_check,
    add constraint holding_values_usd_typed_on_check check (
      (usd_cents is null and usd_typed_on is null)
      or (usd_cents is not null and usd_typed_on is not null and usd_typed_on <= value_date)
    );

  select array_agg(t.member_id::text || ' ' || t.value_date::text || ' ' || t.total_paise::text || ' ' || t.row_count::text
                   order by t.member_id, t.value_date)
  into v_after
  from (
    select x.member_id, x.value_date, sum(x.value_paise) as total_paise, count(*) as row_count
    from (
      select v.member_id, v.value_date, v.value_paise from public.holding_values v
      union all
      select c.member_id, c.value_date, c.value_paise from public.category_values c
    ) x
    group by x.member_id, x.value_date
  ) t;

  if v_before is distinct from v_after then
    raise exception 'A member''s total on some day changed. Nothing was changed.';
  end if;
end
$$;

-- 2. Save the caller's own holding values for one day. p_values is an array
-- of {"holding_id": uuid, "value_paise": integer, "units": number|null,
--  "price_micros": integer|null, "usd_cents": integer|null,
--  "fx_rate_micros": integer|null, "fx_rate_date": "YYYY-MM-DD"|null,
--  "usd_typed_on": "YYYY-MM-DD"|null}, at most 200 entries.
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
  v_usd bigint;
  v_rate bigint;
  v_rate_date date;
  v_typed_on date;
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
    v_usd := null;
    v_rate := null;
    v_rate_date := null;
    v_typed_on := null;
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
    if jsonb_typeof(v_item -> 'usd_cents') = 'number' then
      if (v_item ->> 'usd_cents') !~ '^[0-9]{1,15}$'
         or jsonb_typeof(v_item -> 'fx_rate_micros') is distinct from 'number'
         or (v_item ->> 'fx_rate_micros') !~ '^[1-9][0-9]{0,11}$'
         or jsonb_typeof(v_item -> 'fx_rate_date') is distinct from 'string'
         or (v_item ->> 'fx_rate_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        raise exception 'A dollar value needs whole cents, a rate and the rate''s date.' using errcode = '22023';
      end if;
      v_usd := (v_item ->> 'usd_cents')::bigint;
      v_rate := (v_item ->> 'fx_rate_micros')::bigint;
      v_rate_date := (v_item ->> 'fx_rate_date')::date;
      if v_rate_date > p_date then
        raise exception 'The rate''s date cannot be after the value''s date.' using errcode = '22023';
      end if;
      if (v_item ->> 'value_paise')::numeric <> round(v_usd::numeric * v_rate / 1000000) then
        raise exception 'The rupee amount does not match the dollars at that rate.' using errcode = '22023';
      end if;
      -- The day these dollars were typed. A rate copy sends the day of the dollars it copies.
      -- Left out, the dollars count as typed for this day.
      if v_item ? 'usd_typed_on' and jsonb_typeof(v_item -> 'usd_typed_on') <> 'null' then
        if jsonb_typeof(v_item -> 'usd_typed_on') is distinct from 'string'
           or (v_item ->> 'usd_typed_on') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
          raise exception 'The day the dollars were typed must be a date.' using errcode = '22023';
        end if;
        v_typed_on := (v_item ->> 'usd_typed_on')::date;
        if v_typed_on > p_date then
          raise exception 'The day the dollars were typed cannot be after the value''s date.' using errcode = '22023';
        end if;
      else
        v_typed_on := p_date;
      end if;
    elsif (v_item ? 'usd_cents' and jsonb_typeof(v_item -> 'usd_cents') <> 'null')
       or (v_item ? 'fx_rate_micros' and jsonb_typeof(v_item -> 'fx_rate_micros') <> 'null')
       or (v_item ? 'fx_rate_date' and jsonb_typeof(v_item -> 'fx_rate_date') <> 'null')
       or (v_item ? 'usd_typed_on' and jsonb_typeof(v_item -> 'usd_typed_on') <> 'null') then
      raise exception 'A rate needs a dollar value with it.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.holdings h where h.id = v_holding and h.member_id = p_member) then
      raise exception 'One of the holdings is not yours.' using errcode = '42501';
    end if;
    if v_usd is not null and not exists (
        select 1 from public.holdings h where h.id = v_holding and h.category = 'us_stocks') then
      raise exception 'Only US stocks can be saved in dollars.' using errcode = '22023';
    end if;
    if (v_item ->> 'value_paise')::bigint < 0 and not exists (
        select 1 from public.holdings h
        where h.id = v_holding and h.kind in ('savings', 'current', 'account')) then
      raise exception 'Only a bank account can be below 0.' using errcode = '22023';
    end if;
    insert into public.holding_values (holding_id, member_id, value_date, value_paise, units, price_micros,
                                       usd_cents, fx_rate_micros, fx_rate_date, usd_typed_on, source, refreshed_at)
    values (v_holding, p_member, p_date, (v_item ->> 'value_paise')::bigint, v_units, v_price,
            v_usd, v_rate, v_rate_date, v_typed_on, p_source,
            case when p_source = 'refresh' then now() end)
    on conflict (holding_id, value_date)
    do update set value_paise = excluded.value_paise, units = excluded.units,
                  price_micros = excluded.price_micros, usd_cents = excluded.usd_cents,
                  fx_rate_micros = excluded.fx_rate_micros, fx_rate_date = excluded.fx_rate_date,
                  usd_typed_on = excluded.usd_typed_on,
                  source = excluded.source, refreshed_at = excluded.refreshed_at;
    -- Dollars typed for this day replace the dollars in later rate copies of this day's or an
    -- older typed value, each at its own rate, so a back-dated or corrected amount reaches
    -- today. A later typed value has a later typed-on day, so it and its copies stay as they are.
    if v_usd is not null and v_typed_on = p_date then
      update public.holding_values h
      set usd_cents = v_usd,
          value_paise = round(v_usd::numeric * h.fx_rate_micros / 1000000),
          usd_typed_on = p_date
      where h.holding_id = v_holding and h.member_id = p_member and h.value_date > p_date
        and h.usd_cents is not null and h.usd_typed_on <= p_date;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

commit;

-- Save US stocks in dollars, with the rate and the rate's date (additive).
--
-- Why. kupraki types US stock values in dollars. The app turns them into
-- rupees at the European Central Bank (ECB) USD to INR rate and saves the
-- rupees as before, so Home, the pie and the trend keep reading value_paise
-- only. holding_values had nowhere to keep the dollars or the rate, so a
-- later refresh could not work out the rupees again at a new rate.
--
-- What this does:
--   1. In one statement: lists every member's total per day (holdings and
--      category values), adds three empty (null) columns to holding_values,
--      adds their check, lists the totals again and stops, changing nothing,
--      if any total differs. The columns are usd_cents (whole cents),
--      fx_rate_micros (rupees for $1, times 1,000,000) and fx_rate_date (the
--      day the ECB published that rate). The check: the three are all empty
--      or all set. When set, cents are 0 or more, the rate is above 0, the
--      rate's date is on or before the value's date, and value_paise equals
--      cents times the rate, rounded half up to the paisa.
--   2. save_holding_values takes the same three fields, optional, in each
--      item of p_values. It refuses them for a holding that is not US stocks.
--
-- Step 1 is a single statement so that it holds together even when an
-- editor runs each statement on its own. Step 2 changes no row. Each step is
-- safe to run again, and running the whole file again finishes a run that
-- stopped partway.
--
-- Same function signature, same grants (create or replace keeps them). The
-- function still runs as the caller, so row level security decides what it
-- reads and writes. No existing row is changed or deleted: the new columns
-- start empty on every row, and family_daily_totals is not touched.
--
-- Needs supabase/migrations/20261220000000_carry_values_forward.sql first.
-- Apply with the Supabase SQL editor or `psql -v ON_ERROR_STOP=1 -f <this
-- file>`. The file carries its own BEGIN and COMMIT. supabase/DB_Setup.sql
-- holds the same columns, check and function body for a fresh install.
-- Undo: supabase/ROLLBACK_20261222_us_stocks_dollars.md.
-- Check: supabase/verify_20261222_us_stocks_dollars.sql.

begin;

do $$
begin
  if to_regclass('public.holding_values') is null or to_regclass('public.holdings') is null
     or to_regclass('public.category_values') is null then
    raise exception 'Run the families schema migration first. Nothing was changed.';
  end if;
end
$$;

-- 1. The dollar columns and their check, with every member's total per day
-- compared before and after.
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
    add column if not exists usd_cents bigint,
    add column if not exists fx_rate_micros bigint,
    add column if not exists fx_rate_date date;

  alter table public.holding_values
    drop constraint if exists holding_values_usd_check,
    add constraint holding_values_usd_check check (
      (usd_cents is null and fx_rate_micros is null and fx_rate_date is null)
      or (usd_cents is not null and fx_rate_micros is not null and fx_rate_date is not null
          and usd_cents >= 0 and fx_rate_micros > 0 and fx_rate_date <= value_date
          and value_paise = round(usd_cents::numeric * fx_rate_micros / 1000000))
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
--  "fx_rate_micros": integer|null, "fx_rate_date": "YYYY-MM-DD"|null}, at
-- most 200 entries.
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
    elsif (v_item ? 'usd_cents' and jsonb_typeof(v_item -> 'usd_cents') <> 'null')
       or (v_item ? 'fx_rate_micros' and jsonb_typeof(v_item -> 'fx_rate_micros') <> 'null')
       or (v_item ? 'fx_rate_date' and jsonb_typeof(v_item -> 'fx_rate_date') <> 'null') then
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
                                       usd_cents, fx_rate_micros, fx_rate_date, source, refreshed_at)
    values (v_holding, p_member, p_date, (v_item ->> 'value_paise')::bigint, v_units, v_price,
            v_usd, v_rate, v_rate_date, p_source,
            case when p_source = 'refresh' then now() end)
    on conflict (holding_id, value_date)
    do update set value_paise = excluded.value_paise, units = excluded.units,
                  price_micros = excluded.price_micros, usd_cents = excluded.usd_cents,
                  fx_rate_micros = excluded.fx_rate_micros, fx_rate_date = excluded.fx_rate_date,
                  source = excluded.source, refreshed_at = excluded.refreshed_at;
    v_count := v_count + 1;
  end loop;
  return v_count;
end
$$;

commit;

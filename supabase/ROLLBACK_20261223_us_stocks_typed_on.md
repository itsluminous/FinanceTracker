# Rollback: US stocks typed-on day

This undoes `supabase/migrations/20261223000000_us_stocks_typed_on.sql`. No tool runs it as a migration. Run it by hand in the Supabase SQL editor, as one piece, only if the typed-on day has to go.

## What is lost

The day each US stocks dollar value was typed. The dollars, the rates, the rate dates and the rupees all stay. Dollars that a back-dated or corrected entry wrote into later rate copies stay as they are now.

After the rollback, the app built for this migration fails to save values, because it reads and sends `usd_typed_on`. Put back the app from before this change first.

## Put the old function back

This is the function from `supabase/migrations/20261222000000_us_stocks_dollars.sql`, unchanged.

```sql
begin;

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

alter table public.holding_values drop constraint if exists holding_values_usd_typed_on_check;

alter table public.holding_values drop column if exists usd_typed_on;

commit;
```

## Check

Run `supabase/verify_20261222_us_stocks_dollars.sql`. Every check except the last should say ok = true. The last one, "no row has a dollar value right after the migration", is false once dollars have been saved, and that is expected.

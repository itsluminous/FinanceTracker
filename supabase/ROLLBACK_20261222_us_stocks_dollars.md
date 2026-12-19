# Rollback: 20261222000000_us_stocks_dollars

Migration: `supabase/migrations/20261222000000_us_stocks_dollars.sql`.

This note sits outside `supabase/migrations/` on purpose. No tool runs it as a migration. kupraki runs each step by hand in the Supabase SQL editor, and only after deciding to.

## Before you start

- Revert the app code that saves US stocks in dollars first. The old function ignores fields it does not know, so the app would keep saving rupees and lose the dollars and rates without a warning.
- Rolling back removes the three columns `usd_cents`, `fx_rate_micros` and `fx_rate_date`. Every dollar amount and rate saved since the migration is lost. The rupee amount on each of those rows stays, so totals on Home do not change.
- To keep the dollar amounts and rates, copy them out first with the query under "Keep a copy first".
- `save_holding_values` goes back to the body from `20261220000000_carry_values_forward.sql`, with the same arguments and grants.

## Keep a copy first

Run this and save the result as a CSV. It changes nothing.

```sql
select v.id, v.holding_id, v.member_id, v.value_date, v.value_paise,
       v.usd_cents, v.fx_rate_micros, v.fx_rate_date
from public.holding_values v
where v.usd_cents is not null
order by v.member_id, v.value_date;
```

## Put the old function back and remove the columns

This runs in one transaction, so a failure changes nothing.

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

alter table public.holding_values drop constraint if exists holding_values_usd_check;

alter table public.holding_values
  drop column if exists usd_cents,
  drop column if exists fx_rate_micros,
  drop column if exists fx_rate_date;

commit;
```

The grants stay as they were, because `create or replace` keeps them.

## Check the result

Run this. It should return one row with `dollar_columns = 0` and `reads_dollars = false`.

```sql
select
  (select count(*) from pg_attribute a
   where a.attrelid = 'public.holding_values'::regclass and not a.attisdropped
     and a.attname in ('usd_cents', 'fx_rate_micros', 'fx_rate_date')) as dollar_columns,
  (select p.prosrc like '%usd_cents%'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'save_holding_values') as reads_dollars;
```

## Apply it again later

Run the migration file again. It is safe to run more than once. The dollar amounts removed by the rollback do not come back. US stocks values saved before it keep their rupees.

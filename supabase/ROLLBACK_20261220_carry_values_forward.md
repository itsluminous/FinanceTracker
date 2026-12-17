# Rollback: 20261220000000_carry_values_forward

Migration: `supabase/migrations/20261220000000_carry_values_forward.sql`.

This note sits outside `supabase/migrations/` on purpose. No tool runs it as a migration. kupraki runs each step by hand in the Supabase SQL editor, and only after deciding to.

## Before you start

- The migration adds no table and drops nothing. Rolling back puts the three functions back as they were and removes the 0 rows.
- After the rollback, Home again treats each saved day as the whole picture. A refresh or one hand-entered value makes the total drop on that day, as before.
- Code that relies on values being carried forward must be reverted first. Otherwise Home shows smaller totals than the app expects.
- After the rollback, a negative amount can be saved again, as before.
- A category saved as 0 after the migration is removed too. That matches how the old save worked, where 0 meant no row.

## Put the old functions back

This runs in one transaction, so a failure changes nothing.

```sql
begin;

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
    if jsonb_typeof(v_val) is distinct from 'number' or (v_val #>> '{}') !~ '^-?[0-9]{1,18}$' then
      raise exception 'Each amount must be a whole number of paise.' using errcode = '22023';
    end if;
    v_paise := (v_val #>> '{}')::bigint;
    if v_paise = 0 then
      delete from public.category_values c
      where c.member_id = p_member and c.value_date = p_date and c.category = v_key;
    else
      insert into public.category_values (member_id, value_date, category, value_paise, source)
      values (p_member, p_date, v_key, v_paise, p_source)
      on conflict (member_id, value_date, category)
      do update set value_paise = excluded.value_paise, source = excluded.source;
    end if;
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
  ), held as (
    select v.member_id, v.value_date, h.category, sum(v.value_paise)::bigint as value_paise
    from public.holding_values v
    join public.holdings h on h.id = v.holding_id
    where v.member_id in (select id from members)
      and (p_from is null or v.value_date >= p_from)
      and (p_to is null or v.value_date <= p_to)
    group by v.member_id, v.value_date, h.category
  )
  select held.member_id, held.value_date, held.category, held.value_paise from held
  union all
  select c.member_id, c.value_date, c.category, c.value_paise
  from public.category_values c
  where c.member_id in (select id from members)
    and (p_from is null or c.value_date >= p_from)
    and (p_to is null or c.value_date <= p_to)
    and not exists (
      select 1 from held
      where held.member_id = c.member_id and held.value_date = c.value_date and held.category = c.category);
end
$$;

delete from public.category_values where value_paise = 0;

commit;
```

The grants stay as they were, because `create or replace` keeps them.

## Check the result

Run this. It should return one row with `zero_rows = 0` and `keeps_zero = false`.

```sql
select
  (select count(*) from public.category_values where value_paise = 0) as zero_rows,
  (select p.prosrc not like '%delete from public.category_values%'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'save_category_values') as keeps_zero;
```

## Apply it again later

Run the migration file again. It is safe to run more than once.

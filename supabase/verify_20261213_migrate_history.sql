-- Check for supabase/migrations/20261213010000_migrate_history.sql.
--
-- Read-only. Both queries only read and change nothing. Run it in the
-- Supabase SQL editor after the history migration. The result shows your
-- own family's amounts, so keep it to yourself.
--
-- Query 1 is a one-row summary. Select it alone and run it to see it.
-- Expected: days_different = 0, values_different = 0, the two value counts
-- equal, old_tables_read_only = true and verdict = 'PASS'.
--
-- Query 2 (the one the editor shows when you run the whole file) lists every
-- profile and date: the old total, the new total, the difference and a
-- status. Rows that differ come first. Expected: every status is 'same' and
-- every difference is 0.00. Compare a few dates with the old app.
--
-- Once 20261221000000_drop_old_tables.sql has run, the old tables are gone
-- and this file stops with an error. Use
-- supabase/verify_20261221_drop_old_tables.sql instead. It compares the new
-- tables with the backups.

-- Query 1: summary.
with
old_values as (
  select fe.profile_id, fe.entry_date, c.category, c.amount * 100 as paise
  from public.financial_entries fe
  cross join lateral (values
    ('direct_equity', fe.direct_equity), ('esops', fe.esops), ('equity_pms', fe.equity_pms),
    ('ulip', fe.ulip), ('real_estate', fe.real_estate), ('real_estate_funds', fe.real_estate_funds),
    ('private_equity', fe.private_equity), ('equity_mutual_funds', fe.equity_mutual_funds),
    ('structured_products_equity', fe.structured_products_equity), ('us_stocks', fe.us_stocks),
    ('bank_balance', fe.bank_balance), ('debt_mutual_funds', fe.debt_mutual_funds),
    ('endowment_plans', fe.endowment_plans), ('fixed_deposits', fe.fixed_deposits),
    ('nps', fe.nps), ('epf', fe.epf), ('ppf', fe.ppf),
    ('structured_products_debt', fe.structured_products_debt),
    ('gold_etfs_funds', fe.gold_etfs_funds), ('bonds', fe.bonds)) as c(category, amount)
  where c.amount is not null and c.amount <> 0
),
new_values as (
  select m.legacy_profile_id as profile_id, cv.value_date as entry_date, cv.category,
         cv.value_paise::numeric as paise
  from public.category_values cv
  join public.family_members m on m.id = cv.member_id
  where cv.source = 'migrated'
),
old_days as (
  select fe.profile_id, fe.entry_date, coalesce(fe.total_assets,
           coalesce(fe.direct_equity, 0) + coalesce(fe.esops, 0) + coalesce(fe.equity_pms, 0)
           + coalesce(fe.ulip, 0) + coalesce(fe.real_estate, 0) + coalesce(fe.real_estate_funds, 0)
           + coalesce(fe.private_equity, 0) + coalesce(fe.equity_mutual_funds, 0)
           + coalesce(fe.structured_products_equity, 0) + coalesce(fe.us_stocks, 0)
           + coalesce(fe.bank_balance, 0) + coalesce(fe.debt_mutual_funds, 0)
           + coalesce(fe.endowment_plans, 0) + coalesce(fe.fixed_deposits, 0) + coalesce(fe.nps, 0)
           + coalesce(fe.epf, 0) + coalesce(fe.ppf, 0) + coalesce(fe.structured_products_debt, 0)
           + coalesce(fe.gold_etfs_funds, 0) + coalesce(fe.bonds, 0)) * 100 as paise
  from public.financial_entries fe
),
new_days as (
  select profile_id, entry_date, sum(paise) as paise from new_values group by profile_id, entry_date
),
days as (
  select coalesce(o.profile_id, n.profile_id) as profile_id,
         coalesce(o.paise, 0) as old_paise, coalesce(n.paise, 0) as new_paise
  from old_days o
  full outer join new_days n on n.profile_id = o.profile_id and n.entry_date = o.entry_date
),
summary as (
  select
    (select count(*) from public.profiles) as profiles,
    (select count(*) from public.family_members m where m.legacy_profile_id is not null) as placeholders,
    (select count(*) from public.financial_entries) as old_entries,
    (select count(*) from days) as days_compared,
    (select count(*) from days where old_paise <> new_paise) as days_different,
    (select count(*) from old_values) as old_nonzero_values,
    (select count(*) from new_values) as migrated_values,
    (select count(*) from (
       (select * from old_values except all select * from new_values)
       union all
       (select * from new_values except all select * from old_values)) d) as values_different,
    not (has_table_privilege('authenticated', 'public.financial_entries', 'INSERT')
         or has_table_privilege('authenticated', 'public.financial_entries', 'UPDATE')
         or has_table_privilege('authenticated', 'public.financial_entries', 'DELETE')
         or has_table_privilege('authenticated', 'public.profiles', 'INSERT')
         or has_table_privilege('authenticated', 'public.profiles', 'UPDATE')
         or has_table_privilege('authenticated', 'public.user_profile_links', 'INSERT')
         or has_table_privilege('authenticated', 'public.user_profiles', 'UPDATE')) as old_tables_read_only
)
select s.*,
       case when s.days_different = 0 and s.values_different = 0
                 and s.old_nonzero_values = s.migrated_values
                 and s.profiles = s.placeholders and s.old_tables_read_only
            then 'PASS' else 'FAIL' end as verdict
from summary s;

-- Query 2: every profile and date, old total next to new total, in rupees.
with
old_days as (
  select fe.profile_id, fe.entry_date, coalesce(fe.total_assets,
           coalesce(fe.direct_equity, 0) + coalesce(fe.esops, 0) + coalesce(fe.equity_pms, 0)
           + coalesce(fe.ulip, 0) + coalesce(fe.real_estate, 0) + coalesce(fe.real_estate_funds, 0)
           + coalesce(fe.private_equity, 0) + coalesce(fe.equity_mutual_funds, 0)
           + coalesce(fe.structured_products_equity, 0) + coalesce(fe.us_stocks, 0)
           + coalesce(fe.bank_balance, 0) + coalesce(fe.debt_mutual_funds, 0)
           + coalesce(fe.endowment_plans, 0) + coalesce(fe.fixed_deposits, 0) + coalesce(fe.nps, 0)
           + coalesce(fe.epf, 0) + coalesce(fe.ppf, 0) + coalesce(fe.structured_products_debt, 0)
           + coalesce(fe.gold_etfs_funds, 0) + coalesce(fe.bonds, 0)) as old_total
  from public.financial_entries fe
),
new_days as (
  select m.legacy_profile_id as profile_id, cv.value_date as entry_date,
         sum(cv.value_paise)::numeric / 100 as new_total
  from public.category_values cv
  join public.family_members m on m.id = cv.member_id
  where cv.source = 'migrated'
  group by m.legacy_profile_id, cv.value_date
)
select p.name as profile,
       coalesce(o.entry_date, n.entry_date) as entry_date,
       to_char(coalesce(o.old_total, 0), 'FM999999999999990.00') as old_total_rupees,
       to_char(coalesce(n.new_total, 0), 'FM999999999999990.00') as new_total_rupees,
       to_char(coalesce(n.new_total, 0) - coalesce(o.old_total, 0), 'FM999999999999990.00') as difference,
       case when coalesce(o.old_total, 0) = coalesce(n.new_total, 0) then 'same' else 'DIFFERENT' end as status
from old_days o
full outer join new_days n on n.profile_id = o.profile_id and n.entry_date = o.entry_date
left join public.profiles p on p.id = coalesce(o.profile_id, n.profile_id)
order by (coalesce(o.old_total, 0) = coalesce(n.new_total, 0)), p.name, 2;

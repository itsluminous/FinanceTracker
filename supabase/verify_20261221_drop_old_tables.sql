-- Check for supabase/migrations/20261221000000_drop_old_tables.sql.
--
-- Read-only. Both queries only read and change nothing. Run them in the
-- Supabase SQL editor. They show row counts and yes or no answers, never an
-- amount or a name from the old data.
--
-- Query 1 is the pre-check. Run it before the drop: select it alone and run
-- it. It lists each thing the drop removes, with its row count, and each
-- thing that would stop the drop. Expected before the drop:
--   * 4 rows of kind 'table', with the row counts you expect.
--   * the triggers, policies and functions the old app made.
--   * no row of kind 'blocker'. A blocker is something the drop does not
--     remove by name but would break: a view, a foreign key or a function
--     that uses an old table or function, or a trigger or policy on an old
--     table that is not in the drop list. The drop stops while one is there.
--   * a row of kind 'note' with the number of user_profiles rows made by
--     sign-ups after the history migration. The drop allows them.
--   * 4 rows of kind 'kept', the backups. The drop keeps them.
-- After the drop, query 1 shows only the 'kept' rows.
--
-- Query 2 (the one the editor shows when you run the whole file) checks the
-- result. Run it after the drop. Every row should say ok = true. The last
-- row, "all checks", sums it up. It compares the new tables with the backups
-- the history migration took, so it needs those backups.
--
-- One row, "the app roles cannot read or change auth.users", is not about
-- the drop. An old maintenance script of the old app gave anon and
-- authenticated rights on auth.users. Supabase does not give them any. If
-- the row is false, take the table rights away (keep the schema rights,
-- Supabase needs them):
--   revoke all on table auth.users from anon, authenticated;

-- Query 1: the pre-check. Its blocker rules are the same as check 4f of
-- the migration.
with
old_tables(name) as (
  values ('user_profiles'), ('profiles'), ('user_profile_links'), ('financial_entries')
),
old_functions(sig) as (
  values ('public.handle_new_user()'), ('public.set_first_user_as_admin()'),
         ('public.delete_own_account()'), ('public.has_edit_permission(uuid,uuid)'),
         ('public.is_admin(uuid)'), ('public.update_updated_at_column()')
),
named_triggers(tbl, name) as (
  values ('financial_entries', 'update_financial_entries_updated_at'),
         ('profiles', 'update_profiles_updated_at'),
         ('user_profiles', 'update_user_profiles_updated_at'),
         ('user_profiles', 'trigger_first_user_admin')
),
named_policies(tbl, name) as (
  values ('financial_entries', 'Users view linked entries'), ('financial_entries', 'Users insert entries'),
         ('financial_entries', 'Users update entries'), ('financial_entries', 'Users delete entries'),
         ('user_profile_links', 'Users view own links'), ('user_profile_links', 'Admins manage links'),
         ('profiles', 'Users view linked profiles'), ('profiles', 'Approved users create profiles'),
         ('profiles', 'Admins update profiles'), ('profiles', 'Admins delete profiles'),
         ('user_profiles', 'Users can view their own profile.'), ('user_profiles', 'Admins can view all profiles.'),
         ('user_profiles', 'Admins update profiles'), ('user_profiles', 'Users insert own profile')
),
present as (
  select o.name, to_regclass('public.' || o.name)::oid as rel from old_tables o
  where to_regclass('public.' || o.name) is not null
),
present_functions as (
  select to_regprocedure(f.sig)::oid as oid from old_functions f where to_regprocedure(f.sig) is not null
),
row_counts as (
  select p.name,
         (xpath('/row/c/text()',
                query_to_xml(format('select count(*) as c from %s', p.rel::regclass), false, true, '')))[1]::text::bigint as n
  from present p
),
items as (
  select 'table' as kind, 'public.' || r.name as object, r.n as row_count, 'dropped' as what_happens
  from row_counts r
  union all
  select 'trigger', 'on_auth_user_created on auth.users', null, 'dropped'
  from pg_catalog.pg_trigger t
  where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created'
  union all
  select case when nt.name is null then 'blocker' else 'trigger' end,
         t.tgname || ' on ' || t.tgrelid::regclass::text, null,
         case when nt.name is null then 'not in the drop list, the drop stops' else 'dropped' end
  from pg_catalog.pg_trigger t
  left join named_triggers nt on nt.tbl = t.tgrelid::regclass::text and nt.name = t.tgname
  where t.tgrelid in (select rel from present) and not t.tgisinternal
  union all
  select case when np.name is null then 'blocker' else 'policy' end,
         p.polname || ' on ' || p.polrelid::regclass::text, null,
         case when np.name is null then 'not in the drop list, the drop stops' else 'dropped' end
  from pg_catalog.pg_policy p
  left join named_policies np on np.tbl = p.polrelid::regclass::text and np.name = p.polname
  where p.polrelid in (select rel from present)
  union all
  select 'constraint', c.conname || ' on ' || c.conrelid::regclass::text, null, 'dropped with its table'
  from pg_catalog.pg_constraint c
  where c.conrelid in (select rel from present)
  union all
  select 'index', i.indexrelid::regclass::text, null, 'dropped with its table'
  from pg_catalog.pg_index i
  where i.indrelid in (select rel from present)
  union all
  select 'publication', pb.pubname || ' has ' || pr.prrelid::regclass::text, null, 'removed with its table'
  from pg_catalog.pg_publication_rel pr
  join pg_catalog.pg_publication pb on pb.oid = pr.prpubid
  where pr.prrelid in (select rel from present)
  union all
  select 'function', f.sig, null, 'dropped'
  from old_functions f
  where to_regprocedure(f.sig) is not null
  union all
  -- Anything else that depends on an old table.
  select 'blocker', pg_catalog.pg_describe_object(d.classid, d.objid, d.objsubid)
                    || ' uses ' || d.refobjid::regclass::text, null, 'the drop stops'
  from pg_catalog.pg_depend d
  where d.refobjid in (select rel from present)
    and d.classid <> 0
    and d.deptype in ('n', 'a')
    and not (
      (d.classid = 'pg_catalog.pg_constraint'::regclass
       and (select c.conrelid from pg_catalog.pg_constraint c where c.oid = d.objid) in (select rel from present))
      or (d.classid = 'pg_catalog.pg_class'::regclass and d.objid in (select rel from present))
      or (d.classid = 'pg_catalog.pg_class'::regclass
          and exists (select 1 from pg_catalog.pg_index i
                      where i.indexrelid = d.objid and i.indrelid in (select rel from present)))
      or (d.classid = 'pg_catalog.pg_trigger'::regclass
          and (select t.tgrelid from pg_catalog.pg_trigger t where t.oid = d.objid) in (select rel from present))
      or (d.classid = 'pg_catalog.pg_policy'::regclass
          and (select p.polrelid from pg_catalog.pg_policy p where p.oid = d.objid) in (select rel from present))
      or (d.classid = 'pg_catalog.pg_type'::regclass
          and (select t.typrelid from pg_catalog.pg_type t where t.oid = d.objid) in (select rel from present))
      or (d.classid = 'pg_catalog.pg_attrdef'::regclass
          and (select a.adrelid from pg_catalog.pg_attrdef a where a.oid = d.objid) in (select rel from present))
      or d.classid = 'pg_catalog.pg_publication_rel'::regclass
      or (d.classid = 'pg_catalog.pg_class'::regclass
          and (select c.relkind from pg_catalog.pg_class c where c.oid = d.objid) = 'S'
          and exists (select 1 from pg_catalog.pg_depend s
                      where s.objid = d.objid and s.deptype = 'a' and s.refobjid in (select rel from present)))
    )
  union all
  -- Anything else that uses an old function.
  select 'blocker', pg_catalog.pg_describe_object(d.classid, d.objid, d.objsubid)
                    || ' uses ' || d.refobjid::regprocedure::text, null, 'the drop stops'
  from pg_catalog.pg_depend d
  where d.refclassid = 'pg_catalog.pg_proc'::regclass
    and d.refobjid in (select oid from present_functions)
    and not (
      (d.classid = 'pg_catalog.pg_trigger'::regclass
       and exists (select 1 from pg_catalog.pg_trigger t
                   where t.oid = d.objid
                     and (t.tgrelid in (select rel from present)
                          or (t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created'))))
      or (d.classid = 'pg_catalog.pg_policy'::regclass
          and (select p.polrelid from pg_catalog.pg_policy p where p.oid = d.objid) in (select rel from present))
    )
  union all
  select 'blocker', 'function ' || p.oid::regprocedure::text || ' names an old table or function', null,
         'the drop stops'
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname not in ('pg_catalog', 'information_schema')
    and p.prokind in ('f', 'p')
    and p.oid not in (select oid from present_functions)
    and p.prosrc ~* '\m(user_profiles|user_profile_links|financial_entries|public\.profiles|is_admin|has_edit_permission|handle_new_user|set_first_user_as_admin|delete_own_account|update_updated_at_column)\M'
  union all
  select 'kept', 'public.backup_20261213_' || o.name,
         case when to_regclass('public.backup_20261213_' || o.name) is not null then
           (xpath('/row/c/text()',
                  query_to_xml(format('select count(*) as c from %s', to_regclass('public.backup_20261213_' || o.name)),
                               false, true, '')))[1]::text::bigint end,
         case when to_regclass('public.backup_20261213_' || o.name) is not null then 'kept'
              when to_regclass('public.' || o.name) is not null then 'MISSING, the drop stops'
              else 'missing' end
  from old_tables o
  union all
  -- user_profiles rows for accounts made after the history migration. The
  -- drop allows them. Only a count.
  select 'note', 'user_profiles rows with no row in the backup (new sign-ups)',
         (xpath('/row/c/text()', query_to_xml(
            'select count(*) as c from public.user_profiles n where not exists '
            || '(select 1 from public.backup_20261213_user_profiles b where b.id = n.id)',
            false, true, '')))[1]::text::bigint,
         'allowed'
  where to_regclass('public.user_profiles') is not null
    and to_regclass('public.backup_20261213_user_profiles') is not null
  union all
  -- An old maintenance script once gave the API roles rights on auth.users.
  -- The drop does not change them, but query 2 fails while they are there.
  select 'note', 'anon or authenticated has rights on auth.users (see the header)', null, 'fix before or after'
  where has_table_privilege('anon', 'auth.users', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
     or has_table_privilege('authenticated', 'auth.users', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
)
select kind, object, row_count, what_happens
from items
order by case kind when 'blocker' then 0 when 'table' then 1 when 'note' then 2 when 'trigger' then 3
                   when 'policy' then 4 when 'constraint' then 5 when 'index' then 6
                   when 'publication' then 7 when 'function' then 8 else 9 end, object;

-- Query 2: the result after the drop.
with
old_values as (
  select fe.profile_id, fe.entry_date, c.category, c.amount * 100 as paise
  from public.backup_20261213_financial_entries fe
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
  where m.legacy_profile_id is not null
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
  from public.backup_20261213_financial_entries fe
),
checks(check_name, ok) as (
  select 'the four old tables are gone',
         (select count(*) from (values ('public.user_profiles'), ('public.profiles'),
                                       ('public.user_profile_links'), ('public.financial_entries')) as o(name)
          where to_regclass(o.name) is not null) = 0
  union all
  select 'the old functions are gone',
         (select count(*) from (values ('public.handle_new_user()'), ('public.set_first_user_as_admin()'),
                                       ('public.delete_own_account()'),
                                       ('public.has_edit_permission(uuid,uuid)'), ('public.is_admin(uuid)'),
                                       ('public.update_updated_at_column()')) as f(sig)
          where to_regprocedure(f.sig) is not null) = 0
  union all
  select 'the old sign-up trigger on auth.users is gone',
         not exists (select 1 from pg_catalog.pg_trigger t
                     where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_created')
  union all
  select 'the new sign-up trigger on auth.users is still there',
         exists (select 1 from pg_catalog.pg_trigger t
                 where t.tgrelid = 'auth.users'::regclass and t.tgname = 'on_auth_user_link_family_invitations')
  union all
  select 'the four backups are still there',
         (select count(*) from (values ('public.backup_20261213_user_profiles'), ('public.backup_20261213_profiles'),
                                       ('public.backup_20261213_user_profile_links'),
                                       ('public.backup_20261213_financial_entries')) as b(name)
          where to_regclass(b.name) is not null) = 4
  union all
  select 'only the database owner can read the backups',
         not exists (
           select 1
           from (values ('public.backup_20261213_user_profiles'), ('public.backup_20261213_profiles'),
                        ('public.backup_20261213_user_profile_links'),
                        ('public.backup_20261213_financial_entries')) as b(name)
           cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
           where to_regclass(b.name) is not null
             and (has_table_privilege(r.role, b.name, 'SELECT')
                  or has_table_privilege(r.role, b.name, 'INSERT')
                  or has_table_privilege(r.role, b.name, 'UPDATE')
                  or has_table_privilege(r.role, b.name, 'DELETE')
                  or not (select c.relrowsecurity from pg_catalog.pg_class c where c.oid = to_regclass(b.name))))
  union all
  select 'the app roles cannot read or change auth.users',
         not (has_table_privilege('anon', 'auth.users', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
              or has_table_privilege('authenticated', 'auth.users', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
  union all
  select 'every old profile still has its own member row',
         not exists (select 1 from public.backup_20261213_profiles p
                     where (select count(*) from public.family_members m where m.legacy_profile_id = p.id) <> 1)
  union all
  select 'every old non-zero value is in the new tables with the same amount',
         not exists (select * from old_values except all select * from new_values)
  union all
  select 'every profile total on an old date is unchanged',
         not exists (select 1 from old_days o
                     where o.paise <> coalesce((select sum(n.paise) from new_values n
                                                where n.profile_id = o.profile_id
                                                  and n.entry_date = o.entry_date), 0))
  union all
  select 'no function names a dropped table or function',
         not exists (select 1 from pg_catalog.pg_proc p
                     join pg_catalog.pg_namespace n on n.oid = p.pronamespace
                     where n.nspname not in ('pg_catalog', 'information_schema')
                       and p.prokind in ('f', 'p')
                       and p.prosrc ~* '\m(user_profiles|user_profile_links|financial_entries|public\.profiles|is_admin|has_edit_permission|handle_new_user|set_first_user_as_admin|delete_own_account|update_updated_at_column)\M')
  union all
  select 'no policy names a dropped table or function',
         not exists (select 1 from pg_catalog.pg_policies p
                     where coalesce(p.qual, '') || ' ' || coalesce(p.with_check, '')
                           ~* '\m(user_profiles|user_profile_links|financial_entries|public\.profiles|is_admin|has_edit_permission)\M')
  union all
  select 'no view names a dropped table',
         not exists (select 1 from pg_catalog.pg_views v
                     where v.schemaname not in ('pg_catalog', 'information_schema')
                       and v.definition ~* '\m(user_profiles|user_profile_links|financial_entries)\M')
)
select check_name, ok
from (
  select check_name, ok, 0 as last from checks
  union all
  select 'all checks', bool_and(ok), 1 from checks
) x
order by last, ok nulls first, check_name;

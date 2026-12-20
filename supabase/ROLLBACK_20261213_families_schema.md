# Rollback: 20261213000000_families_schema

Migration: `supabase/migrations/20261213000000_families_schema.sql`.

This note sits outside `supabase/migrations/` on purpose. No tool runs it as a migration. kupraki runs each step by hand in the Supabase SQL editor, and only after deciding to.

## Before you start

- The schema migration only adds things. It does not touch the old tables, so the old app keeps working with or without it.
- Roll back the history migration first if it ran. See `supabase/ROLLBACK_20261213_migrate_history.md`. Otherwise this rollback deletes the copied history along with the new tables.
- Anything saved in the new tables since then is lost. That includes families, members, vault keys, provider logins and refresh history.
- Code that reads the new tables must be reverted first. Otherwise the new app shows errors.

## Remove the new schema

This drops only what the migration created, and the list table of the logins-fill-by-default migration, which points at provider_logins. It runs in one transaction, so a failure changes nothing.

```sql
begin;

select cron.unschedule('purge-refresh-history')
where exists (select 1 from cron.job where jobname = 'purge-refresh-history');

drop trigger if exists on_auth_user_link_family_invitations on auth.users;

drop table if exists
  public.migration_20261224_login_mode_before,
  public.refresh_steps, public.refresh_runs, public.category_values, public.holding_values,
  public.holdings, public.provider_login_secrets, public.provider_logins, public.vault_keys,
  public.family_members, public.families;

drop function if exists public.purge_refresh_history(integer);
drop function if exists public.family_daily_totals(uuid, uuid[], date, date);
drop function if exists public.save_holding_values(uuid, date, jsonb, text);
drop function if exists public.save_category_values(uuid, date, jsonb, text);
drop function if exists public.claim_placeholder(uuid);
drop function if exists public.create_family(text, text);
drop function if exists public.enforce_provider_login_cap();
drop function if exists public.enforce_refresh_step_owner();
drop function if exists public.enforce_refresh_run_owner();
drop function if exists public.enforce_category_value_owner();
drop function if exists public.enforce_holding_value_owner();
drop function if exists public.enforce_holding_owner();
drop function if exists public.enforce_provider_login_secret_owner();
drop function if exists public.enforce_provider_login_owner();
drop function if exists public.link_family_invitations_for_user();
drop function if exists public.check_family_member_counts();
drop function if exists public.link_family_member();
drop function if exists public.guard_family_member_update();
drop function if exists public.guard_family_member_insert();
drop function if exists public.guard_family_write();
drop function if exists public.set_updated_at();
drop function if exists public.is_member_visible(uuid);
drop function if exists public.is_own_member(uuid);
drop function if exists public.is_new_family_creator(uuid);
drop function if exists public.is_family_invitee(uuid);
drop function if exists public.is_family_admin(uuid);
drop function if exists public.is_family_member(uuid);

commit;
```

The pg_cron extension stays enabled. It does no harm, and other jobs may use it. To turn it off, use Integrations > Cron in the Supabase dashboard.

## Check the result

Run this. It should return no rows.

```sql
select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in (
  'families', 'family_members', 'vault_keys', 'provider_logins', 'provider_login_secrets',
  'holdings', 'holding_values', 'category_values', 'refresh_runs', 'refresh_steps',
  'migration_20261224_login_mode_before');
```

## Apply it again later

Run the migration file again. It stops at once if `public.families` or `public.family_members` still exists.

-- Start every saved HDFC and PNB login at "Fill my login, I tap Login"
-- (data only).
--
-- Why. Until this release no screen could set provider_logins.login_mode, so
-- every saved login holds the column default, 'user_types', and Refresh never
-- fills it. kupraki chose on 20 Dec 2026 that all logins fill by default: "This
-- is the point of having vault". The app now saves new HDFC and PNB logins at
-- 'autofill'. This file moves the logins saved before it to the same mode.
--
-- What this does, once:
--   1. Makes public.migration_20261224_login_mode_before, a list of the logins
--      it changes and the mode each had. Row level security is on with no
--      policy, and the app's roles and service_role get no rights on it, so
--      only the database owner reads it. The rollback uses it, and it is also
--      the mark that this file has run: empty it once the release is kept, but
--      never drop it, or a second run would move logins a person set to
--      "I type the login" back to filling.
--   2. Lists every HDFC and PNB login still at 'user_types' there, then sets
--      those logins, and only those, to 'autofill'.
--
-- Only HDFC and PNB: they are the only providers whose reader can fill a
-- login. Every other provider stays at 'user_types', which is all it offers.
-- A login capped at typing after a bank's security prompt keeps its cap
-- (login_mode_cap and its cool-off are not touched), so the app still types
-- nothing for it until the cool-off ends and the person allows filling again.
-- The column default stays 'user_types': the app writes the mode of each new
-- login itself, and a row made any other way still starts at typing.
--
-- The cap trigger, provider_logins_20_cap_rules, fires only when
-- login_mode_cap or login_cap_blocked_until changes, so this update does not
-- start it. The app uses the lower of login_mode and login_mode_cap.
--
-- Run it once, just before the app release that saves new logins at filling
-- is deployed. A second run changes nothing: it stops quietly when the list
-- table is there, empty or not.
--
-- It stops with an error, changing nothing, when any HDFC or PNB login is
-- already above 'user_types'. Only the new app writes those, so they mean the
-- app is already in use here: a project made from supabase/DB_Setup.sql
-- (which has no list table), or a run after the release. There some logins at
-- typing may be a person's own choice. To see which logins stopped it:
--   select id, provider, login_mode, created_at from public.provider_logins
--   where provider in ('hdfc', 'pnb') and login_mode <> 'user_types';
-- If every login at typing is known to be the old default, move those by
-- hand; otherwise leave them.
--
-- This file cannot tell a choice from the old default when every HDFC and PNB
-- login is at typing: it then moves them all. The full fix is a run-once mark
-- in supabase/DB_Setup.sql, a schema change not made here.
--
-- Needs supabase/migrations/20261213000000_families_schema.sql first.
-- Apply with the Supabase SQL editor or `psql -v ON_ERROR_STOP=1 -f <this
-- file>`. The file carries its own BEGIN and COMMIT. supabase/DB_Setup.sql
-- needs no change: a fresh install has no saved logins.
-- Undo: supabase/ROLLBACK_20261224_logins_fill_by_default.md.
-- Check: supabase/verify_20261224_logins_fill_by_default.sql.

begin;

do $$
begin
  if to_regclass('public.provider_logins') is null then
    raise exception 'Run the families schema migration first. Nothing was changed.';
  end if;
end
$$;

do $$
declare
  v_changed integer;
begin
  if to_regclass('public.migration_20261224_login_mode_before') is not null then
    raise notice 'This migration has already run. Nothing was changed.';
    return;
  end if;
  if exists (select 1 from public.provider_logins where provider in ('hdfc', 'pnb') and login_mode <> 'user_types') then
    raise exception 'Some HDFC or PNB logins already fill, so the app is in use and the logins at typing may be chosen. Nothing was changed.';
  end if;

  create table public.migration_20261224_login_mode_before (
    login_id uuid primary key references public.provider_logins(id) on delete cascade,
    login_mode text not null,
    changed_at timestamptz not null default now()
  );
  alter table public.migration_20261224_login_mode_before enable row level security;
  revoke all on public.migration_20261224_login_mode_before from public, anon, authenticated, service_role;

  insert into public.migration_20261224_login_mode_before (login_id, login_mode)
  select l.id, l.login_mode
  from public.provider_logins l
  where l.provider in ('hdfc', 'pnb') and l.login_mode = 'user_types';

  update public.provider_logins l
  set login_mode = 'autofill'
  from public.migration_20261224_login_mode_before b
  where b.login_id = l.id and l.login_mode = 'user_types';
  get diagnostics v_changed = row_count;

  if v_changed <> (select count(*) from public.migration_20261224_login_mode_before) then
    raise exception 'The number of logins changed does not match the list. Nothing was changed.';
  end if;
  raise notice 'Logins moved to filling: %', v_changed;
end
$$;

commit;

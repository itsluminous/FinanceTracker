-- PersonalFinance database setup for a fresh install. Needs Postgres 15 or
-- later and the pg_cron extension (Supabase has both).
--
-- It creates the same end state as
-- supabase/migrations/20261213000000_families_schema.sql followed by
-- 20261220000000_carry_values_forward.sql, without the pre-flight checks or
-- the data backfill. A static test checks they stay the same statement for
-- statement (__tests__/sql/families-schema.static.test.ts).
--
-- A fresh install has no old data. It needs neither the history migration
-- nor the drop of the old tables, and it never creates the old tables.
--
-- Keep two Supabase Auth settings on, because an invitation is matched to an
-- account by its confirmed email: "Confirm email" and "Secure email change".
-- With either off, a person could claim an invited address they do not own.
--
-- Run it once, in the Supabase SQL editor or with
-- `psql -v ON_ERROR_STOP=1 -f supabase/DB_Setup.sql`. It runs in one
-- transaction, so a failure changes nothing.

begin;

-- ---------------------------------------------------------------------------
-- 0. Supabase Cron, for the purge in section 9.
-- ---------------------------------------------------------------------------
create extension if not exists pg_cron with schema pg_catalog;

-- ---------------------------------------------------------------------------
-- 1. Tables.
-- ---------------------------------------------------------------------------

-- A family. Active members read it, admins rename it. Never hard deleted.
create table public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 100),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per person per family (Samaroh's business_members, renamed).
--   placeholder: history with no person yet (no email, no account).
--   invited:     waiting for the invitee to accept (email set, account linked
--                once it exists with that confirmed email).
--   active:      a member. Only the invitee's own Accept gets here.
--   declined:    the invitee said no. An admin can invite again.
--   revoked:     an admin removed access. Restore goes back to invited.
-- legacy_profile_id is the old profiles.id this row took its history from.
-- accepted_user_id is the account that accepted this membership. Only the
-- database sets it (trigger 20, on becoming active), and it stays while the
-- row is revoked, declined or restored, so the history stays with that
-- person. It is cleared only when the row becomes a placeholder: the person
-- leaves, or their account is deleted (whatever the row's status then).
create table public.family_members (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  invited_email text check (invited_email is null or (
    char_length(invited_email) between 3 and 320
    and invited_email = lower(btrim(invited_email))
    and invited_email ~ '^[^@[:space:]]+@[^@[:space:]]+$')),
  user_id uuid references auth.users(id) on delete set null,
  accepted_user_id uuid references auth.users(id) on delete set null,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 200),
  level text not null default 'member' check (level in ('admin', 'member')),
  status text not null default 'invited'
    check (status in ('placeholder', 'invited', 'active', 'declined', 'revoked')),
  legacy_profile_id uuid unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint family_members_placeholder_shape check (
    status <> 'placeholder' or (
      user_id is null and accepted_user_id is null and invited_email is null and level = 'member')),
  constraint family_members_invited_has_email check (status <> 'invited' or invited_email is not null),
  constraint family_members_active_has_user check (status <> 'active' or user_id is not null)
);

-- The vault key record, as BankrollTracker stores it. Owner only.
create table public.vault_keys (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  kdf text not null default 'pbkdf2-sha256' check (kdf in ('pbkdf2-sha256')),
  iterations integer not null default 600000 check (iterations >= 600000),
  salt bytea not null check (octet_length(salt) between 16 and 64),
  wrapped_dek bytea not null check (octet_length(wrapped_dek) between 17 and 256),
  wrap_iv bytea not null check (octet_length(wrap_iv) = 12),
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);

-- A provider login. Belongs to one user, for that user's own member row.
-- provider is a registry id. Phase 2 replaces the pattern with the registry list.
create table public.provider_logins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  provider text not null check (provider ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text not null check (char_length(btrim(label)) between 1 and 100),
  login_mode text not null default 'user_types' check (login_mode in ('user_types', 'autofill', 'auto')),
  login_mode_cap text check (login_mode_cap is null or login_mode_cap in ('user_types', 'autofill', 'auto')),
  login_cap_reason text check (login_cap_reason is null or login_cap_reason in ('security_prompt')),
  login_cap_set_at timestamptz,
  login_cap_blocked_until timestamptz,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  constraint provider_logins_cap_reason_set_at check ((login_cap_reason is null) = (login_cap_set_at is null))
);

-- One encrypted secret field of a login (AES-GCM ciphertext and IV). field is
-- the AAD field name. Phase 2 checks it against the provider registry.
create table public.provider_login_secrets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  login_id uuid not null references public.provider_logins(id) on delete cascade,
  field text not null check (field ~ '^[a-z][a-z0-9_]{0,39}$'),
  ct bytea not null check (octet_length(ct) between 17 and 1024),
  iv bytea not null check (octet_length(iv) = 12),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint provider_login_secrets_field_key unique (login_id, field),
  constraint provider_login_secrets_iv_key unique (login_id, iv)
);

-- What a login reads, per member. Holds no amounts and no full account
-- numbers: ref is a value-free id such as the last 4 digits, a scheme code or
-- an ISIN.
create table public.holdings (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.family_members(id) on delete cascade,
  provider_login_id uuid references public.provider_logins(id) on delete set null,
  category text not null check (category in (
    'direct_equity', 'esops', 'equity_pms', 'ulip', 'real_estate', 'real_estate_funds',
    'private_equity', 'equity_mutual_funds', 'structured_products_equity', 'us_stocks',
    'bank_balance', 'debt_mutual_funds', 'endowment_plans', 'fixed_deposits', 'nps', 'epf',
    'ppf', 'structured_products_debt', 'gold_etfs_funds', 'bonds')),
  kind text not null check (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  label text not null check (char_length(btrim(label)) between 1 and 200),
  ref text check (ref is null or ref ~ '^[A-Za-z0-9._-]{1,40}$'),
  maturity_date date,
  created_at timestamptz not null default now(),
  constraint holdings_member_ref_key unique nulls not distinct (member_id, category, kind, ref)
);

-- A holding's value on one day. member_id repeats the holding's member for RLS.
create table public.holding_values (
  id uuid primary key default gen_random_uuid(),
  holding_id uuid not null references public.holdings(id) on delete cascade,
  member_id uuid not null references public.family_members(id) on delete cascade,
  value_date date not null,
  value_paise bigint not null,
  units numeric(30, 8) check (units is null or units >= 0),
  price_micros bigint check (price_micros is null or price_micros >= 0),
  source text not null check (source in ('manual', 'refresh', 'import', 'migrated')),
  refreshed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint holding_values_day_key unique (holding_id, value_date)
);

-- US stocks typed in dollars keep the dollars, the ECB rate and the rate's
-- date. value_paise is always the rupees, so totals read only value_paise.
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

-- The day a US stocks dollar value was typed. A rate copy keeps the day of the
-- dollars it copies, so a copy is told apart from dollars typed again.
alter table public.holding_values
  add column if not exists usd_typed_on date;

alter table public.holding_values
  drop constraint if exists holding_values_usd_typed_on_check,
  add constraint holding_values_usd_typed_on_check check (
    (usd_cents is null and usd_typed_on is null)
    or (usd_cents is not null and usd_typed_on is not null and usd_typed_on <= value_date)
  );

-- A member's value for one category on one day. Manual entries and the
-- migrated history land here.
create table public.category_values (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.family_members(id) on delete cascade,
  value_date date not null,
  category text not null check (category in (
    'direct_equity', 'esops', 'equity_pms', 'ulip', 'real_estate', 'real_estate_funds',
    'private_equity', 'equity_mutual_funds', 'structured_products_equity', 'us_stocks',
    'bank_balance', 'debt_mutual_funds', 'endowment_plans', 'fixed_deposits', 'nps', 'epf',
    'ppf', 'structured_products_debt', 'gold_etfs_funds', 'bonds')),
  value_paise bigint not null,
  source text not null check (source in ('manual', 'refresh', 'import', 'migrated')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint category_values_day_key unique (member_id, value_date, category)
);

-- Refresh history, owner only. Purged after 10 days (section 9).
create table public.refresh_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  record_date date not null,
  mode text not null check (mode in ('full', 'retry_failed')),
  parent_run_id uuid references public.refresh_runs(id) on delete cascade,
  device text not null check (char_length(device) between 1 and 100),
  status text not null default 'running' check (status in ('running', 'done', 'partial', 'cancelled')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint refresh_runs_parent_matches_mode check (
    (mode = 'full' and parent_run_id is null) or (mode = 'retry_failed' and parent_run_id is not null))
);

create table public.refresh_steps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  run_id uuid not null references public.refresh_runs(id) on delete cascade,
  login_id uuid references public.provider_logins(id) on delete cascade,
  holding_id uuid references public.holdings(id) on delete cascade,
  kind text not null check (kind in ('login', 'read', 'import')),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'needs_user', 'done', 'failed', 'skipped')),
  error_code text check (error_code is null or error_code ~ '^[a-z_]{1,40}$'),
  step_order integer not null check (step_order between 0 and 9999),
  retry_of uuid references public.refresh_steps(id) on delete set null,
  started_at timestamptz,
  finished_at timestamptz,
  constraint refresh_steps_login_needed check (kind = 'import' or login_id is not null),
  constraint refresh_steps_login_has_no_holding check (kind <> 'login' or holding_id is null),
  constraint refresh_steps_run_order_key unique (run_id, step_order)
);

create unique index family_members_family_email_key
  on public.family_members(family_id, invited_email) where invited_email is not null and deleted_at is null;
create index family_members_family_idx on public.family_members(family_id);
create index family_members_user_idx on public.family_members(user_id);
create index families_created_by_idx on public.families(created_by);
create index provider_logins_user_idx on public.provider_logins(user_id);
create index provider_logins_member_idx on public.provider_logins(member_id);
create index provider_login_secrets_user_idx on public.provider_login_secrets(user_id);
create index holdings_login_idx on public.holdings(provider_login_id);
create index holding_values_member_date_idx on public.holding_values(member_id, value_date);
create index category_values_member_date_idx on public.category_values(member_id, value_date);
create index refresh_runs_user_date_idx on public.refresh_runs(user_id, record_date);
create index refresh_runs_parent_idx on public.refresh_runs(parent_run_id);
create index refresh_steps_user_idx on public.refresh_steps(user_id);
create index refresh_steps_login_idx on public.refresh_steps(login_id);
create index refresh_steps_holding_idx on public.refresh_steps(holding_id);
create index refresh_steps_retry_of_idx on public.refresh_steps(retry_of);

-- ---------------------------------------------------------------------------
-- 2. Membership helpers. security definer so a policy can read
-- family_members without recursing through its RLS. Empty search_path, every
-- name qualified. They only ever answer about the calling user.
-- ---------------------------------------------------------------------------

-- The caller is an active member of the family.
create or replace function public.is_family_member(p_family uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.family_members m
    where m.family_id = p_family
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.deleted_at is null
  );
$$;

-- The caller is an active admin of the family.
create or replace function public.is_family_admin(p_family uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.family_members m
    where m.family_id = p_family
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.level = 'admin'
      and m.deleted_at is null
  );
$$;

-- The caller has a pending invitation to the family, linked to their account.
create or replace function public.is_family_invitee(p_family uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.family_members m
    where m.family_id = p_family
      and m.user_id = auth.uid()
      and m.status = 'invited'
      and m.deleted_at is null
  );
$$;

-- The caller created the family and it has no member rows yet. Lets the
-- creator add their own first row.
create or replace function public.is_new_family_creator(p_family uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.families f
    where f.id = p_family
      and f.created_by = auth.uid()
      and not exists (select 1 from public.family_members m where m.family_id = f.id)
  );
$$;

-- The member row is the caller's own active membership. Writes to values
-- need this.
create or replace function public.is_own_member(p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.family_members m
    where m.id = p_member
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.deleted_at is null
  );
$$;

-- The member row is in a family where the caller is an active member. Reads
-- of values need this.
create or replace function public.is_member_visible(p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.family_members t
    join public.family_members me on me.family_id = t.family_id
    where t.id = p_member
      and t.deleted_at is null
      and me.user_id = auth.uid()
      and me.status = 'active'
      and me.deleted_at is null
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. Membership guards. RLS decides which rows a caller may write. These
-- triggers decide what may change. A caller with no JWT uid (the SQL editor,
-- the service role, auth triggers) stays unrestricted, as in Samaroh.
-- Triggers of one kind fire in name order, so the guard (10) sees the values
-- the caller sent before the link (20) fills in user_id.
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- families: the creator is the caller and the row keeps its creator.
create or replace function public.guard_family_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.created_by is distinct from auth.uid() then
      raise exception 'A family can only be created for yourself.' using errcode = '42501';
    end if;
    if exists (
      select 1 from public.family_members m
      where m.user_id = auth.uid() and m.status = 'active' and m.deleted_at is null
    ) then
      raise exception 'You are already in a family. Leave it before you start a new one.' using errcode = '23505';
    end if;
    return new;
  end if;
  if new.id <> old.id or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
    raise exception 'Only the family name can change.' using errcode = '42501';
  end if;
  return new;
end
$$;

-- INSERT: an admin adds a pending invitation or a placeholder. The only
-- other row a caller may insert is their own first admin row in a family
-- they just created. So a family always starts with its creator as admin.
create or replace function public.guard_family_member_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if new.deleted_at is not null or new.legacy_profile_id is not null or new.accepted_user_id is not null then
    raise exception 'This member cannot be added.' using errcode = '42501';
  end if;
  if new.user_id is not distinct from auth.uid() then
    if new.status = 'active' and new.level = 'admin' and public.is_new_family_creator(new.family_id) then
      return new;
    end if;
    raise exception 'You can only add yourself to a family you just created.' using errcode = '42501';
  end if;
  if not public.is_family_admin(new.family_id) then
    raise exception 'Only a family admin can add members.' using errcode = '42501';
  end if;
  if new.user_id is not null then
    raise exception 'Invite people by email. They accept the invitation themselves.' using errcode = '42501';
  end if;
  if new.status not in ('invited', 'placeholder') then
    raise exception 'A new member starts as invited or as a placeholder. The invitee accepts.' using errcode = '42501';
  end if;
  return new;
end
$$;

-- UPDATE. Admin of the row's family:
--   * A membership someone accepted (accepted_user_id set, not the admin's
--     own) keeps its person. The admin may rename it, change its level,
--     revoke it, and restore a revoked or declined row to invited, which
--     links it back to the same account. It may add an email when the row has
--     none, but never change one, turn the row into a placeholder or remove
--     it. So an admin cannot hand an accepted member's history to someone else.
--   * Rows nobody accepted (placeholder, invited, declined): names, levels,
--     emails, invite, cancel back to placeholder and soft delete are allowed.
--   * Refused everywhere: making someone else's row active, linking a row to
--     another account, moving it to another family. An admin may take over a
--     placeholder for themselves (claim_placeholder).
-- Anyone else: only their own row, and only accept (invited to active),
-- decline (invited to declined) or leave (active to placeholder), with
-- nothing else changed. A placeholder is always a plain member (trigger 20).
create or replace function public.guard_family_member_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_own boolean;
  v_same_email boolean;
  v_same_details boolean;
begin
  if v_uid is null then
    return new;
  end if;
  v_own := coalesce(old.user_id = v_uid, false);
  v_same_email := lower(btrim(new.invited_email)) is not distinct from lower(btrim(old.invited_email));

  if new.id <> old.id or new.family_id <> old.family_id
     or new.legacy_profile_id is distinct from old.legacy_profile_id
     or new.created_at <> old.created_at then
    raise exception 'A membership cannot move to another family.' using errcode = '42501';
  end if;
  if new.accepted_user_id is distinct from old.accepted_user_id then
    raise exception 'Only the database records who accepted a membership.' using errcode = '42501';
  end if;

  -- Removing a member with saved values would hide their history.
  if new.deleted_at is not null and old.deleted_at is null and (
       exists (select 1 from public.category_values v where v.member_id = old.id)
       or exists (select 1 from public.holdings h where h.member_id = old.id)) then
    raise exception 'This member has saved values. Revoke them instead of removing them.' using errcode = '42501';
  end if;

  if public.is_family_admin(old.family_id) then
    if new.user_id is not null and new.user_id is distinct from old.user_id
       and not (new.user_id = v_uid and old.status = 'placeholder' and new.status = 'active') then
      raise exception 'Only the invitee can link a membership to their account.' using errcode = '42501';
    end if;
    if new.status = 'active' and new.deleted_at is null
       and not (old.status = 'active' and old.deleted_at is null)
       and new.user_id is distinct from v_uid then
      raise exception 'Only the person invited can accept this invitation.' using errcode = '42501';
    end if;
    if not v_own and old.accepted_user_id is not null and (
         new.user_id is distinct from old.user_id
         or (not v_same_email and old.invited_email is not null)
         or new.status not in ('active', 'revoked', 'invited', 'declined')
         or (new.status = 'invited' and old.status not in ('invited', 'revoked', 'declined'))
         or (new.status = 'declined' and old.status <> 'declined')
         or new.deleted_at is distinct from old.deleted_at) then
      raise exception 'Revoke this member instead. Their history stays with them.' using errcode = '42501';
    end if;
    return new;
  end if;

  if not v_own or old.deleted_at is not null then
    raise exception 'You can only change your own membership.' using errcode = '42501';
  end if;

  v_same_details := new.display_name = old.display_name
    and new.level = old.level
    and v_same_email
    and new.deleted_at is null;

  -- Accept or decline your own invitation.
  if old.status = 'invited' and new.status in ('active', 'declined')
     and new.user_id = v_uid and v_same_details then
    return new;
  end if;

  -- Leave the family. Your values stay with it as a placeholder, which is a
  -- plain member whatever level is sent.
  if old.status = 'active' and new.status = 'placeholder'
     and new.user_id is null and new.invited_email is null
     and new.display_name = old.display_name and new.deleted_at is null then
    return new;
  end if;

  raise exception 'You can accept, decline or leave. Ask an admin for other changes.' using errcode = '42501';
end
$$;

-- Lowercase the email, and link a pending invitation to the account with that
-- confirmed email when it exists. The row stays invited: the person accepts.
-- A placeholder is always a plain member with no person. When the account
-- behind a row is deleted (a foreign key sets user_id or accepted_user_id to
-- null), an active or accepted row becomes a placeholder, so the history stays
-- with the family and nobody else can be linked to it by email. An active row
-- records who accepted it. When an accepted row is restored to invited, it
-- links back to that same account, never to whoever holds the email now.
create or replace function public.link_family_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  new.invited_email := nullif(lower(btrim(new.invited_email)), '');
  if (new.status = 'active' and new.user_id is null)
     or (tg_op = 'UPDATE' and old.accepted_user_id is not null and new.accepted_user_id is null) then
    new.status := 'placeholder';
  end if;
  if new.status = 'placeholder' then
    new.user_id := null;
    new.accepted_user_id := null;
    new.invited_email := null;
    new.level := 'member';
  end if;
  if new.status = 'active' then
    new.accepted_user_id := new.user_id;
  end if;
  -- Link only when the row enters invited or its email changes, so a foreign
  -- key clearing user_id later is never undone here.
  if new.status = 'invited' and (
       tg_op = 'INSERT' or old.status <> 'invited'
       or new.invited_email is distinct from old.invited_email) then
    if new.accepted_user_id is not null then
      new.user_id := new.accepted_user_id;
    else
      select u.id into v_user
      from auth.users u
      where lower(u.email) = new.invited_email
        and u.email_confirmed_at is not null
      limit 1;
      new.user_id := v_user;
    end if;
  end if;
  return new;
end
$$;

-- Checked at commit, so a swap inside one transaction (claim_placeholder)
-- passes: a user is active in at most one family, and a family keeps at
-- least one active admin. Locks make two concurrent changes queue up.
create or replace function public.check_family_member_counts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    if new.status = 'active' and new.deleted_at is null and new.user_id is not null then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 7));
      if (select count(*) from public.family_members m
          where m.user_id = new.user_id and m.status = 'active' and m.deleted_at is null) > 1 then
        raise exception 'You are already in a family. Leave it before you join another one.' using errcode = '23505';
      end if;
    end if;
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    if old.status = 'active' and old.level = 'admin' and old.deleted_at is null then
      perform 1 from public.families f where f.id = old.family_id for update;
      if found and not exists (
        select 1 from public.family_members m
        where m.family_id = old.family_id and m.status = 'active' and m.level = 'admin'
          and m.deleted_at is null
      ) then
        raise exception 'A family needs at least one admin. Make someone else an admin first.' using errcode = '23514';
      end if;
    end if;
  end if;
  return null;
end
$$;

create trigger families_10_guard
  before insert or update on public.families
  for each row execute function public.guard_family_write();
create trigger families_30_updated_at
  before update on public.families
  for each row execute function public.set_updated_at();

create trigger family_members_10_guard_insert
  before insert on public.family_members
  for each row execute function public.guard_family_member_insert();
create trigger family_members_10_guard_update
  before update on public.family_members
  for each row execute function public.guard_family_member_update();
create trigger family_members_20_link
  before insert or update on public.family_members
  for each row execute function public.link_family_member();
create trigger family_members_30_updated_at
  before update on public.family_members
  for each row execute function public.set_updated_at();
create constraint trigger family_members_counts
  after insert or update or delete on public.family_members
  deferrable initially deferred
  for each row execute function public.check_family_member_counts();

-- ---------------------------------------------------------------------------
-- 4. Sign-up only links. When an account's email is confirmed (at sign-up or
-- after an email change), its pending invitations get its user_id. The rows
-- stay invited until the person taps Accept.
-- ---------------------------------------------------------------------------
create or replace function public.link_family_invitations_for_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.family_members m
     set user_id = new.id
   where m.invited_email = lower(btrim(new.email))
     and m.status = 'invited'
     and m.user_id is null
     and m.deleted_at is null;
  return new;
end
$$;

create trigger on_auth_user_link_family_invitations
  after insert or update of email, email_confirmed_at on auth.users
  for each row when (new.email is not null and new.email_confirmed_at is not null)
  execute function public.link_family_invitations_for_user();

-- ---------------------------------------------------------------------------
-- 5. Owner triggers. They run as the caller, so RLS limits what they can see:
-- a parent the caller cannot see fails the check.
-- ---------------------------------------------------------------------------

-- A login is for the login owner's own active member row.
create or replace function public.enforce_provider_login_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'A login cannot move to another person.' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.family_members m
    where m.id = new.member_id and m.user_id = new.user_id
      and m.status = 'active' and m.deleted_at is null
  ) then
    raise exception 'A login must belong to your own membership.' using errcode = '23503';
  end if;
  return new;
end
$$;

create or replace function public.enforce_provider_login_secret_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'A secret cannot move to another person.' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.provider_logins l
    where l.id = new.login_id and l.user_id = new.user_id
  ) then
    raise exception 'A secret must belong to the same user as its login.' using errcode = '23503';
  end if;
  return new;
end
$$;

-- A holding stays with its member, and its login reads for that member.
create or replace function public.enforce_holding_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.member_id <> old.member_id then
    raise exception 'A holding cannot move to another member.' using errcode = '23514';
  end if;
  if new.provider_login_id is not null and not exists (
    select 1 from public.provider_logins l
    where l.id = new.provider_login_id and l.member_id = new.member_id
  ) then
    raise exception 'A holding must belong to the same member as its login.' using errcode = '23503';
  end if;
  return new;
end
$$;

-- A holding value carries its holding's member.
create or replace function public.enforce_holding_value_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.member_id <> old.member_id or new.holding_id <> old.holding_id) then
    raise exception 'A saved value cannot move to another holding.' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.holdings h
    where h.id = new.holding_id and h.member_id = new.member_id
  ) then
    raise exception 'A holding value must belong to the same member as its holding.' using errcode = '23503';
  end if;
  return new;
end
$$;

create or replace function public.enforce_category_value_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.member_id <> old.member_id then
    raise exception 'A saved value cannot move to another member.' using errcode = '23514';
  end if;
  return new;
end
$$;

-- A retry run has the same owner as its parent.
create or replace function public.enforce_refresh_run_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'A refresh run cannot move to another person.' using errcode = '23514';
  end if;
  if new.parent_run_id is not null and not exists (
    select 1 from public.refresh_runs p
    where p.id = new.parent_run_id and p.user_id = new.user_id
  ) then
    raise exception 'A retry run must belong to the same user as its parent run.' using errcode = '23503';
  end if;
  return new;
end
$$;

-- A step has its run's owner, its login's owner, and reads a holding of the
-- owner's own member. retry_of names the same step of the parent run.
create or replace function public.enforce_refresh_step_owner()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    raise exception 'A refresh step cannot move to another person.' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.refresh_runs r where r.id = new.run_id and r.user_id = new.user_id
  ) then
    raise exception 'A step must belong to the same user as its run.' using errcode = '23503';
  end if;
  if new.login_id is not null and not exists (
    select 1 from public.provider_logins l where l.id = new.login_id and l.user_id = new.user_id
  ) then
    raise exception 'A step must belong to the same user as its login.' using errcode = '23503';
  end if;
  if new.holding_id is not null and not exists (
    select 1 from public.holdings h
    join public.family_members m on m.id = h.member_id
    where h.id = new.holding_id and m.user_id = new.user_id
  ) then
    raise exception 'A step can only read a holding of your own membership.' using errcode = '23503';
  end if;
  if new.retry_of is not null and not exists (
    select 1
    from public.refresh_steps p
    join public.refresh_runs r on r.parent_run_id = p.run_id and r.user_id = p.user_id
    where p.id = new.retry_of and p.user_id = new.user_id
      and r.id = new.run_id
      and p.login_id is not distinct from new.login_id
      and p.holding_id is not distinct from new.holding_id
      and p.kind = new.kind
  ) then
    raise exception 'A retry must repeat the same step of the earlier run.' using errcode = '23503';
  end if;
  return new;
end
$$;

-- Login cap rules, as BankrollTracker's enforce_bank_login_cap: anyone may
-- lower a cap, which starts a cool-off of at least 7 days by the database's
-- clock. Nobody may raise it or shorten the cool-off before it ends
-- (SQLSTATE PF001). A new cool-off reaches at most 30 days ahead.
create or replace function public.enforce_provider_login_cap()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_old_rank integer;
  v_new_rank integer;
begin
  v_new_rank := case new.login_mode_cap when 'user_types' then 0 when 'autofill' then 1 when 'auto' then 2 else 3 end;
  if tg_op = 'INSERT' then
    v_old_rank := 3;
  else
    v_old_rank := case old.login_mode_cap when 'user_types' then 0 when 'autofill' then 1 when 'auto' then 2 else 3 end;
  end if;
  if v_new_rank < v_old_rank then
    new.login_cap_blocked_until := greatest(new.login_cap_blocked_until, date_trunc('milliseconds', now()) + interval '7 days');
  end if;
  if new.login_cap_blocked_until > now() + interval '30 days'
     and (tg_op = 'INSERT' or new.login_cap_blocked_until is distinct from old.login_cap_blocked_until) then
    raise exception 'A login cap cool-off can reach at most 30 days ahead.' using errcode = '22023';
  end if;
  if tg_op = 'INSERT' then
    return new;
  end if;
  if old.login_cap_blocked_until > now()
     and (v_new_rank > v_old_rank
          or new.login_cap_blocked_until is null
          or date_trunc('milliseconds', new.login_cap_blocked_until)
             < date_trunc('milliseconds', old.login_cap_blocked_until) - interval '1 millisecond') then
    raise exception 'This login cannot do more until its cool-off ends.'
      using errcode = 'PF001', hint = 'Try again after the cool-off ends.';
  end if;
  if old.login_cap_blocked_until > now() then
    new.login_cap_blocked_until := greatest(new.login_cap_blocked_until, old.login_cap_blocked_until);
  end if;
  return new;
end
$$;

create trigger provider_logins_10_owner
  before insert or update of user_id, member_id on public.provider_logins
  for each row execute function public.enforce_provider_login_owner();
create trigger provider_logins_20_cap_rules
  before insert or update of login_mode_cap, login_cap_blocked_until on public.provider_logins
  for each row execute function public.enforce_provider_login_cap();
create trigger provider_login_secrets_10_owner
  before insert or update of user_id, login_id on public.provider_login_secrets
  for each row execute function public.enforce_provider_login_secret_owner();
create trigger provider_login_secrets_30_updated_at
  before update on public.provider_login_secrets
  for each row execute function public.set_updated_at();
create trigger holdings_10_owner
  before insert or update of member_id, provider_login_id on public.holdings
  for each row execute function public.enforce_holding_owner();
create trigger holding_values_10_owner
  before insert or update of member_id, holding_id on public.holding_values
  for each row execute function public.enforce_holding_value_owner();
create trigger holding_values_30_updated_at
  before update on public.holding_values
  for each row execute function public.set_updated_at();
create trigger category_values_10_owner
  before update of member_id on public.category_values
  for each row execute function public.enforce_category_value_owner();
create trigger category_values_30_updated_at
  before update on public.category_values
  for each row execute function public.set_updated_at();
create trigger refresh_runs_10_owner
  before insert or update of user_id, parent_run_id on public.refresh_runs
  for each row execute function public.enforce_refresh_run_owner();
create trigger refresh_steps_10_owner
  before insert or update of user_id, run_id, login_id, holding_id, kind, retry_of on public.refresh_steps
  for each row execute function public.enforce_refresh_step_owner();

-- ---------------------------------------------------------------------------
-- 6. Row level security.
-- ---------------------------------------------------------------------------
alter table public.families enable row level security;
alter table public.family_members enable row level security;
alter table public.vault_keys enable row level security;
alter table public.provider_logins enable row level security;
alter table public.provider_login_secrets enable row level security;
alter table public.holdings enable row level security;
alter table public.holding_values enable row level security;
alter table public.category_values enable row level security;
alter table public.refresh_runs enable row level security;
alter table public.refresh_steps enable row level security;

-- families: members and invitees read, the creator inserts, admins rename.
create policy "Members and invitees read their family." on public.families
  for select to authenticated
  using (public.is_family_member(id) or public.is_family_invitee(id));
create policy "Users create a family for themselves." on public.families
  for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy "Admins rename their family." on public.families
  for update to authenticated
  using (public.is_family_admin(id)) with check (public.is_family_admin(id));

-- family_members: members see everyone in their family, a person sees their
-- own row. Admins add and manage rows. A person updates their own row, and
-- the guard trigger pins what they may change.
create policy "Members read their family and their own row." on public.family_members
  for select to authenticated
  using (public.is_family_member(family_id) or user_id = (select auth.uid()));
create policy "Admins add members, creators add themselves." on public.family_members
  for insert to authenticated
  with check (
    public.is_family_admin(family_id)
    or (user_id = (select auth.uid()) and public.is_new_family_creator(family_id)));
create policy "Admins manage members, people answer for themselves." on public.family_members
  for update to authenticated
  using (public.is_family_admin(family_id) or user_id = (select auth.uid()))
  with check (
    public.is_family_admin(family_id)
    or user_id = (select auth.uid())
    or (user_id is null and status = 'placeholder'));

-- Values: every active member of the family reads, only the member's own
-- user writes. Source 'migrated' is kept for the history migration.
create policy "Family members read holdings." on public.holdings
  for select to authenticated using (public.is_member_visible(member_id));
create policy "Members add their own holdings." on public.holdings
  for insert to authenticated with check (public.is_own_member(member_id));
create policy "Members change their own holdings." on public.holdings
  for update to authenticated
  using (public.is_own_member(member_id)) with check (public.is_own_member(member_id));
create policy "Members delete their own holdings." on public.holdings
  for delete to authenticated using (public.is_own_member(member_id));

create policy "Family members read holding values." on public.holding_values
  for select to authenticated using (public.is_member_visible(member_id));
create policy "Members add their own holding values." on public.holding_values
  for insert to authenticated with check (public.is_own_member(member_id) and source <> 'migrated');
create policy "Members change their own holding values." on public.holding_values
  for update to authenticated
  using (public.is_own_member(member_id))
  with check (public.is_own_member(member_id) and source <> 'migrated');
create policy "Members delete their own holding values." on public.holding_values
  for delete to authenticated using (public.is_own_member(member_id));

create policy "Family members read category values." on public.category_values
  for select to authenticated using (public.is_member_visible(member_id));
create policy "Members add their own category values." on public.category_values
  for insert to authenticated with check (public.is_own_member(member_id) and source <> 'migrated');
create policy "Members change their own category values." on public.category_values
  for update to authenticated
  using (public.is_own_member(member_id))
  with check (public.is_own_member(member_id) and source <> 'migrated');
create policy "Members delete their own category values." on public.category_values
  for delete to authenticated using (public.is_own_member(member_id));

-- Owner only. Nobody else reads these rows, family admins included.
create policy "Users manage their own vault key." on public.vault_keys
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users manage their own provider logins." on public.provider_logins
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users manage their own login secrets." on public.provider_login_secrets
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users manage their own refresh runs." on public.refresh_runs
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Users manage their own refresh steps." on public.refresh_steps
  for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- 7. RPCs. They run as the caller (RLS applies) with an empty search_path,
-- and check the caller owns the member row. Error messages never include
-- submitted values.
-- ---------------------------------------------------------------------------

-- Create a family with the caller as its first admin. Returns the family id.
create or replace function public.create_family(p_name text, p_display_name text)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_family uuid := gen_random_uuid();
  v_email text := nullif(lower(btrim(auth.jwt() ->> 'email')), '');
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 100 then
    raise exception 'Give the family a name of 1 to 100 characters.' using errcode = '22023';
  end if;
  if p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 200 then
    raise exception 'Give your name in 1 to 200 characters.' using errcode = '22023';
  end if;
  insert into public.families (id, name, created_by) values (v_family, btrim(p_name), v_uid);
  insert into public.family_members (family_id, invited_email, user_id, display_name, level, status)
  values (v_family, v_email, v_uid, btrim(p_display_name), 'admin', 'active');
  return v_family;
end
$$;

-- An admin takes over a placeholder's history for themselves, for example
-- their own profile from the old app. Their current row must hold no values
-- and no logins. It is removed, and the placeholder becomes their active row
-- with the same level. A placeholder belongs to nobody, which is why an admin
-- may also invite any email for it.
create or replace function public.claim_placeholder(p_placeholder uuid)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_family uuid;
  v_mine public.family_members%rowtype;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '28000';
  end if;
  select m.family_id into v_family
  from public.family_members m
  where m.id = p_placeholder and m.status = 'placeholder' and m.deleted_at is null
  for update;
  if v_family is null or not public.is_family_admin(v_family) then
    raise exception 'Only an admin of this family can take over a placeholder.' using errcode = '42501';
  end if;
  select * into v_mine
  from public.family_members m
  where m.family_id = v_family and m.user_id = v_uid and m.status = 'active' and m.deleted_at is null
  for update;
  if exists (select 1 from public.provider_logins l where l.member_id = v_mine.id)
     or exists (select 1 from public.category_values v where v.member_id = v_mine.id)
     or exists (select 1 from public.holdings h where h.member_id = v_mine.id) then
    raise exception 'You already have values or logins of your own. Only an empty membership can take over a placeholder.' using errcode = '42501';
  end if;
  -- Free the email first (one email per family), then move in, then remove
  -- the old row. The caller stays an admin at every step, and the counts are
  -- checked at commit.
  update public.family_members m set invited_email = null where m.id = v_mine.id;
  update public.family_members m
     set user_id = v_uid, status = 'active', level = v_mine.level, invited_email = v_mine.invited_email
   where m.id = p_placeholder;
  update public.family_members m
     set user_id = null, status = 'placeholder', deleted_at = now()
   where m.id = v_mine.id;
  return p_placeholder;
end
$$;

-- Save the caller's own values for one day, by category. p_values is an
-- object of category to whole paise, for example {"bank_balance": 1234500}.
-- A category set to 0 is kept as a 0 row, so it stays cleared on later days.
-- Categories not given are left as they are. Any invalid entry raises and nothing is saved.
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

-- Save the caller's own holding values for one day. p_values is an array of
-- {"holding_id": uuid, "value_paise": integer, "units": number|null,
--  "price_micros": integer|null, "usd_cents": integer|null,
--  "fx_rate_micros": integer|null, "fx_rate_date": "YYYY-MM-DD"|null}, at
-- most 200 entries. The dollar fields are for US stocks only.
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

-- Per member, day and category for the charts, on every day the member saved
-- anything. Each value is carried forward until it is replaced: a category's
-- value is the sum of its holdings at their latest value on or before that
-- day when it has any, else its latest category_values row on or before it.
-- p_members null means every member. Runs as the caller, so a non-member gets
-- no rows.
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

-- ---------------------------------------------------------------------------
-- 8. Grants. anon gets nothing on the new tables. TRUNCATE skips RLS and row
-- triggers, and the API never needs REFERENCES or TRIGGER. Families and
-- members are never hard deleted (revoke, decline, leave and soft delete are
-- status changes).
-- ---------------------------------------------------------------------------
revoke all on table public.families, public.family_members, public.vault_keys,
  public.provider_logins, public.provider_login_secrets, public.holdings,
  public.holding_values, public.category_values, public.refresh_runs, public.refresh_steps
  from anon;
revoke truncate, references, trigger on table public.families, public.family_members,
  public.vault_keys, public.provider_logins, public.provider_login_secrets, public.holdings,
  public.holding_values, public.category_values, public.refresh_runs, public.refresh_steps
  from authenticated;
revoke delete on table public.families, public.family_members from authenticated;

revoke all on function public.is_family_member(uuid) from public, anon;
revoke all on function public.is_family_admin(uuid) from public, anon;
revoke all on function public.is_family_invitee(uuid) from public, anon;
revoke all on function public.is_new_family_creator(uuid) from public, anon;
revoke all on function public.is_own_member(uuid) from public, anon;
revoke all on function public.is_member_visible(uuid) from public, anon;
grant execute on function public.is_family_member(uuid) to authenticated;
grant execute on function public.is_family_admin(uuid) to authenticated;
grant execute on function public.is_family_invitee(uuid) to authenticated;
grant execute on function public.is_new_family_creator(uuid) to authenticated;
grant execute on function public.is_own_member(uuid) to authenticated;
grant execute on function public.is_member_visible(uuid) to authenticated;

revoke all on function public.create_family(text, text) from public, anon;
revoke all on function public.claim_placeholder(uuid) from public, anon;
revoke all on function public.save_category_values(uuid, date, jsonb, text) from public, anon;
revoke all on function public.save_holding_values(uuid, date, jsonb, text) from public, anon;
revoke all on function public.family_daily_totals(uuid, uuid[], date, date) from public, anon;
grant execute on function public.create_family(text, text) to authenticated;
grant execute on function public.claim_placeholder(uuid) to authenticated;
grant execute on function public.save_category_values(uuid, date, jsonb, text) to authenticated;
grant execute on function public.save_holding_values(uuid, date, jsonb, text) to authenticated;
grant execute on function public.family_daily_totals(uuid, uuid[], date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Nightly purge of refresh history older than 10 days. It deletes only
-- refresh_runs. Their steps follow by cascade, and a kept step that retried a
-- deleted one gets retry_of null. Values, holdings, logins, secrets, the
-- vault and members are never touched. A run is kept while it or any run that
-- descends from it is younger than the cutoff. Only the cron job (as the
-- tables' owner) calls it. No API role may.
-- ---------------------------------------------------------------------------
create or replace function public.purge_refresh_history(p_keep_days integer default 10)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cutoff timestamptz;
  v_cutoff_date date;
  v_runs integer;
begin
  if p_keep_days is null or p_keep_days < 10 or p_keep_days > 3650 then
    raise exception 'Keep refresh history for 10 to 3650 days.' using errcode = '22023';
  end if;
  v_cutoff := now() - make_interval(days => p_keep_days);
  v_cutoff_date := current_date - p_keep_days;

  with recursive keep as (
    select r.id, r.parent_run_id
    from public.refresh_runs r
    where r.started_at >= v_cutoff or r.record_date >= v_cutoff_date
    union
    select p.id, p.parent_run_id
    from public.refresh_runs p
    join keep k on p.id = k.parent_run_id
  ), gone as (
    delete from public.refresh_runs r
    where r.started_at < v_cutoff and r.record_date < v_cutoff_date
      and not exists (select 1 from keep k where k.id = r.id)
    returning r.id
  )
  select count(*) into v_runs from gone;

  return jsonb_build_object('runs_deleted', v_runs);
end
$$;

revoke all on function public.purge_refresh_history(integer) from public, anon, authenticated, service_role;

-- Nightly at 21:30 UTC (03:00 IST). Scheduling the same name again updates the job.
select cron.schedule('purge-refresh-history', '30 21 * * *', $$select public.purge_refresh_history(10)$$);

commit;

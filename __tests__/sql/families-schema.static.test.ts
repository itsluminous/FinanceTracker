/**
 * Static checks on the families schema (no Postgres server runs here, so the
 * SQL is read as text). They prove the properties the brief's phase 1 SQL
 * checks ask for, at the level of the statements that decide them:
 * membership activation, sign-up linking, who reads family values, who writes
 * them, owner-only tables, grants, setup parity, purge rules and the category
 * list. Running the SQL against a real server is not covered here.
 */
import { CARRY_MIGRATION, HISTORY_MIGRATION, TYPED_ON_MIGRATION, USD_MIGRATION, normalize, splitStatements } from './sql-test-helpers';
import {
  SCHEMA_MIGRATION,
  SETUP_FILE,
  bodyOf,
  categoriesFromTypes,
  firstIndex,
  functionStmt,
  inList,
  raiseMessages,
  readRepoFile,
  statementsOf,
  withoutStrings,
} from './sql-test-helpers';

const stmts = statementsOf(SCHEMA_MIGRATION);
const all = stmts.join(';\n');
const code = withoutStrings(all);

const NEW_TABLES = [
  'families',
  'family_members',
  'vault_keys',
  'provider_logins',
  'provider_login_secrets',
  'holdings',
  'holding_values',
  'category_values',
  'refresh_runs',
  'refresh_steps',
];
const OWNER_ONLY = ['vault_keys', 'provider_logins', 'provider_login_secrets', 'refresh_runs', 'refresh_steps'];
const VALUE_TABLES = ['holdings', 'holding_values', 'category_values'];
const OLD_TABLES = ['user_profiles', 'profiles', 'user_profile_links', 'financial_entries'];
const HELPERS = [
  'is_family_member',
  'is_family_admin',
  'is_family_invitee',
  'is_new_family_creator',
  'is_own_member',
  'is_member_visible',
];
/** Functions that need to read across RLS. Everything else runs as the caller. */
const DEFINER = [
  ...HELPERS,
  'guard_family_write',
  'guard_family_member_insert',
  'guard_family_member_update',
  'link_family_member',
  'check_family_member_counts',
  'link_family_invitations_for_user',
];
const RPCS: Record<string, string> = {
  create_family: 'text,text',
  claim_placeholder: 'uuid',
  save_category_values: 'uuid,date,jsonb,text',
  save_holding_values: 'uuid,date,jsonb,text',
  family_daily_totals: 'uuid,uuid[],date,date',
};

const OWNER_POLICY =
  /for all to authenticated using\(\(select auth\.uid\(\)\) = user_id\) with check\(\(select auth\.uid\(\)\) = user_id\)$/;

const policiesOn = (t: string) => stmts.filter((s) => new RegExp(`^create policy "[^"]*" on public\\.${t} `).test(s));
const functions = stmts.filter((s) => s.startsWith('create or replace function '));
const fnName = (s: string) => (/^create or replace function public\.(\w+)\(/.exec(s) ?? ['', ''])[1];
const fn = (name: string) => functionStmt(stmts, name);
const body = (name: string) => bodyOf(fn(name));

describe('families schema: shape', () => {
  it('runs in one transaction with a version and already-applied check first', () => {
    expect(stmts[0]).toBe('begin');
    expect(stmts[stmts.length - 1]).toBe('commit');
    expect(stmts.filter((s) => /^(begin|commit|rollback|start transaction|end)$/.test(s))).toHaveLength(2);
    expect(stmts[1]).toMatch(/^do \$\$ begin if current_setting\('server_version_num'\)::integer < 150000 then raise exception/);
    expect(stmts[1]).toContain("to_regclass('public.families') is not null");
    expect(stmts[2]).toBe("set local lock_timeout = '10s'");
  });

  it('never drops, truncates or names an old table', () => {
    expect(code).not.toMatch(/\bdrop\b/);
    expect(stmts.filter((s) => /\btruncate\b/.test(withoutStrings(s)) && !s.startsWith('revoke '))).toEqual([]);
    for (const t of OLD_TABLES) expect(code).not.toMatch(new RegExp(`\\bpublic\\.${t}\\b`));
  });

  it('deletes only inside save_category_values (one day of your own) and the purge', () => {
    const owners = stmts.filter((s) => /(?<!on )\bdelete from\b/.test(withoutStrings(s))).map(fnName);
    expect(owners.sort()).toEqual(['purge_refresh_history', 'save_category_values']);
    expect(body('save_category_values')).toContain(
      'delete from public.category_values c where c.member_id = p_member and c.value_date = p_date and c.category = v_key;',
    );
  });

  it.each(NEW_TABLES)('creates %s with row level security on', (t) => {
    expect(firstIndex(stmts, new RegExp(`^create table public\\.${t}\\(`))).toBeGreaterThan(0);
    expect(stmts).toContain(`alter table public.${t} enable row level security`);
  });

  it('keeps every amount in bigint paise, never a float', () => {
    expect(code).not.toMatch(/\b(double precision|real|float\d?|money)\b/);
    const paise = stmts
      .filter((x) => x.startsWith('create table '))
      .flatMap((x) => [...x.matchAll(/[(,](\w+_paise) (\w+)/g)].map((m) => `${m[1]} ${m[2]}`));
    expect(paise).toEqual(['value_paise bigint', 'value_paise bigint']);
    // numeric appears only for holding units.
    const numericCols = stmts
      .filter((s) => s.startsWith('create table '))
      .flatMap((s) => [...s.matchAll(/(\w+) numeric/g)].map((m) => m[1]));
    expect(numericCols).toEqual(['units']);
  });

  it('ties children to parents with owner triggers, not composite foreign keys', () => {
    expect(code).not.toMatch(/foreign key\(\w+,\w+/);
    expect(code).not.toMatch(/references public\.\w+\(\w+,\w+/);
    for (const t of ['provider_logins', 'provider_login_secrets', 'holdings', 'holding_values', 'refresh_runs', 'refresh_steps']) {
      expect(firstIndex(stmts, new RegExp(`^create trigger ${t}_10_owner before insert or update `))).toBeGreaterThan(0);
    }
  });
});

describe('families schema: category list', () => {
  const categories = categoriesFromTypes();

  it('reads 20 categories from lib/types.ts', () => {
    expect(categories).toHaveLength(20);
  });

  it.each(['holdings', 'category_values'])('%s accepts exactly the lib/types.ts categories', (t) => {
    const s = stmts.find((x) => x.startsWith(`create table public.${t}(`)) ?? '';
    expect(inList(s, 'check(category in(')).toEqual(categories);
  });

  it('save_category_values accepts exactly the lib/types.ts categories', () => {
    expect(inList(body('save_category_values'), 'if v_key not in(')).toEqual(categories);
  });
});

describe('families schema: functions', () => {
  it('pins an empty search_path on every function', () => {
    for (const f of functions) expect(f).toMatch(/ set search_path = '' as \$\$/);
  });

  it('runs as the caller except the membership helpers, guards and links', () => {
    const definers = functions.filter((f) => / security definer /.test(f)).map(fnName);
    expect(definers.sort()).toEqual([...DEFINER].sort());
    for (const f of functions.filter((x) => !DEFINER.includes(fnName(x)))) expect(f).toMatch(/ security invoker /);
  });

  it('security definer functions only answer yes or no, or run as triggers', () => {
    for (const f of functions.filter((x) => / security definer /.test(x))) {
      expect(f).toMatch(/\) returns (boolean|trigger) /);
    }
  });

  it.each(HELPERS)('%s is a stable sql helper about the calling user only', (h) => {
    const s = fn(h);
    expect(s).toMatch(/returns boolean language sql stable security definer set search_path = ''/);
    expect(bodyOf(s)).toContain('auth.uid()');
    expect(bodyOf(s)).toMatch(/public\.family(_member)?s\b/);
  });

  it('creates no view (a view would skip row level security)', () => {
    expect(code).not.toMatch(/\bcreate (or replace )?(materialized )?view\b/);
  });

  it('error messages are plain: no semicolon, dash pair, em dash or en dash', () => {
    const msgs = raiseMessages(readRepoFile(SCHEMA_MIGRATION));
    expect(msgs.length).toBeGreaterThan(20);
    for (const m of msgs) expect(m).not.toMatch(/[;\u2013\u2014]|--/);
  });
});

describe('families schema: only the invitee can make a membership active', () => {
  const insertGuard = body('guard_family_member_insert');
  const updateGuard = body('guard_family_member_update');

  it('guards run before the link trigger and on every insert and update', () => {
    expect(stmts).toContain(
      'create trigger family_members_10_guard_insert before insert on public.family_members for each row execute function public.guard_family_member_insert()',
    );
    expect(stmts).toContain(
      'create trigger family_members_10_guard_update before update on public.family_members for each row execute function public.guard_family_member_update()',
    );
    expect(stmts).toContain(
      'create trigger family_members_20_link before insert or update on public.family_members for each row execute function public.link_family_member()',
    );
    // Triggers of one kind fire in name order: guard, then link, then the rest.
    const beforeUpdate = stmts
      .filter((x) => / before (insert or )?update on public\.family_members /.test(x))
      .map((x) => (/^create trigger (\w+) /.exec(x) ?? ['', ''])[1])
      .sort();
    expect(beforeUpdate).toEqual(['family_members_10_guard_update', 'family_members_20_link', 'family_members_30_updated_at']);
    const beforeInsert = stmts
      .filter((x) => / before insert( or update)? on public\.family_members /.test(x))
      .map((x) => (/^create trigger (\w+) /.exec(x) ?? ['', ''])[1])
      .sort();
    expect(beforeInsert).toEqual(['family_members_10_guard_insert', 'family_members_20_link']);
  });

  it('an insert by a signed-in caller is an invitation, a placeholder, or the creator row', () => {
    expect(insertGuard).toContain(
      "if new.user_id is not distinct from auth.uid() then if new.status = 'active' and new.level = 'admin' and public.is_new_family_creator(new.family_id) then return new; end if; raise exception",
    );
    expect(insertGuard).toContain('if new.user_id is not null then raise exception');
    const admin = insertGuard.indexOf('if not public.is_family_admin(new.family_id) then raise exception');
    expect(admin).toBeGreaterThan(insertGuard.indexOf('if new.user_id is not distinct from auth.uid() then'));
    expect(admin).toBeLessThan(insertGuard.indexOf('if new.user_id is not null then raise exception'));
    expect(insertGuard).toContain("if new.status not in('invited','placeholder') then raise exception");
    expect(insertGuard.indexOf('if new.user_id is not null then')).toBeGreaterThan(
      insertGuard.indexOf('if new.user_id is not distinct from auth.uid() then'),
    );
  });

  it('the creator helper only allows the first row of a family the caller made', () => {
    expect(bodyOf(fn('is_new_family_creator'))).toBe(
      ' select exists(select 1 from public.families f where f.id = p_family and f.created_by = auth.uid() and not exists(select 1 from public.family_members m where m.family_id = f.id)); ',
    );
  });

  it('an admin cannot activate someone else (so restore goes back to invited), link another account or move a row', () => {
    expect(updateGuard).toContain(
      "if new.status = 'active' and new.deleted_at is null and not(old.status = 'active' and old.deleted_at is null) and new.user_id is distinct from v_uid then raise exception",
    );
    expect(updateGuard).toContain(
      "if new.user_id is not null and new.user_id is distinct from old.user_id and not(new.user_id = v_uid and old.status = 'placeholder' and new.status = 'active') then raise exception",
    );
    expect(updateGuard).toContain('if new.id <> old.id or new.family_id <> old.family_id');
  });

  it("an admin cannot hand someone else's accepted membership to another person", () => {
    // accepted_user_id marks a row someone accepted, whatever its status now.
    expect(updateGuard).toContain(
      "if not v_own and old.accepted_user_id is not null and(new.user_id is distinct from old.user_id or(not v_same_email and old.invited_email is not null) or new.status not in('active','revoked','invited','declined') or(new.status = 'invited' and old.status not in('invited','revoked','declined')) or(new.status = 'declined' and old.status <> 'declined') or new.deleted_at is distinct from old.deleted_at) then raise exception",
    );
    expect(updateGuard).toContain('v_own := coalesce(old.user_id = v_uid,false);');
    // Nobody with a uid may set it. Only trigger 20 does.
    expect(updateGuard).toContain(
      'if new.accepted_user_id is distinct from old.accepted_user_id then raise exception',
    );
    expect(insertGuard).toContain('or new.accepted_user_id is not null then raise exception');
    const link = body('link_family_member');
    expect(link).toContain("if new.status = 'active' then new.accepted_user_id := new.user_id; end if;");
    // The check runs before the admin branch, so an admin cannot clear it either.
    const check = updateGuard.indexOf('if new.accepted_user_id is distinct from old.accepted_user_id then raise exception');
    expect(check).toBeGreaterThan(updateGuard.indexOf('if v_uid is null then return new; end if;'));
    expect(check).toBeLessThan(updateGuard.indexOf('if public.is_family_admin(old.family_id) then'));
    // Every other mention, by exact text: the three guard reads and nothing else.
    const allowed: Record<string, string[]> = {
      guard_family_member_insert: ['or new.accepted_user_id is not null then'],
      guard_family_member_update: [
        'if new.accepted_user_id is distinct from old.accepted_user_id then',
        'if not v_own and old.accepted_user_id is not null and(',
      ],
    };
    for (const f of functions.filter((x) => fnName(x) !== 'link_family_member')) {
      let rest = bodyOf(f);
      for (const known of allowed[fnName(f)] ?? []) {
        expect(rest).toContain(known);
        rest = rest.replace(known, '');
      }
      expect(rest).not.toContain('accepted_user_id');
    }
  });

  it('restore links back to the accepted account, and only when the row enters invited', () => {
    const link = body('link_family_member');
    expect(link).toContain(
      "if new.status = 'invited' and(tg_op = 'INSERT' or old.status <> 'invited' or new.invited_email is distinct from old.invited_email) then if new.accepted_user_id is not null then new.user_id := new.accepted_user_id; else select u.id into v_user from auth.users u",
    );
    // The only other writes to user_id in the trigger clear it for a placeholder.
    expect([...link.matchAll(/new\.user_id := (\w+(?:\.\w+)?)/g)].map((m) => m[1])).toEqual([
      'null',
      'new.accepted_user_id',
      'v_user',
    ]);
  });

  it('a placeholder is always a plain member, and a deleted account leaves a placeholder', () => {
    const table = stmts.find((x) => x.startsWith('create table public.family_members(')) ?? '';
    expect(table).toContain(
      "constraint family_members_placeholder_shape check(status <> 'placeholder' or(user_id is null and accepted_user_id is null and invited_email is null and level = 'member'))",
    );
    const link = body('link_family_member');
    expect(link).toContain(
      "if(new.status = 'active' and new.user_id is null) or(tg_op = 'UPDATE' and old.accepted_user_id is not null and new.accepted_user_id is null) then new.status := 'placeholder'; end if;",
    );
    expect(link).toContain(
      "if new.status = 'placeholder' then new.user_id := null; new.accepted_user_id := null; new.invited_email := null; new.level := 'member'; end if;",
    );
    expect(table).toContain('accepted_user_id uuid references auth.users(id) on delete set null');
  });

  it('policies on families and family_members are exactly these', () => {
    expect(policiesOn('families')).toEqual([
      'create policy "members and invitees read their family." on public.families for select to authenticated using(public.is_family_member(id) or public.is_family_invitee(id))',
      'create policy "users create a family for themselves." on public.families for insert to authenticated with check(created_by =(select auth.uid()))',
      'create policy "admins rename their family." on public.families for update to authenticated using(public.is_family_admin(id)) with check(public.is_family_admin(id))',
    ]);
    expect(policiesOn('family_members')).toEqual([
      'create policy "members read their family and their own row." on public.family_members for select to authenticated using(public.is_family_member(family_id) or user_id =(select auth.uid()))',
      'create policy "admins add members,creators add themselves." on public.family_members for insert to authenticated with check(public.is_family_admin(family_id) or(user_id =(select auth.uid()) and public.is_new_family_creator(family_id)))',
      "create policy \"admins manage members,people answer for themselves.\" on public.family_members for update to authenticated using(public.is_family_admin(family_id) or user_id =(select auth.uid())) with check(public.is_family_admin(family_id) or user_id =(select auth.uid()) or(user_id is null and status = 'placeholder'))",
    ]);
  });

  it('anyone else changes only their own row: accept, decline or leave', () => {
    const nonAdmin = updateGuard.slice(updateGuard.indexOf('if not v_own or old.deleted_at is not null'));
    expect(nonAdmin).toMatch(/^if not v_own or old\.deleted_at is not null then raise exception/);
    expect(nonAdmin).toContain(
      "if old.status = 'invited' and new.status in('active','declined') and new.user_id = v_uid and v_same_details then return new;",
    );
    expect(nonAdmin).toContain(
      "if old.status = 'active' and new.status = 'placeholder' and new.user_id is null and new.invited_email is null",
    );
    expect(nonAdmin.trim()).toMatch(/raise exception '[^']+' using errcode = '42501'; end$/);
    expect(updateGuard).toContain(
      'v_same_details := new.display_name = old.display_name and new.level = old.level and v_same_email and new.deleted_at is null;',
    );
  });

  it('no function writes an active row for anyone but the caller', () => {
    for (const f of functions) {
      const b = bodyOf(f);
      for (const m of b.matchAll(/update public\.family_members(?: \w+)? set ([^;]*);/g)) {
        if (/status = 'active'/.test(m[1])) expect(m[1]).toMatch(/user_id = v_uid/);
      }
      for (const m of b.matchAll(/insert into public\.family_members\(([^)]*)\) values\(([^;]*);/g)) {
        if (m[2].includes("'active'")) expect(m[2]).toMatch(/v_uid/);
      }
    }
  });

  it('a user is active in one family and a family keeps an admin, checked at commit', () => {
    expect(stmts).toContain(
      'create constraint trigger family_members_counts after insert or update or delete on public.family_members deferrable initially deferred for each row execute function public.check_family_member_counts()',
    );
    const b = body('check_family_member_counts');
    expect(b).toContain('pg_catalog.pg_advisory_xact_lock(');
    expect(b).toContain('perform 1 from public.families f where f.id = old.family_id for update;');
    expect(b).toContain("m.status = 'active' and m.level = 'admin'");
  });
});

describe('families schema: sign-up only links', () => {
  const link = body('link_family_invitations_for_user');

  it('fires on auth.users once an email is confirmed', () => {
    expect(stmts).toContain(
      'create trigger on_auth_user_link_family_invitations after insert or update of email,email_confirmed_at on auth.users for each row when(new.email is not null and new.email_confirmed_at is not null) execute function public.link_family_invitations_for_user()',
    );
  });

  it('only sets user_id on pending, unlinked invitations, never the status', () => {
    expect(link).toBe(
      " begin update public.family_members m set user_id = new.id where m.invited_email = lower(btrim(new.email)) and m.status = 'invited' and m.user_id is null and m.deleted_at is null; return new; end ",
    );
    expect(link).not.toMatch(/status =\s*'active'|set status/);
  });

  it('invite-time linking matches only a confirmed email and keeps the row invited', () => {
    const b = body('link_family_member');
    expect(b).toContain('and u.email_confirmed_at is not null');
    expect(b).toContain("if new.status = 'invited' and(");
    // The only status it ever sets is placeholder, for a deleted account.
    expect([...b.matchAll(/new\.status := '(\w+)'/g)].map((m) => m[1])).toEqual(['placeholder']);
  });
});

describe('families schema: family values', () => {
  it.each(VALUE_TABLES)('%s: only active members of the family read', (t) => {
    const ps = policiesOn(t);
    const selects = ps.filter((p) => / for (select|all) /.test(p));
    expect(selects).toHaveLength(1);
    expect(selects[0]).toMatch(/ for select to authenticated using\(public\.is_member_visible\(member_id\)\)$/);
  });

  it('is_member_visible needs the caller to be an active member of the same family', () => {
    expect(bodyOf(fn('is_member_visible'))).toBe(
      " select exists(select 1 from public.family_members t join public.family_members me on me.family_id = t.family_id where t.id = p_member and t.deleted_at is null and me.user_id = auth.uid() and me.status = 'active' and me.deleted_at is null); ",
    );
  });

  it.each(VALUE_TABLES)('%s: only the member\'s own user writes', (t) => {
    const writes = policiesOn(t).filter((p) => !/ for select /.test(p));
    expect(writes.map((p) => (/ for (\w+) /.exec(p) ?? ['', ''])[1]).sort()).toEqual(['delete', 'insert', 'update']);
    const reserved = t === 'holdings' ? '' : " and source <> 'migrated'";
    for (const p of writes) {
      const using = (/ using\((.*?)\)(?= with check|$)/.exec(p) ?? [])[1];
      const check = (/ with check\((.*)\)$/.exec(p) ?? [])[1];
      expect(using ?? check).toBeDefined();
      if (using !== undefined) expect(using).toBe('public.is_own_member(member_id)');
      if (check !== undefined) expect(check).toBe(`public.is_own_member(member_id)${reserved}`);
    }
  });

  it('is_own_member needs the member row to be the caller\'s own active row', () => {
    expect(bodyOf(fn('is_own_member'))).toBe(
      " select exists(select 1 from public.family_members m where m.id = p_member and m.user_id = auth.uid() and m.status = 'active' and m.deleted_at is null); ",
    );
  });

  it('values cannot be moved to another member', () => {
    expect(body('enforce_category_value_owner')).toContain('if new.member_id <> old.member_id then raise exception');
    expect(body('enforce_holding_value_owner')).toContain(
      'if tg_op = \'UPDATE\' and(new.member_id <> old.member_id or new.holding_id <> old.holding_id) then raise exception',
    );
    expect(body('enforce_holding_owner')).toContain("if tg_op = 'UPDATE' and new.member_id <> old.member_id then raise exception");
  });

  it.each(['save_category_values', 'save_holding_values'])('%s checks the caller owns the member row before any write', (f) => {
    const b = body(f);
    const own = b.indexOf("if p_member is null or not public.is_own_member(p_member) then raise exception");
    expect(own).toBeGreaterThan(0);
    const firstWrite = b.search(/\b(insert into|delete from|update public)\b/);
    expect(firstWrite).toBeGreaterThan(own);
    for (const m of b.matchAll(/insert into public\.\w+\(([^)]*)\) values\(([^)]*)/g)) {
      expect(m[2].split(',')[m[1].split(',').indexOf('member_id')]).toBe('p_member');
    }
  });

  it('family_daily_totals runs as the caller, so row level security decides what it returns', () => {
    const s = fn('family_daily_totals');
    expect(s).toMatch(/returns table\(member_id uuid,value_date date,category text,value_paise bigint\) language plpgsql stable security invoker/);
    expect(bodyOf(s)).toContain('where m.family_id = p_family and m.deleted_at is null');
    for (const t of OWNER_ONLY) expect(bodyOf(s)).not.toContain(`public.${t}`);
  });
});

describe('families schema: owner-only tables', () => {
  it.each(OWNER_ONLY)('%s has exactly one policy, for its owner only', (t) => {
    const ps = policiesOn(t);
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatch(OWNER_POLICY);
  });

  it('no policy or reading function lets an admin or member see them', () => {
    for (const t of OWNER_ONLY) {
      for (const p of policiesOn(t)) expect(p).not.toMatch(/is_family_(admin|member)|is_member_visible/);
    }
    // Definer functions bypass RLS, so none of them may name these tables.
    for (const f of functions.filter((x) => / security definer /.test(x))) {
      const b = bodyOf(f);
      for (const t of OWNER_ONLY) expect(b).not.toMatch(new RegExp(`public\\.${t}\\b`));
    }
  });

  it('stores credentials only as ciphertext and IV, one row per field', () => {
    const s = stmts.find((x) => x.startsWith('create table public.provider_login_secrets(')) ?? '';
    expect(s).toContain('ct bytea not null');
    expect(s).toContain('iv bytea not null check(octet_length(iv) = 12)');
    expect(s).toContain('constraint provider_login_secrets_field_key unique(login_id,field)');
    const logins = stmts.find((x) => x.startsWith('create table public.provider_logins(')) ?? '';
    expect(logins).not.toMatch(/password|username|secret/);
  });
});

describe('families schema: grants', () => {
  it('gives anon nothing and authenticated no TRUNCATE, REFERENCES or TRIGGER', () => {
    const list = NEW_TABLES.map((t) => `public.${t}`).join(',');
    expect(stmts).toContain(`revoke all on table ${list} from anon`);
    expect(stmts).toContain(`revoke truncate,references,trigger on table ${list} from authenticated`);
    expect(code).not.toMatch(/\bgrant\b[^;]*\bto\b[^;]*\b(anon|public)\b/);
  });

  it('never lets the API hard delete a family or a member', () => {
    expect(stmts).toContain('revoke delete on table public.families,public.family_members from authenticated');
    expect(policiesOn('families').concat(policiesOn('family_members')).filter((p) => / for (delete|all) /.test(p))).toEqual([]);
  });

  it.each([...HELPERS.map((h): [string, string] => [h, 'uuid']), ...Object.entries(RPCS)])(
    '%s runs for authenticated only',
    (name, args) => {
      const sig = `public.${name}(${args})`;
      expect(stmts).toContain(`revoke all on function ${sig} from public,anon`);
      expect(stmts).toContain(`grant execute on function ${sig} to authenticated`);
      expect(firstIndex(stmts, new RegExp(`^revoke all on function ${sig.replace(/[()[\]]/g, '\\$&')}`))).toBeGreaterThan(
        firstIndex(stmts, new RegExp(`^create or replace function public\\.${name}\\(`)),
      );
    },
  );
});

describe('families schema: setup parity', () => {
  it('DB_Setup.sql holds the same statements, without the pre-flight checks', () => {
    const setup = statementsOf(SETUP_FILE);
    // The carry-forward migration replaces three functions, and the US stocks
    // migration replaces save_holding_values again. DB_Setup.sql holds the
    // latest bodies in the original place.
    const fnName = (s: string) => s.match(/^create or replace function public\.(\w+)\(/)?.[1] ?? '';
    const replacements = (file: string) =>
      statementsOf(file)
        .filter((s) => s.startsWith('create or replace function '))
        .map((s) => [fnName(s), s] as [string, string]);
    const carried = new Map(replacements(CARRY_MIGRATION));
    expect([...carried.keys()].sort()).toEqual(['family_daily_totals', 'save_category_values', 'save_holding_values']);
    const usd = replacements(USD_MIGRATION);
    expect(usd.map(([n]) => n)).toEqual(['save_holding_values']);
    for (const [n, s] of usd) carried.set(n, s);
    const typedOn = replacements(TYPED_ON_MIGRATION);
    expect(typedOn.map(([n]) => n)).toEqual(['save_holding_values']);
    for (const [n, s] of typedOn) carried.set(n, s);
    // The two US stocks migrations run their alter table statements inside a
    // DO block. DB_Setup.sql holds them right after holding_values is created.
    // The typed-on fill is an update for existing rows, so it is not there.
    const altersOf = (file: string) =>
      statementsOf(file)
        .filter((s) => s.startsWith('do $$'))
        .flatMap((s) => splitStatements(bodyOf(s)).map(normalize))
        .filter((s) => s.startsWith('alter table public.holding_values'));
    const usdAlters = [...altersOf(USD_MIGRATION), ...altersOf(TYPED_ON_MIGRATION)];
    expect(usdAlters).toHaveLength(4);
    const body = stmts
      .filter((s) => !/^(begin|commit)$/.test(s) && !s.startsWith('do $$') && !s.startsWith('set local '))
      .map((s) => carried.get(fnName(s)) ?? s)
      .flatMap((s) => (/^create table public\.holding_values\b/.test(s) ? [s, ...usdAlters] : [s]));
    expect(setup[0]).toBe('begin');
    expect(setup[setup.length - 1]).toBe('commit');
    expect(setup.slice(1, -1)).toEqual(body);
  });
});

// ---- purge -----------------------------------------------------------------

interface Fk {
  child: string;
  parent: string;
  action: string;
}

/** Every foreign key in the given normalized statements (child table, parent table, ON DELETE action). */
function foreignKeys(list: string[]): Fk[] {
  const out: Fk[] = [];
  for (const st of list) {
    const owner = st.match(/^(?:create table|alter table)(?: if not exists| only)? (?:public\.)?(\w+)/)?.[1];
    if (!owner) continue;
    const re =
      /references (?:(\w+)\.)?(\w+)(?:\([^)]*\))?(?: match \w+)?(?: on update (?:cascade|set null|restrict|no action|set default))?(?: on delete (cascade|set null(?:\([^)]*\))?|restrict|no action|set default))?/g;
    for (const m of st.matchAll(re)) {
      const schema = m[1] && m[1] !== 'public' ? `${m[1]}.` : '';
      out.push({ child: owner, parent: `${schema}${m[2]}`, action: m[3] ?? 'no action' });
    }
  }
  return out;
}

/** Tables whose rows a delete on `start` can delete (cascade) or rewrite (set null). */
function deleteReach(fks: Fk[], start: string[]): { deleted: Set<string>; updated: Set<string> } {
  const deleted = new Set(start);
  const updated = new Set<string>();
  const queue = [...start];
  while (queue.length) {
    const t = queue.shift() as string;
    for (const fk of fks.filter((f) => f.parent === t)) {
      if (fk.action === 'cascade' && !deleted.has(fk.child)) {
        deleted.add(fk.child);
        queue.push(fk.child);
      } else if (fk.action.startsWith('set ')) {
        updated.add(fk.child);
      }
    }
  }
  return { deleted, updated };
}

describe('families schema: purge of refresh history', () => {
  const purge = fn('purge_refresh_history');
  const purgeBody = bodyOf(purge);

  it('runs as the caller and keeps at least 10 days', () => {
    expect(purge).toMatch(/^create or replace function public\.purge_refresh_history\(p_keep_days integer default 10\) returns jsonb language plpgsql security invoker set search_path = ''/);
    expect(purgeBody).toContain('if p_keep_days is null or p_keep_days < 10 or p_keep_days > 3650 then raise exception');
  });

  it('deletes only refresh_runs, and keeps every parent of a run it keeps', () => {
    const targets = [...withoutStrings(purgeBody).matchAll(/(?<!on )\bdelete from ([^\s(;,]+)/g)].map((m) => m[1]);
    expect(targets).toEqual(['public.refresh_runs']);
    expect(purgeBody).toContain('with recursive keep as(');
    expect(purgeBody).toContain('join keep k on p.id = k.parent_run_id');
    expect(purgeBody).toContain('where r.started_at < v_cutoff and r.record_date < v_cutoff_date and not exists(select 1 from keep k where k.id = r.id)');
  });

  it('never names a value, holding, login, vault or member table', () => {
    for (const t of ['category_values', 'holding_values', 'holdings', 'provider_logins', 'provider_login_secrets', 'vault_keys', 'family_members', 'families']) {
      expect(purgeBody).not.toMatch(new RegExp(`public\\.${t}\\b`));
    }
  });

  it('a refresh_runs delete reaches only refresh history through foreign keys', () => {
    const fks = foreignKeys([...stmts, ...statementsOf(HISTORY_MIGRATION)]);
    const reach = deleteReach(fks, ['refresh_runs']);
    expect([...reach.deleted].sort()).toEqual(['refresh_runs', 'refresh_steps']);
    expect([...reach.updated].sort()).toEqual(['refresh_steps']);
    // No trigger runs on a delete from either table.
    const onDelete = stmts.filter((x) => /^create (constraint )?trigger /.test(x) && / on public\.refresh_(runs|steps) /.test(x) && /\bdelete\b/.test(x));
    expect(onDelete).toEqual([]);
  });

  it('the foreign-key reader sees an on delete after an on update clause', () => {
    const fks = foreignKeys(['create table public.x(id uuid,r uuid references public.refresh_runs(id) on update cascade on delete cascade)']);
    expect(fks).toEqual([{ child: 'x', parent: 'refresh_runs', action: 'cascade' }]);
  });

  it('no API role may run it, and the nightly job keeps 10 days', () => {
    expect(stmts).toContain('revoke all on function public.purge_refresh_history(integer) from public,anon,authenticated,service_role');
    expect(code).not.toMatch(/grant [^;]*purge_refresh_history/);
    expect(stmts).toContain(
      "select cron.schedule('purge-refresh-history','30 21 * * *',$$select public.purge_refresh_history(10)$$)",
    );
    expect(firstIndex(stmts, /^create extension if not exists pg_cron with schema pg_catalog$/)).toBeGreaterThan(0);
  });
});

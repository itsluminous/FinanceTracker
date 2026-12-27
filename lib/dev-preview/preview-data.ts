/**
 * DEV AND TEST ONLY. Made-up families for the dev preview and tests. Every
 * name, email and amount here is invented.
 */
import type { FakeState } from '@/lib/dev-preview/fake-supabase';

export const PREVIEW_PASSWORD = 'preview-pass';

const NOW = '2026-12-13T09:00:00.000Z';
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;

export const PREVIEW_IDS = {
  asha: id(1),
  ravi: id(2),
  kabir: id(3),
  dev: id(4),
  priya: id(5),
  sharma: id(11),
  iyer: id(12),
  ashaMember: id(21),
  raviMember: id(22),
  meeraPlaceholder: id(23),
  kabirInvite: id(24),
  nehaInvite: id(25),
  priyaMember: id(26),
  kabirIyerInvite: id(27),
  raviIyerInvite: id(28),
  leela: id(6),
  zoya: id(7),
  rao: id(13),
  leelaMember: id(29),
  arjunRevoked: id(30),
  zoyaDeclined: id(40),
  kiran: id(8),
  menon: id(14),
  kiranMember: id(41),
  kiranPlaceholder: id(42),
} as const;

/** The accounts a person can sign in with in the preview, and what each one shows. */
export const PREVIEW_ACCOUNTS = [
  { email: 'kabir@example.com', shows: 'Two invitations, no family yet' },
  { email: 'dev@example.com', shows: 'No family and no invitations' },
  { email: 'ravi@example.com', shows: 'In a family, with one more invitation' },
  { email: 'asha@example.com', shows: 'Admin of a family' },
  { email: 'neha@example.com', shows: 'No account yet. Sign up to see an invitation' },
  { email: 'leela@example.com', shows: 'Admin of a family with no saved values yet' },
  { email: 'kiran@example.com', shows: 'Admin after the history migration: an empty own row, and their old history in a placeholder' },
] as const;

function member(
  memberId: string,
  familyId: string,
  fields: Partial<FakeState['family_members'][number]>,
): FakeState['family_members'][number] {
  return {
    id: memberId,
    family_id: familyId,
    invited_email: null,
    user_id: null,
    accepted_user_id: null,
    display_name: 'Member',
    level: 'member',
    status: 'invited',
    legacy_profile_id: null,
    created_at: NOW,
    updated_at: NOW,
    deleted_at: null,
    ...fields,
  };
}

type ValueRowSeed = FakeState['category_values'][number];

/** Day n of a simple repeatable sequence, between -1 and 1. Keeps the made-up history the same on every run. */
function wobble(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

/**
 * Made-up history for the preview: a saved day each month for three years
 * (and each week for the last year for Asha, so the Day-wise list has more
 * than one page of days), growing slowly with a little noise. Amounts are
 * in paise.
 */
function previewHistory(): ValueRowSeed[] {
  const P = PREVIEW_IDS;
  const plans: { member: string; weekly: boolean; start: Record<string, number> }[] = [
    {
      member: P.ashaMember,
      weekly: true,
      start: { equity_mutual_funds: 18_00_000, direct_equity: 9_50_000, fixed_deposits: 6_00_000, epf: 7_20_000, bank_balance: 1_40_000, gold_etfs_funds: 2_10_000, nps: 3_30_000 },
    },
    { member: P.raviMember, weekly: false, start: { ppf: 8_40_000, us_stocks: 5_60_000, bank_balance: 90_000, debt_mutual_funds: 4_80_000 } },
    { member: P.meeraPlaceholder, weekly: false, start: { fixed_deposits: 7_50_000, bonds: 2_00_000, real_estate: 12_00_000 } },
  ];
  const rows: ValueRowSeed[] = [];
  let n = 0x100000;
  const end = new Date(Date.UTC(2026, 11, 1));
  const dates: string[] = [];
  for (let m = 35; m >= 0; m -= 1) {
    const d = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - m, 1));
    dates.push(d.toISOString().slice(0, 10));
  }
  const weekly: string[] = [];
  for (let w = 52; w >= 0; w -= 1) {
    const d = new Date(Date.UTC(2026, 11, 12) - w * 7 * 86_400_000);
    weekly.push(d.toISOString().slice(0, 10));
  }
  for (const plan of plans) {
    const days = [...new Set([...dates, ...(plan.weekly ? weekly : [])])].sort();
    days.forEach((date, step) => {
      const months = (Date.parse(date) - Date.parse(dates[0])) / (30.44 * 86_400_000);
      for (const [category, rupees] of Object.entries(plan.start)) {
        const growth = 1 + months * 0.009 + wobble(step * 7 + category.length) * 0.02;
        const paise = Math.round(rupees * growth) * 100;
        n += 1;
        rows.push({
          id: id(n),
          member_id: plan.member,
          value_date: date,
          category: category as ValueRowSeed['category'],
          value_paise: paise,
          source: date < '2026-01-01' ? 'migrated' : 'manual',
          created_at: NOW,
          updated_at: NOW,
        });
      }
    });
  }
  return rows;
}

/**
 * The made-up state. With history, it adds three years of values, a removed
 * member, a declined invitation and a family with no values (Leela), so the
 * dev preview can show every screen. With typed as well, Asha has accounts
 * she types in by hand. Tests use the plain seed.
 */
export function previewSeed(options: { history?: boolean; typed?: boolean; oldRate?: boolean; logins?: boolean } = {}): FakeState {
  const base = plainSeed();
  if (!options.history) return base;
  const P = PREVIEW_IDS;
  const user = (userId: string, email: string) => ({ id: userId, email, password: PREVIEW_PASSWORD, confirmed: true });
  base.users.push(user(P.leela, 'leela@example.com'), user(P.zoya, 'zoya@example.com'), user(P.kiran, 'kiran@example.com'));
  base.families.push(
    { id: P.rao, name: 'The Rao family', created_by: P.leela, created_at: NOW, updated_at: NOW },
    // As the history migration leaves it: the old admin gets a new, empty row,
    // and their own old profile is a placeholder that holds the history.
    { id: P.menon, name: 'Family', created_by: P.kiran, created_at: NOW, updated_at: NOW },
  );
  base.family_members.push(
    member(P.arjunRevoked, P.sharma, { display_name: 'Arjun', invited_email: 'arjun@example.com', status: 'revoked' }),
    member(P.zoyaDeclined, P.sharma, { display_name: 'Zoya', invited_email: 'zoya@example.com', user_id: P.zoya, accepted_user_id: null, status: 'declined' }),
    member(P.leelaMember, P.rao, {
      display_name: 'Leela',
      invited_email: 'leela@example.com',
      user_id: P.leela,
      accepted_user_id: P.leela,
      level: 'admin',
      status: 'active',
    }),
    member(P.kiranMember, P.menon, {
      display_name: 'kiran',
      invited_email: 'kiran@example.com',
      user_id: P.kiran,
      accepted_user_id: P.kiran,
      level: 'admin',
      status: 'active',
    }),
    member(P.kiranPlaceholder, P.menon, { display_name: 'Kiran Menon', status: 'placeholder', legacy_profile_id: id(43) }),
  );
  // The history replaces the few sample values of the plain seed.
  const sharmaMembers = new Set<string>([P.ashaMember, P.raviMember, P.meeraPlaceholder]);
  base.category_values = [...base.category_values.filter((v) => !sharmaMembers.has(v.member_id)), ...previewHistory()];
  for (const [n, date, category, paise] of [
    [44, '2026-10-01', 'bank_balance', 41_000_00],
    [45, '2026-10-01', 'ppf', 3_10_000_00],
    [46, '2026-11-01', 'bank_balance', 43_500_00],
    [47, '2026-11-01', 'ppf', 3_12_000_00],
  ] as const) {
    base.category_values.push({ id: id(n), member_id: P.kiranPlaceholder, value_date: date, category, value_paise: paise, source: 'migrated', created_at: NOW, updated_at: NOW });
  }
  const refreshed = previewRefresh();
  const typed = options.typed ? previewTyped(options.oldRate === true) : { holdings: [], holding_values: [] };
  base.holdings = [...(refreshed.holdings ?? []), ...(typed.holdings ?? [])];
  base.holding_values = [...(refreshed.holding_values ?? []), ...(typed.holding_values ?? [])];
  if (options.logins) {
    const logins = previewLogins();
    base.provider_logins = logins.provider_logins;
    base.provider_login_secrets = logins.provider_login_secrets;
    base.holdings.push(...(logins.holdings ?? []));
  }
  return base;
}

/** Ids of the provider logins previewLogins seeds for Asha. */
export const PREVIEW_LOGIN_IDS = {
  hdfc: id(0x400001),
  pnb: id(0x400002),
  tataAia: id(0x400003),
  groww: id(0x400004),
  kotak: id(0x400005),
} as const;

/**
 * Provider logins for Asha, for Settings > Accounts: an HDFC login that reads many accounts, a
 * PNB login paused after a made-up security prompt, a Tata AIA login with its date of birth not
 * saved, a Groww login that has read nothing yet and a Kotak login whose reader is not built.
 * The saved fields hold no real ciphertext: Settings only asks which fields are saved. Every
 * label and ref is made up.
 */
export function previewLogins(): Pick<FakeState, 'provider_logins' | 'provider_login_secrets' | 'holdings'> {
  const P = PREVIEW_IDS;
  const L = PREVIEW_LOGIN_IDS;
  const login = (loginId: string, provider: string, label: string, mode: string, extra: Record<string, unknown> = {}) => ({
    id: loginId,
    user_id: P.asha,
    member_id: P.ashaMember,
    provider,
    label,
    login_mode: mode,
    login_mode_cap: null,
    login_cap_reason: null,
    login_cap_set_at: null,
    login_cap_blocked_until: null,
    sort_order: 0,
    created_at: NOW,
    ...extra,
  });
  let n = 0x410000;
  const secret = (loginId: string, field: string) => {
    n += 1;
    return { id: id(n), user_id: P.asha, login_id: loginId, field, ct: `\\x${'ab'.repeat(32)}`, iv: `\\x${n.toString(16).padStart(24, '0')}`, created_at: NOW, updated_at: NOW };
  };
  const hdfcReads = [
    ['bank_balance', 'savings', 'HDFC Bank savings', 'hdfc.sb-preview-0001'],
    ['bank_balance', 'savings', 'HDFC Bank salary', 'hdfc.sb-preview-0002'],
    ['fixed_deposits', 'fixed_deposit', 'HDFC Bank fixed deposit', 'hdfc.fd-preview-0003'],
    ['fixed_deposits', 'fixed_deposit', 'HDFC Bank fixed deposit', 'hdfc.fd-preview-0004'],
    ['fixed_deposits', 'fixed_deposit', 'HDFC Bank fixed deposit', 'hdfc.fd-preview-0005'],
    ['fixed_deposits', 'fixed_deposit', 'HDFC Bank fixed deposit', 'hdfc.fd-preview-0006'],
  ] as const;
  return {
    provider_logins: [
      login(L.hdfc, 'hdfc', 'Savings', 'autofill'),
      login(L.pnb, 'pnb', 'Joint account', 'autofill', {
        login_mode_cap: 'user_types',
        login_cap_reason: 'security_prompt',
        login_cap_set_at: '2026-12-20T09:00:00.000Z',
        login_cap_blocked_until: '2026-12-27T09:00:00.000Z',
      }),
      login(L.tataAia, 'tata_aia', 'Policy', 'user_types'),
      login(L.groww, 'groww', 'Investments', 'autofill'),
      login(L.kotak, 'kotak', 'Salary', 'user_types'),
    ],
    provider_login_secrets: [
      secret(L.hdfc, 'username'),
      secret(L.hdfc, 'password'),
      secret(L.pnb, 'username'),
      secret(L.pnb, 'password'),
      secret(L.tataAia, 'username'),
      secret(L.groww, 'username'),
      secret(L.groww, 'login_password'),
      secret(L.groww, 'password'),
      secret(L.kotak, 'username'),
      secret(L.kotak, 'password'),
    ],
    holdings: hdfcReads.map(([category, kind, label, ref], i) => ({
      id: id(0x420001 + i),
      member_id: P.ashaMember,
      category,
      kind,
      label,
      ref,
      provider_login_id: L.hdfc,
      created_at: NOW,
    })),
  };
}

/** The RPCs the preview's fail switches break: the home totals, and saving values. */
export function previewFailRpc(knobs: { totals: boolean; save?: boolean; rate?: boolean }): string[] {
  return [
    ...(knobs.totals ? ['family_daily_totals'] : []),
    ...(knobs.save ? ['save_category_values', 'save_holding_values'] : []),
    // Not an RPC: lib/dev-preview/fake-rate-source.ts reads it to fail the USD to INR rate.
    ...(knobs.rate ? ['fx_rate'] : []),
  ];
}

/** The newest day with a balance refresh in the preview. */
export const PREVIEW_REFRESH_DATE = '2026-12-12';

/**
 * Asha's bank accounts and fixed deposit, filled in by a balance refresh on
 * her newest day. On that day these categories count the refresh, so the
 * Day-wise page shows them as not editable.
 */
function previewRefresh(): Pick<FakeState, 'holdings' | 'holding_values'> {
  const P = PREVIEW_IDS;
  const accounts = [
    { n: 0x200001, category: 'bank_balance', kind: 'savings', label: 'HDFC savings', paise: 2_85_410_40 },
    { n: 0x200002, category: 'bank_balance', kind: 'savings', label: 'PNB savings', paise: 1_27_450_00 },
    { n: 0x200003, category: 'fixed_deposits', kind: 'fixed_deposit', label: 'HDFC fixed deposit', paise: 6_00_000_00 },
  ] as const;
  return {
    holdings: accounts.map((a) => ({
      id: id(a.n),
      member_id: P.ashaMember,
      category: a.category,
      kind: a.kind,
      label: a.label,
      created_at: NOW,
    })),
    holding_values: accounts.map((a) => ({
      id: id(a.n + 0x100),
      holding_id: id(a.n),
      member_id: P.ashaMember,
      value_date: PREVIEW_REFRESH_DATE,
      value_paise: a.paise,
      source: 'refresh' as const,
      created_at: NOW,
      updated_at: NOW,
    })),
  };
}

/**
 * Made-up USD to INR rates for the preview, one per working day like the ECB: a Saturday or a
 * Sunday gets the Friday before. Null before the ECB series began.
 */
export function previewRateOn(day: string): { rateMicros: number; rateDate: string; source: 'ecb' } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < '1999-01-04') return null;
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  const dayNumber = Math.floor(d.getTime() / 86_400_000);
  return { rateMicros: 92_000_000 + ((dayNumber * 37) % 60) * 10_000, rateDate: d.toISOString().slice(0, 10), source: 'ecb' };
}

/**
 * Accounts Asha types in by hand, for providers the app cannot read yet. Two are a week old or
 * more, so Refresh balances asks for them. They sit on days the history already has. The US
 * stocks one is typed in dollars: $1,562.50 at a made-up ₹92.80 is ₹1,45,000. With oldRate its
 * value and rate are from August, so Home finds the rate more than three months old.
 */
function previewTyped(oldRate = false): Pick<FakeState, 'holdings' | 'holding_values'> {
  const P = PREVIEW_IDS;
  const usdDate = oldRate ? '2026-08-14' : '2026-11-28';
  const usd = { usd_cents: 1_562_50, fx_rate_micros: 92_800_000, fx_rate_date: oldRate ? '2026-08-14' : '2026-11-27', usd_typed_on: usdDate };
  const accounts = [
    { n: 0x300001, category: 'ppf', ref: 'sbi.t00a1b2c3', label: 'PPF', date: '2026-12-05', paise: 3_10_000_00, usd: null },
    { n: 0x300002, category: 'us_stocks', ref: 'vested.t00d4e5f6', label: 'US stocks', date: usdDate, paise: 1_45_000_00, usd },
    { n: 0x300003, category: 'bank_balance', ref: 'kotak.t0a7b8c9d', label: 'Salary', date: PREVIEW_REFRESH_DATE, paise: 62_000_00, usd: null },
  ] as const;
  return {
    holdings: accounts.map((a) => ({ id: id(a.n), member_id: P.ashaMember, category: a.category, kind: 'typed', label: a.label, ref: a.ref, provider_login_id: null, created_at: NOW })),
    holding_values: accounts.map((a) => ({
      id: id(a.n + 0x100),
      holding_id: id(a.n),
      member_id: P.ashaMember,
      value_date: a.date,
      value_paise: a.paise,
      ...(a.usd ?? {}),
      source: 'manual' as const,
      created_at: NOW,
      updated_at: NOW,
    })),
  };
}

function plainSeed(): FakeState {
  const P = PREVIEW_IDS;
  const user = (userId: string, email: string) => ({ id: userId, email, password: PREVIEW_PASSWORD, confirmed: true });
  const active = (userId: string, email: string, level: 'admin' | 'member') => ({
    invited_email: email,
    user_id: userId,
    accepted_user_id: userId,
    level,
    status: 'active' as const,
  });
  return {
    seq: 1000,
    offline: false,
    sessionUserId: null,
    users: [
      user(P.asha, 'asha@example.com'),
      user(P.ravi, 'ravi@example.com'),
      user(P.kabir, 'kabir@example.com'),
      user(P.dev, 'dev@example.com'),
      user(P.priya, 'priya@example.com'),
    ],
    families: [
      { id: P.sharma, name: 'The Sharma family', created_by: P.asha, created_at: NOW, updated_at: NOW },
      { id: P.iyer, name: 'The Iyer family', created_by: P.priya, created_at: NOW, updated_at: NOW },
    ],
    family_members: [
      member(P.ashaMember, P.sharma, { display_name: 'Asha', ...active(P.asha, 'asha@example.com', 'admin') }),
      member(P.raviMember, P.sharma, { display_name: 'Ravi', ...active(P.ravi, 'ravi@example.com', 'member') }),
      member(P.meeraPlaceholder, P.sharma, { display_name: 'Meera', status: 'placeholder' }),
      member(P.kabirInvite, P.sharma, { display_name: 'Kabir', invited_email: 'kabir@example.com', user_id: P.kabir }),
      member(P.nehaInvite, P.sharma, { display_name: 'Neha', invited_email: 'neha@example.com' }),
      member(P.priyaMember, P.iyer, { display_name: 'Priya', ...active(P.priya, 'priya@example.com', 'admin') }),
      member(P.kabirIyerInvite, P.iyer, { display_name: 'Kabir I.', invited_email: 'kabir@example.com', user_id: P.kabir }),
      member(P.raviIyerInvite, P.iyer, { display_name: 'Ravi', invited_email: 'ravi@example.com', user_id: P.ravi }),
    ],
    category_values: [
      { id: id(31), member_id: P.ashaMember, value_date: '2026-12-01', category: 'bank_balance', value_paise: 12_345_00, source: 'manual', created_at: NOW, updated_at: NOW },
      { id: id(32), member_id: P.ashaMember, value_date: '2026-12-01', category: 'equity_mutual_funds', value_paise: 50_000_00, source: 'manual', created_at: NOW, updated_at: NOW },
      { id: id(33), member_id: P.raviMember, value_date: '2026-12-01', category: 'ppf', value_paise: 20_000_00, source: 'migrated', created_at: NOW, updated_at: NOW },
      { id: id(34), member_id: P.meeraPlaceholder, value_date: '2026-11-01', category: 'fixed_deposits', value_paise: 7_500_00, source: 'migrated', created_at: NOW, updated_at: NOW },
      { id: id(35), member_id: P.priyaMember, value_date: '2026-12-01', category: 'bank_balance', value_paise: 99_00, source: 'manual', created_at: NOW, updated_at: NOW },
    ],
  };
}

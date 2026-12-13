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
} as const;

/** The accounts a person can sign in with in the preview, and what each one shows. */
export const PREVIEW_ACCOUNTS = [
  { email: 'kabir@example.com', shows: 'Two invitations, no family yet' },
  { email: 'dev@example.com', shows: 'No family and no invitations' },
  { email: 'ravi@example.com', shows: 'In a family, with one more invitation' },
  { email: 'asha@example.com', shows: 'Admin of a family' },
  { email: 'neha@example.com', shows: 'No account yet. Sign up to see an invitation' },
  { email: 'leela@example.com', shows: 'Admin of a family with no saved values yet' },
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
 * (and each week for the last three months for Asha), growing slowly with a
 * little noise. Amounts are in paise.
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
  for (let w = 12; w >= 0; w -= 1) {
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
 * dev preview can show every screen. Tests use the plain seed.
 */
export function previewSeed(options: { history?: boolean } = {}): FakeState {
  const base = plainSeed();
  if (!options.history) return base;
  const P = PREVIEW_IDS;
  const user = (userId: string, email: string) => ({ id: userId, email, password: PREVIEW_PASSWORD, confirmed: true });
  base.users.push(user(P.leela, 'leela@example.com'), user(P.zoya, 'zoya@example.com'));
  base.families.push({ id: P.rao, name: 'The Rao family', created_by: P.leela, created_at: NOW, updated_at: NOW });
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
  );
  // The history replaces the few sample values of the plain seed.
  const sharmaMembers = new Set<string>([P.ashaMember, P.raviMember, P.meeraPlaceholder]);
  base.category_values = [...base.category_values.filter((v) => !sharmaMembers.has(v.member_id)), ...previewHistory()];
  return base;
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

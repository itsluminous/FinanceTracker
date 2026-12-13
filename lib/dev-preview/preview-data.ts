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
} as const;

/** The accounts a person can sign in with in the preview, and what each one shows. */
export const PREVIEW_ACCOUNTS = [
  { email: 'kabir@example.com', shows: 'Two invitations, no family yet' },
  { email: 'dev@example.com', shows: 'No family and no invitations' },
  { email: 'ravi@example.com', shows: 'In a family, with one more invitation' },
  { email: 'asha@example.com', shows: 'Admin of a family' },
  { email: 'neha@example.com', shows: 'No account yet. Sign up to see an invitation' },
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

export function previewSeed(): FakeState {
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

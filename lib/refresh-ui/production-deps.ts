import { listRefreshLogins, ownMemberId } from '@/lib/db/refresh';
import { appRefreshLogStore } from '@/lib/diagnostics/store';
import type { Db } from '@/lib/db/types';
import { providerById } from '@/lib/providers/registry';
import { systemClock, type LoginTarget, type ResultSink, type TargetKind } from '@/lib/refresh';
import { refreshAdapters } from '@/lib/refresh/adapters';
import type { GetUnlockedVault, RefreshDeps, RefreshPlatform } from './deps';
import { defaultRefreshPlatform } from './android-platform';
import { appPolicyStore } from './app-policy-store';
import type { PolicyStore } from './local-policy-store';
import { SupabaseResultSink } from './supabase-sink';
import { SupabaseRefreshStore } from './supabase-store';

/**
 * The signed-in user's own logins as engine targets, in Settings order: only those whose provider
 * has a reader (registry reader 'ported') and that read for the caller's own member. Nothing is
 * asked about whose values to refresh: it is always the signed-in person's. The label is the one
 * from Settings, the provider id is the registry's; no secret is selected.
 */
export async function loadLoginTargets(client: Db, userId: string, ownMember: string | null): Promise<LoginTarget[]> {
  if (!ownMember) return [];
  const logins = await listRefreshLogins(client, userId);
  return logins
    .filter((l) => l.memberId === ownMember && providerById(l.provider)?.reader === 'ported')
    .map((l) => ({ id: l.id, provider: l.provider, label: l.label, loginMode: l.loginMode, memberId: l.memberId }));
}

/**
 * A v4 uuid. The tables take only uuids, and the engine's fallback id (used
 * when crypto.randomUUID is missing, as on older Android WebViews) is not one.
 */
export function uuidV4(): string {
  const c = globalThis.crypto;
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const b = c.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** No vault given: every run that needs a saved login counts as locked and does not start. */
export const lockedVault: GetUnlockedVault = async () => null;

export function productionRefreshDeps(o: {
  client: Db;
  /** The signed-in user; the refresh runs only their own logins and saves only their own member. */
  userId: string;
  /** The caller's own active member id (null: no family yet, nothing to refresh). Omitted: read when the logins load. */
  ownMember?: string | null;
  /** Omitted: the platform of where the app runs (Android app, or null in a browser). */
  platform?: RefreshPlatform | null;
  /** The vault for the run's fills (vault-resolver.ts). Omitted: every fill counts as locked. */
  getUnlockedVault?: GetUnlockedVault;
  /** Overrides the Supabase sink (tests and the dev preview). */
  sink?: ResultSink;
  /** Called after each target is stored, so the home page can reload. */
  onSaved?: () => void;
  /** Per-login policies; defaults to the app's shared store (provider_logins caps). */
  policies?: PolicyStore;
}): RefreshDeps {
  const platform = o.platform === undefined ? defaultRefreshPlatform() : o.platform;
  const providerOf = new Map<string, string>();
  const targetsOf = (loginId: string): readonly TargetKind[] => {
    const provider = providerOf.get(loginId);
    return refreshAdapters().find((a) => a.provider === provider)?.targets ?? [];
  };
  return {
    platform,
    store: new SupabaseRefreshStore({
      client: o.client,
      device: platform?.device ?? 'Web app',
      policies: o.policies ?? appPolicyStore(o.client),
      targetsOf,
    }),
    sink: o.sink ?? new SupabaseResultSink({ client: o.client, userId: o.userId, onSaved: o.onSaved }),
    loadLogins: async () => {
      const own = o.ownMember === undefined ? await ownMemberId(o.client, o.userId) : o.ownMember;
      const logins = await loadLoginTargets(o.client, o.userId, own);
      for (const l of logins) providerOf.set(l.id, l.provider);
      return logins;
    },
    getUnlockedVault: o.getUnlockedVault ?? lockedVault,
    clock: systemClock,
    newId: uuidV4,
    // The log of a run that did not finish stays on this device, bound to this user.
    refreshLogs: platform ? appRefreshLogStore(o.userId) : null,
  };
}

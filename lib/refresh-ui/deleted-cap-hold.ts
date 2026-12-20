import { getLoginPolicy as getBankLoginPolicy } from '@/lib/db/refresh';
import type { Db } from '@/lib/db/types';
import { COOL_OFF_MS, type LoginPolicy } from '@/lib/refresh';
import { fromDbPolicy } from './db-policy-store';
import { browserStorage, type KeyValueStorage, type PolicyStore } from './local-policy-store';

/**
 * A login capped at typing after a bank's security prompt keeps its cap on its own row. Deleting
 * the login (or resetting the vault, which deletes every login) removes the row, so a login added
 * again for the same bank would start at filling inside the cool-off. This keeps on the device, per
 * user and per provider, the cool-off end and prompt time of a capped login deleted here. A new
 * login of that provider is inserted with the cap on its own row (the database restarts a 7-day
 * cool-off), so the engine, Settings and the vault resolver all see it.
 *
 * Not covered, recorded in code-review.md (R5-S7): another device, cleared site data, and a device
 * clock set ahead (the hold ends by the device clock, the database cool-off by the database's).
 * The record holds a provider id and two times: no secret, no amount.
 */
export const DELETED_CAP_KEY = 'pf.refresh.deletedCapHold.v1';
/** A record the app could not read holds every provider ("*") for one cool-off: it fails closed. */
const ANY = '*';
/** The database refuses a cool-off more than 30 days ahead; a later end is not one the app wrote. */
const MAX_AHEAD_MS = 30 * 24 * 3600_000;

export interface CapHold {
  until: number;
  /** Null only for the "*" hold of an unreadable record: the login then starts at typing, uncapped. */
  promptAt: number | null;
}
type Holds = Record<string, CapHold>;

const keyFor = (userId: string) => `${DELETED_CAP_KEY}:${userId}`;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** The holds still running, or null when a record is there but is not one the app wrote. */
function parse(raw: string | null, now: number): Holds | null {
  if (raw === null) return {};
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const out: Holds = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      const h = v as Partial<CapHold> | null;
      if (!h || typeof h !== 'object' || !isTime(h.until) || h.until > now + MAX_AHEAD_MS) return null;
      if (!(h.promptAt === null || (isTime(h.promptAt) && h.promptAt <= now))) return null;
      if (k === ANY ? h.promptAt !== null : h.promptAt === null) return null;
      if (h.until > now) out[k] = { until: h.until, promptAt: h.promptAt };
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * The record, with an unreadable one (or storage that throws or is not there) read as the "*" hold.
 * The "*" hold is written back once, so it ends after one cool-off.
 */
function read(storage: KeyValueStorage | null, userId: string, now: number): Holds {
  let raw: string | null;
  try {
    if (!storage) throw new Error('no storage');
    raw = storage.getItem(keyFor(userId));
  } catch {
    return { [ANY]: { until: now + COOL_OFF_MS, promptAt: null } };
  }
  const holds = parse(raw, now);
  if (holds) return holds;
  const closed: Holds = { [ANY]: { until: now + COOL_OFF_MS, promptAt: null } };
  try {
    storage.setItem(keyFor(userId), JSON.stringify(closed));
  } catch {
    // Read as closed again next time.
  }
  return closed;
}

export type HoldResult = 'kept' | 'nothing_to_keep' | 'unchecked' | 'not_kept';

/**
 * Keeps a login's cap before the login is deleted.
 * - nothing_to_keep: no cap from a security prompt, its cool-off is over, or the device keeps
 *   nothing at all (no storage).
 * - unchecked: the cap could not be read (policyToKeep). Nothing is kept, as it may be no cap: the
 *   caller does not delete, and says the app could not check.
 * - not_kept: a real cap the device could not write. The caller does not delete.
 */
export function holdCapOnDelete(userId: string, provider: string, policy: LoginPolicy | null | 'unchecked', now: number, storage: KeyValueStorage | null = browserStorage()): HoldResult {
  // Checked first: with no storage the policy store reads every login as capped, and a person must
  // always be able to remove saved bank logins.
  if (!storage) return 'nothing_to_keep';
  if (policy === 'unchecked') return 'unchecked';
  if (!policy || policy.modeCap === null || policy.lastSecurityPromptAt === null) return 'nothing_to_keep';
  const until = Math.max(policy.raiseBlockedUntil ?? 0, policy.lastSecurityPromptAt + COOL_OFF_MS);
  if (until <= now) return 'nothing_to_keep';
  let holds: Holds;
  try {
    holds = parse(storage.getItem(keyFor(userId)), now) ?? {};
  } catch {
    holds = {};
  }
  const earlier = holds[provider];
  holds[provider] = {
    until: Math.min(Math.max(earlier?.until ?? 0, until), now + MAX_AHEAD_MS),
    promptAt: Math.max(earlier?.promptAt ?? 0, policy.lastSecurityPromptAt),
  };
  try {
    storage.setItem(keyFor(userId), JSON.stringify(holds));
    return 'kept';
  } catch {
    return 'not_kept';
  }
}

/** The running hold for a new login of this provider, if any. */
export function capHoldFor(userId: string, provider: string, now: number, storage: KeyValueStorage | null = browserStorage()): CapHold | null {
  const holds = read(storage, userId, now);
  return holds[provider] ?? holds[ANY] ?? null;
}

/**
 * The cap to keep before a login is deleted. The policy store reads a failed database read, or a
 * device cache it cannot read, as a cap with no prompt on record; then the database row is read
 * directly, and only a failure of that read is 'unchecked'. A cap on the row with no prompt
 * reason (none is written today) is not kept.
 */
export async function policyToKeep(store: PolicyStore, client: Db, loginId: string): Promise<LoginPolicy | null | 'unchecked'> {
  let p: LoginPolicy | null;
  try {
    p = await store.getLoginPolicy(loginId);
  } catch {
    p = null;
  }
  if (p && p.modeCap !== null && p.lastSecurityPromptAt !== null) return p;
  try {
    const row = await getBankLoginPolicy(client, loginId);
    return row ? fromDbPolicy(row) : null;
  } catch {
    return 'unchecked';
  }
}

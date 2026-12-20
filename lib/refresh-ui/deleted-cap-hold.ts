import { COOL_OFF_MS, type LoginMode, type LoginPolicy } from '@/lib/refresh';
import { browserStorage, type KeyValueStorage, type PolicyStore } from './local-policy-store';

/**
 * A login capped at typing after a bank's security prompt keeps its cap on its own row. Deleting
 * the login (or resetting the vault, which deletes every login) removes the row, so a login added
 * again for the same bank would start at filling inside the cool-off. This keeps on the device, per
 * user and per provider, the latest cool-off end of a capped login deleted here and its prompt
 * time. A new login of that provider starts at typing and gets the cap written onto its own row, so
 * the engine, Settings and the vault all see it (the database restarts its 7-day cool-off).
 *
 * Another device does not see the hold; that needs the database (code-review.md, R4-S1).
 * The record holds a provider id and two times: no secret, no amount.
 */
export const DELETED_CAP_KEY = 'pf.refresh.deletedCapHold.v1';
/** A record the app could not read holds every provider ("*") for one cool-off: it fails closed. */
const ANY = '*';

export interface CapHold {
  until: number;
  promptAt: number | null;
}
type Holds = Record<string, CapHold>;

const keyFor = (userId: string) => `${DELETED_CAP_KEY}:${userId}`;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The holds still running, or null when a record is there but cannot be read. */
function parse(raw: string | null, now: number): Holds | null {
  if (raw === null) return {};
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const out: Holds = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      const h = v as Partial<CapHold> | null;
      if (!h || typeof h !== 'object' || !isTime(h.until) || !(h.promptAt === null || isTime(h.promptAt))) return null;
      if (h.until > now) out[k] = { until: h.until, promptAt: h.promptAt };
    }
    return out;
  } catch {
    return null;
  }
}

function read(storage: KeyValueStorage, userId: string, now: number): Holds {
  let raw: string | null;
  try {
    raw = storage.getItem(keyFor(userId));
  } catch {
    raw = null;
  }
  return parse(raw, now) ?? { [ANY]: { until: now + COOL_OFF_MS, promptAt: null } };
}

/**
 * Keeps a login's cap before the login is deleted. Returns false when there is a cap to keep and
 * the device could not keep it: the caller then does not delete. A cap the store could not read
 * (its closed view) is kept as a cap.
 */
export function holdCapOnDelete(userId: string, provider: string, policy: LoginPolicy | null, now: number, storage: KeyValueStorage | null = browserStorage()): boolean {
  if (!policy || policy.modeCap === null) return true;
  const until = Math.max(policy.raiseBlockedUntil ?? 0, policy.lastSecurityPromptAt === null ? 0 : policy.lastSecurityPromptAt + COOL_OFF_MS);
  if (until <= now) return true;
  if (!storage) return false;
  const holds = read(storage, userId, now);
  const earlier = holds[provider];
  holds[provider] = {
    until: Math.max(earlier?.until ?? 0, until),
    promptAt: policy.lastSecurityPromptAt ?? earlier?.promptAt ?? null,
  };
  try {
    storage.setItem(keyFor(userId), JSON.stringify(holds));
    return true;
  } catch {
    return false;
  }
}

/** The running hold for a new login of this provider, if any. */
export function capHoldFor(userId: string, provider: string, now: number, storage: KeyValueStorage | null = browserStorage()): CapHold | null {
  if (!storage) return null;
  const holds = read(storage, userId, now);
  return holds[provider] ?? holds[ANY] ?? null;
}

/** The mode a new login of this provider starts at: typing while a deleted login's cool-off runs, else the default. */
export function startModeFor(userId: string, provider: string, defaultMode: LoginMode, now: number, storage: KeyValueStorage | null = browserStorage()): LoginMode {
  return capHoldFor(userId, provider, now, storage) ? 'user_types' : defaultMode;
}

/**
 * Writes a running hold onto a new login as its cap. A database that refuses the write still
 * leaves the cap in the device's policy cache, which the engine reads, and the login starts at
 * typing, so the vault resolver decrypts nothing for it either.
 */
export async function applyCapHold(store: PolicyStore, loginId: string, hold: CapHold | null): Promise<void> {
  if (!hold) return;
  try {
    await store.setLoginPolicy({ loginId, modeCap: 'user_types', raiseBlockedUntil: hold.until, lastSecurityPromptAt: hold.promptAt });
  } catch {
    // Kept in the device cache; the engine still applies it.
  }
}

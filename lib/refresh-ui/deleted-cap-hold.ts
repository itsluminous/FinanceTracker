import type { LoginMode, LoginPolicy } from '@/lib/refresh';
import { browserStorage, type KeyValueStorage } from './local-policy-store';

/**
 * A login capped at typing after a bank's security prompt keeps its cap on its own row. Deleting
 * the login removes the row, so a login added again for the same provider would start at the
 * default mode (filling) inside the cool-off. This keeps, on the device, the latest cool-off end
 * of a capped login deleted here, per provider, and a new login of that provider starts at typing
 * until then. Another device does not see it (that needs the database; see code-review.md).
 */
export const DELETED_CAP_KEY = 'pf.refresh.deletedCapHold.v1';

type Holds = Record<string, number>;

function read(storage: KeyValueStorage | null): Holds {
  if (!storage) return {};
  try {
    const raw = JSON.parse(storage.getItem(DELETED_CAP_KEY) ?? '{}') as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Holds = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/** Before a login is deleted: if it is capped and its cool-off has not ended, keep that end for its provider. */
export function holdCapOnDelete(provider: string, policy: LoginPolicy | null, now: number, storage: KeyValueStorage | null = browserStorage()): void {
  if (!storage || !policy || policy.modeCap === null) return;
  const until = policy.raiseBlockedUntil;
  if (until === null || until <= now) return;
  const holds = read(storage);
  for (const [k, v] of Object.entries(holds)) if (v <= now) delete holds[k];
  holds[provider] = Math.max(holds[provider] ?? 0, until);
  try {
    storage.setItem(DELETED_CAP_KEY, JSON.stringify(holds));
  } catch {
    // Storage full or blocked: the new login starts at the default; the engine still caps it after a prompt.
  }
}

/** The mode a new login of this provider starts at: typing while a deleted login's cool-off runs, else the default. */
export function startModeFor(provider: string, defaultMode: LoginMode, now: number, storage: KeyValueStorage | null = browserStorage()): LoginMode {
  const until = read(storage)[provider];
  return until !== undefined && until > now ? 'user_types' : defaultMode;
}

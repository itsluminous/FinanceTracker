import { getLoginPolicy as getBankLoginPolicy, LoginCapCoolOffError, setLoginPolicy as setBankLoginPolicy, type DbLoginPolicy as BankLoginPolicy } from '@/lib/db/refresh';
import type { Db as SupabaseClient } from '@/lib/db/types';
import { systemClock, validatePolicy, type Clock, type LoginPolicy } from '@/lib/refresh';
import { closedPolicy, samePolicy, stricterPolicy, type LocalPolicyStore, type PolicyStore } from './local-policy-store';
import { splitPolicy, withAttempts } from './login-attempts';

function toMs(iso: string | null): number | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

const toIso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

export function fromDbPolicy(row: BankLoginPolicy): LoginPolicy | null {
  const policy: LoginPolicy = {
    loginId: row.loginId,
    modeCap: row.modeCap,
    raiseBlockedUntil: toMs(row.blockedUntil),
    lastSecurityPromptAt: row.reason === 'security_prompt' ? toMs(row.setAt) : null,
  };
  return policy.modeCap === null && policy.raiseBlockedUntil === null && policy.lastSecurityPromptAt === null ? null : policy;
}

export function toDbPolicy(p: LoginPolicy): Omit<BankLoginPolicy, 'loginId'> {
  return {
    modeCap: p.modeCap,
    reason: p.lastSecurityPromptAt === null ? null : 'security_prompt',
    setAt: toIso(p.lastSecurityPromptAt),
    blockedUntil: toIso(p.raiseBlockedUntil),
  };
}

/** A policy that caps nothing reads like no policy. */
function normal(p: LoginPolicy | null): LoginPolicy | null {
  return p && (p.modeCap !== null || p.raiseBlockedUntil !== null || p.lastSecurityPromptAt !== null) ? p : null;
}

/**
 * The engine's per-login policy, stored on the login's bank_logins row, so it
 * follows the user to every device and survives clearing app data. The
 * database lets anyone lower a cap and refuses a raise inside the cool-off.
 *
 * The device cache (LocalPolicyStore) is only a fallback, and it fails closed:
 * - a lowered cap goes to the cache first, then to the database, and stays in
 *   the cache until the database holds it (a later read writes it again);
 * - a read takes the stricter of the database row and the cache;
 * - when the database cannot be read, every login reads as capped at
 *   user_types with the raise blocked for a full cool-off;
 * - when the cache itself is unreadable, every login reads closed from the
 *   moment that was found until it is raised on purpose (LocalPolicyStore).
 *
 * A cap is lifted only by writing modeCap null, as raiseLoginModeCap does. That
 * write goes to the database first and is refused (LoginCapCoolOffError) while
 * the stricter view still blocks it.
 *
 * The refused-password record (loginAttempts) has no bank_logins column, so
 * it stays on the device: written to the cache before anything else (a record
 * the device did not keep fails the save, after any cap change was written),
 * attached to every policy returned, and failing closed with the cache. A
 * write that carries the record changes a cap only when its cap part lifts the
 * cap or is a newer security-prompt cap than the last view this store returned;
 * a view spread back (the closed view of a failed read included) writes no cap.
 * A cap the cache holds unconfirmed is written again, and while that fails the
 * write carrying the record fails too (the record itself is kept).
 * Residual: if another read on this shared store (Settings) lands between a
 * caller's read and its spread-back write, after another device lifted the
 * cap, the older prompt cap is written again and the database starts a new
 * 7-day cool-off (fail closed). The engine's own attempts writes, and
 * clearLoginBlock, read the policy immediately before the write, with no
 * other await between, so they cannot hit this.
 */
export class DbPolicyStore implements PolicyStore {
  /** The cap view last returned for each login, so a write can tell whether its cap part changed. */
  private readonly lastView = new Map<string, LoginPolicy | null>();

  constructor(
    private readonly client: SupabaseClient,
    private readonly cache: LocalPolicyStore,
    private readonly clock: Clock = systemClock,
  ) {}

  async getLoginPolicy(loginId: string): Promise<LoginPolicy | null> {
    const view = await this.capView(loginId);
    return withAttempts(view, loginId, this.cache.attemptsFor(loginId));
  }

  private async capView(loginId: string): Promise<LoginPolicy | null> {
    const local = this.cache.capsFor(loginId);
    let db: LoginPolicy | null;
    try {
      const row = await getBankLoginPolicy(this.client, loginId);
      db = row ? fromDbPolicy(row) : null;
    } catch {
      const closed = stricterPolicy(local, closedPolicy(loginId, this.clock.now()));
      this.lastView.set(loginId, closed);
      return closed;
    }
    await this.flush(loginId, db);
    const view = stricterPolicy(db, local);
    this.lastView.set(loginId, view);
    return view;
  }

  async setLoginPolicy(full: LoginPolicy): Promise<void> {
    const { caps: policy, attempts } = splitPolicy(full);
    validatePolicy(policy);
    // The record first, so it is on the device before anything else; a record the device did not
    // keep fails the call, but only after any cap change has gone to the database.
    let notKept: unknown = null;
    if (attempts) {
      try {
        this.cache.setAttempts(policy.loginId, attempts);
      } catch (e) {
        notKept = e;
      }
      const seen: LoginPolicy | null = this.lastView.has(policy.loginId)
        ? (this.lastView.get(policy.loginId) ?? null)
        : await this.capView(policy.loginId);
      // Recording attempts changes a cap only when the cap part is stricter than the view, or lifts
      // it. Otherwise it is the view spread back (perhaps an earlier closed view of a read the
      // database failed), which is never written; a cap the cache still holds unconfirmed is
      // written again instead, so a failing database write is still reported (review R7-F1, R7-F2).
      // The engine sets a cap only after a security prompt, so a cap part without a prompt time is
      // a view spread back (the closed view of a failed read has none): never a new cap (R8-F1).
      const stricter =
        policy.lastSecurityPromptAt !== null && !samePolicy(normal(stricterPolicy(seen, policy)), normal(seen));
      const lifts = policy.modeCap === null && seen !== null && seen.modeCap !== null;
      if (!stricter && !lifts) {
        await this.confirmPending(policy.loginId);
        if (notKept) throw notKept;
        return;
      }
    }
    this.lastView.delete(policy.loginId);
    await this.setCaps(policy);
    if (notKept) throw notKept;
  }

  private async setCaps(policy: LoginPolicy): Promise<void> {
    if (policy.modeCap === null) {
      await this.raise(policy);
      return;
    }
    try {
      await this.cache.setLoginPolicy(policy);
    } catch {
      // Device storage failed; the cache still holds it for this session.
    }
    const row = await getBankLoginPolicy(this.client, policy.loginId);
    const want = stricterPolicy(row ? fromDbPolicy(row) : null, policy) as LoginPolicy;
    await setBankLoginPolicy(this.client, policy.loginId, toDbPolicy(want));
    this.cache.forget(policy.loginId);
  }

  private async raise(policy: LoginPolicy): Promise<void> {
    // Read the database directly: an unreachable database is a failed save, not a cool-off.
    const row = await getBankLoginPolicy(this.client, policy.loginId);
    const db = row ? fromDbPolicy(row) : null;
    await this.flush(policy.loginId, db);
    const current = stricterPolicy(db, this.cache.capsFor(policy.loginId));
    if (current?.raiseBlockedUntil != null && this.clock.now() < current.raiseBlockedUntil) {
      throw new LoginCapCoolOffError();
    }
    await setBankLoginPolicy(this.client, policy.loginId, toDbPolicy(policy));
    try {
      await this.cache.setLoginPolicy(policy);
    } catch {
      // The database holds it; the cache remembers the release for this session.
    }
  }

  /** Like flush, but a failed database read or write throws, so the caller hears of it. */
  private async confirmPending(loginId: string): Promise<void> {
    const pending = this.cache.pendingFor(loginId);
    if (!pending || pending.modeCap === null) return;
    const row = await getBankLoginPolicy(this.client, loginId);
    const db = row ? fromDbPolicy(row) : null;
    const want = stricterPolicy(db, pending) as LoginPolicy;
    if (!samePolicy(want, db)) await setBankLoginPolicy(this.client, loginId, toDbPolicy(want));
    this.cache.forget(loginId);
  }

  /** Write a cached cap the database does not hold yet; drop it once it does. */
  private async flush(loginId: string, db: LoginPolicy | null): Promise<void> {
    const pending = this.cache.pendingFor(loginId);
    if (!pending) return;
    const want = stricterPolicy(db, pending);
    // Nothing to write when the database already holds it, or when it caps nothing.
    if (samePolicy(want, db) || (want!.modeCap === null && want!.raiseBlockedUntil === null)) {
      this.cache.forget(loginId);
      return;
    }
    try {
      await setBankLoginPolicy(this.client, loginId, toDbPolicy(want as LoginPolicy));
      this.cache.forget(loginId);
    } catch {
      // Stays in the cache; the read still applies it.
    }
  }
}

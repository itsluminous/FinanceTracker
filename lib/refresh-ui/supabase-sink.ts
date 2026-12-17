import { NotOwnMemberError, saveMyHoldings } from '@/lib/db/refresh';
import type { Db } from '@/lib/db/types';
import { providerById } from '@/lib/providers/registry';
import { SaveError, type HoldingsSave, type ResultSink, type SaveErrorCode } from '@/lib/refresh';

export interface SupabaseResultSinkOptions {
  client: Db;
  /** The signed-in user. The sink saves only to this user's own active membership. */
  userId: string;
  /** Called after each target is stored, so the home page can reload. Its errors are ignored. */
  onSaved?: () => void;
  /** A save still waiting after this long fails as save_failed. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Codes that mean the database refused the save outright, so nothing was written: not the
 * caller's member (42501), a holding of another member (23503), a moved row (23514), a bad value
 * (22023, 22P02, 23502, 23505 on a clash it cannot merge).
 */
const REFUSED = new Set(['42501', '23503', '23514', '22023', '22P02', '23502']);

function codeOf(e: unknown): SaveErrorCode {
  if (e instanceof SaveError) return e.code;
  if (e instanceof NotOwnMemberError) return 'save_not_own';
  const c = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof c === 'string' && REFUSED.has(c) ? 'save_refused' : 'save_failed';
}

/**
 * Saves each target's holdings as soon as its read finishes (holdings rows, then that day's
 * values through saveMyHoldings), and maps every failure to a save code: nothing of the
 * database's message is kept.
 *
 * It saves only for the signed-in person's own member: saveMyHoldings reads the caller's one
 * active membership on every save and refuses a login whose member differs before anything is
 * sent (save_not_own). RLS and the RPC check it again on the server.
 */
export class SupabaseResultSink implements ResultSink {
  constructor(private readonly o: SupabaseResultSinkOptions) {}

  async saveHoldings(save: HoldingsSave, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new SaveError('save_failed');
    const entry = providerById(save.provider);
    if (!entry) throw new SaveError('save_refused');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new SaveError('save_failed')), this.o.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    });
    try {
      await Promise.race([this.write(save, entry.displayName), deadline]);
    } catch (e) {
      throw new SaveError(codeOf(e));
    } finally {
      clearTimeout(timer);
    }
    try {
      this.o.onSaved?.();
    } catch {
      // A broken listener must not fail a save that landed.
    }
  }

  private async write(save: HoldingsSave, providerName: string): Promise<void> {
    await saveMyHoldings(this.o.client, this.o.userId, {
      loginMemberId: save.memberId,
      loginId: save.loginId,
      provider: save.provider,
      providerName,
      recordDate: save.recordDate,
      target: save.target,
      holdings: save.holdings,
    });
  }
}

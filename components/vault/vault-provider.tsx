'use client';

import { isRefreshBusy, subscribeRefreshBusy } from '@/lib/app-lock/refresh-activity';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAppLockStatus } from '@/components/app-lock/app-lock-provider';
import { getVaultKey, insertVaultKey, replaceVaultKey, resetVault as resetVaultRows } from '@/lib/db/vault-keys';
import type { Db } from '@/lib/db/types';
import { appPolicyStore } from '@/lib/refresh-ui/app-policy-store';
import { holdCapOnDelete, policyToKeep } from '@/lib/refresh-ui/deleted-cap-hold';
import {
  changePassphrase as rewrapPassphrase,
  createVault,
  fromVaultKeysRow,
  toVaultKeysRow,
  unlockVault,
  VaultError,
  type ExtraKeyWrap,
  type UnlockedVault,
  type VaultKeyRecord,
} from '@/lib/vault';
import { checkNewPassphrase } from '@/lib/vault/passphrase-rules';

/** Idle time before an unlocked vault locks itself, with "Keep unlocked for 15 minutes". */
export const AUTO_LOCK_LONG_MS = 15 * 60 * 1000;
/** Idle time without it. It also locks when the app goes to the background. */
export const AUTO_LOCK_SHORT_MS = 2 * 60 * 1000;
/** How long the sign-in password check may take before setup or change gives up. */
const LOGIN_CHECK_TIMEOUT_MS = 15_000;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

export type VaultStatus = 'signed_out' | 'loading' | 'error' | 'absent' | 'locked' | 'unlocked';

/**
 * What a vault action came to, as a closed list. Each maps to a sentence in
 * the translation file (vault.error.<code>). Nothing from the cause is kept.
 */
export type VaultActionError =
  | 'signed_out'
  | 'wrong_passphrase'
  | 'weak_passphrase'
  | 'passphrase_mismatch'
  | 'login_password_required'
  | 'same_as_login'
  | 'login_wrong'
  | 'interrupted'
  | 'conflict'
  | 'missing'
  | 'save_failed'
  | 'reset_failed'
  | 'reset_cap_not_kept'
  | 'crypto_failed';

export class VaultActionFailed extends Error {
  /** reloaded: the vault was re-read, so the form may be gone. The provider's notice shows it. */
  constructor(
    readonly code: VaultActionError,
    readonly reloaded = false,
  ) {
    super(`vault action failed: ${code}`);
    this.name = 'VaultActionFailed';
    Object.setPrototypeOf(this, VaultActionFailed.prototype);
  }
}

function fromVaultError(e: unknown): VaultActionFailed {
  if (e instanceof VaultActionFailed) return e;
  if (e instanceof VaultError) {
    if (e.code === 'unlock_failed') return new VaultActionFailed('wrong_passphrase');
    if (e.code === 'weak_passphrase') return new VaultActionFailed('weak_passphrase');
  }
  return new VaultActionFailed('crypto_failed');
}

/**
 * Seam for a fingerprint unlock of the vault on Android. Not built: nothing
 * passes one, and the provider does not read it. It stays separate from the
 * app lock: passing the app lock never unlocks the vault.
 */
export interface DeviceUnlock {
  extra: ExtraKeyWrap;
  loadBlob(userId: string): Promise<Uint8Array | null>;
  saveBlob(userId: string, blob: Uint8Array): Promise<void>;
  clearBlob(userId: string): Promise<void>;
}

export interface VaultContextValue {
  /** Why the last action failed when it re-read the vault (its form may be gone). Cleared when the next action starts, on success, on Try again, on reset and when the user changes. */
  notice: VaultActionError | null;
  status: VaultStatus;
  keepUnlocked: boolean;
  /** The vault if it is unlocked now, else null. */
  getVault(): UnlockedVault | null;
  /**
   * Re-reads the key row before anything is encrypted or decrypted with the unlocked key. Another
   * device may have reset the vault or changed it since this one unlocked. 'stale': the row is not
   * the one this device unlocked, so the vault locks and the notice says so. 'error': the row could
   * not be read, so the caller must not go on either.
   */
  checkCurrent(): Promise<'current' | 'stale' | 'error'>;
  lock(): void;
  unlock(passphrase: string, keepUnlocked: boolean): Promise<void>;
  setup(passphrase: string, confirm: string, loginPassword: string, keepUnlocked: boolean): Promise<void>;
  changePassphrase(current: string, next: string, confirm: string, loginPassword: string): Promise<void>;
  /** Forgotten passphrase: removes every login, then the vault key. Values stay. */
  reset(): Promise<void>;
  reload(): Promise<void>;
  /** Bumped when logins may have changed underneath (a reset). */
  loginsEpoch: number;
}

const VaultContext = createContext<VaultContextValue | null>(null);

export function useVault(): VaultContextValue {
  const v = useContext(VaultContext);
  if (!v) throw new Error('useVault is used outside VaultProvider');
  return v;
}

/** The vault for code that may sit outside the provider (tests, previews): null there. */
export function useVaultOptional(): VaultContextValue | null {
  return useContext(VaultContext);
}

export interface VaultProviderProps {
  db: Db | null;
  /** The signed-in user, null when signed out. A change locks the vault. */
  userId: string | null;
  now?: () => number;
  /**
   * Checks the typed sign-in password against the account, so "not your sign-in password" is
   * checked against the real one. Missing, false, throwing or slow refuses setup and change.
   */
  verifyPassword?: (password: string) => Promise<boolean>;
  children: ReactNode;
}

/**
 * One vault for the signed-in user, kept unlocked across pages until it
 * auto-locks: 15 minutes idle with "Keep unlocked", else 2 minutes idle and as
 * soon as the app goes to the background. Timers freeze in the background, so
 * the idle time is checked on the wall clock on return. Signing out, another
 * user, or the app lock closing over the app locks it too. Ported from
 * BankrollTracker (src/components/vault/vault-provider.tsx at 1d44ecd).
 */
export function VaultProvider({ db, userId, now, verifyPassword, children }: VaultProviderProps) {
  const [status, setStatusState] = useState<VaultStatus>(userId && db ? 'loading' : 'signed_out');
  const [keepUnlocked, setKeepUnlocked] = useState(false);
  const [loginsEpoch, setLoginsEpoch] = useState(0);
  // Kept with the user it belongs to, so another account never sees it.
  const [noticeFor, setNoticeFor] = useState<{ userId: string | null; code: VaultActionError } | null>(null);
  const notice = noticeFor && noticeFor.userId === userId ? noticeFor.code : null;
  const setNotice = useCallback((code: VaultActionError | null) => setNoticeFor(code ? { userId, code } : null), [userId]);
  const statusRef = useRef(status);
  const recordRef = useRef<VaultKeyRecord | null>(null);
  const vaultRef = useRef<UnlockedVault | null>(null);
  const genRef = useRef(0);
  /** Bumped by every lock and reset, so an unlock still deriving its key cannot land after one. */
  const lockEpochRef = useRef(0);
  const clock = useRef(now ?? Date.now);
  const verifyRef = useRef(verifyPassword);
  const appLockStatus = useAppLockStatus();
  const appLockRef = useRef(appLockStatus);
  useEffect(() => {
    clock.current = now ?? Date.now;
    verifyRef.current = verifyPassword;
    appLockRef.current = appLockStatus;
  });

  const setStatus = useCallback((s: VaultStatus) => {
    statusRef.current = s;
    setStatusState(s);
  }, []);

  const dropVault = useCallback(() => {
    vaultRef.current?.lock();
    vaultRef.current = null;
  }, []);

  const load = useCallback(async () => {
    const gen = ++genRef.current;
    dropVault();
    recordRef.current = null;
    if (!db || !userId) {
      setStatus('signed_out');
      return;
    }
    setStatus('loading');
    const row = await getVaultKey(db, userId);
    if (gen !== genRef.current) return;
    if (!row.ok) {
      setStatus('error');
      return;
    }
    if (row.value === null) {
      setStatus('absent');
      return;
    }
    try {
      recordRef.current = fromVaultKeysRow(row.value);
      setStatus('locked');
    } catch {
      setStatus('error');
    }
  }, [db, userId, dropVault, setStatus]);

  useEffect(() => {
    // Reading the key row from Supabase is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const gen = genRef;
    return () => {
      gen.current++;
      dropVault();
      // A new user, or the same one signing in again, starts with no old notice.
      setNoticeFor(null);
    };
  }, [load, dropVault]);

  const lock = useCallback(() => {
    lockEpochRef.current++;
    dropVault();
    if (statusRef.current === 'unlocked') setStatus(recordRef.current ? 'locked' : 'absent');
  }, [dropVault, setStatus]);

  // The app lock closing over the app locks the vault. Opening the app lock does nothing here.
  useEffect(() => {
    // The app lock is the outside state this follows. lock() drops the key, then updates status.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (appLockStatus === 'locked') lock();
  }, [appLockStatus, lock]);

  useEffect(() => {
    if (status !== 'unlocked') return;
    const ms = keepUnlocked ? AUTO_LOCK_LONG_MS : AUTO_LOCK_SHORT_MS;
    let lastActivity = clock.current();
    // A refresh in progress counts as activity: the person is busy on the provider page, which
    // the app's own page does not see. It only delays the idle lock (going to the background
    // without Keep unlocked still locks at once), and the lock falls due again once it ends.
    const idleLock = () => {
      if (isRefreshBusy()) {
        lastActivity = clock.current();
        timer = setTimeout(idleLock, ms);
        return;
      }
      lock();
    };
    const lockIfIdle = () => {
      if (!isRefreshBusy() && clock.current() - lastActivity >= ms) lock();
    };
    let timer = setTimeout(idleLock, ms);
    const bump = () => {
      // A sleeping laptop can wake to a keypress with no focus or visibility event first.
      if (!isRefreshBusy() && clock.current() - lastActivity >= ms) {
        lock();
        return;
      }
      lastActivity = clock.current();
      clearTimeout(timer);
      timer = setTimeout(idleLock, ms);
    };
    const offRefresh = subscribeRefreshBusy(() => {
      lastActivity = clock.current();
      clearTimeout(timer);
      timer = setTimeout(idleLock, ms);
    });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (!keepUnlocked) lock();
      } else {
        lockIfIdle();
      }
    };
    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, bump, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', lockIfIdle);
    window.addEventListener('pageshow', lockIfIdle);
    return () => {
      clearTimeout(timer);
      offRefresh();
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, bump);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', lockIfIdle);
      window.removeEventListener('pageshow', lockIfIdle);
    };
  }, [status, keepUnlocked, lock]);

  const requireUser = useCallback((): { db: Db; userId: string } => {
    if (!db || !userId) throw new VaultActionFailed('signed_out');
    return { db, userId };
  }, [db, userId]);

  const accept = useCallback(
    (gen: number, epoch: number, vault: UnlockedVault, keep: boolean) => {
      const stale = gen !== genRef.current || epoch !== lockEpochRef.current;
      // Never open under a closed app lock, or in the background without Keep unlocked.
      const blocked = appLockRef.current === 'locked' || (!keep && typeof document !== 'undefined' && document.visibilityState === 'hidden');
      if (stale || blocked) {
        vault.lock();
        if (recordRef.current && statusRef.current === 'absent') setStatus('locked');
        throw new VaultActionFailed(gen !== genRef.current ? 'conflict' : 'interrupted');
      }
      dropVault();
      vaultRef.current = vault;
      setNotice(null);
      setKeepUnlocked(keep);
      setStatus('unlocked');
    },
    [dropVault, setStatus, setNotice],
  );

  const unlock = useCallback(
    async (passphrase: string, keep: boolean) => {
      const { userId: uid } = requireUser();
      setNotice(null);
      const gen = genRef.current;
      const epoch = lockEpochRef.current;
      const record = recordRef.current;
      if (!record) throw new VaultActionFailed('missing');
      let vault: UnlockedVault;
      try {
        vault = await unlockVault(uid, record, passphrase);
      } catch (e) {
        throw fromVaultError(e);
      }
      accept(gen, epoch, vault, keep);
    },
    [requireUser, accept, setNotice],
  );

  // A wrong password says so. No check, a throw or no answer in time cannot be told apart from
  // a network fault, so it reads as a failed save. Either way nothing is created or changed.
  const checkLoginPassword = useCallback(async (loginPassword: string) => {
    const verify = verifyRef.current;
    if (!verify) throw new VaultActionFailed('save_failed');
    let answer: boolean | 'failed';
    try {
      answer = await new Promise<boolean | 'failed'>((resolve, reject) => {
        const timer = setTimeout(() => resolve('failed'), LOGIN_CHECK_TIMEOUT_MS);
        verify(loginPassword).then(
          (v) => {
            clearTimeout(timer);
            resolve(v === true);
          },
          (e: unknown) => {
            clearTimeout(timer);
            reject(e);
          },
        );
      });
    } catch {
      answer = 'failed';
    }
    if (answer === 'failed') throw new VaultActionFailed('save_failed');
    if (!answer) throw new VaultActionFailed('login_wrong');
  }, []);

  const setup = useCallback(
    async (passphrase: string, confirm: string, loginPassword: string, keep: boolean) => {
      const { db: client, userId: uid } = requireUser();
      setNotice(null);
      const problem = checkNewPassphrase(passphrase, confirm, loginPassword);
      if (problem) throw new VaultActionFailed(problem);
      if (recordRef.current) throw new VaultActionFailed('conflict');
      const gen = genRef.current;
      const epoch = lockEpochRef.current;
      await checkLoginPassword(loginPassword);
      let created: Awaited<ReturnType<typeof createVault>>;
      try {
        created = await createVault(uid, passphrase);
      } catch (e) {
        throw fromVaultError(e);
      }
      if (gen !== genRef.current) {
        created.vault.lock();
        throw new VaultActionFailed('conflict');
      }
      const saved = await insertVaultKey(client, toVaultKeysRow(created.record));
      if (!saved.ok) {
        created.vault.lock();
        const code = saved.error === 'duplicate' ? 'conflict' : 'save_failed';
        // Another device may have made a vault meanwhile: show what is stored, and say why.
        setNotice(code);
        await load();
        throw new VaultActionFailed(code, true);
      }
      recordRef.current = created.record;
      accept(gen, epoch, created.vault, keep);
    },
    [requireUser, accept, load, checkLoginPassword, setNotice],
  );

  const changePassphrase = useCallback(
    async (current: string, next: string, confirm: string, loginPassword: string) => {
      const { db: client, userId: uid } = requireUser();
      setNotice(null);
      const problem = checkNewPassphrase(next, confirm, loginPassword);
      if (problem) throw new VaultActionFailed(problem);
      const record = recordRef.current;
      if (!record) throw new VaultActionFailed('missing');
      await checkLoginPassword(loginPassword);
      let nextRecord: VaultKeyRecord;
      try {
        nextRecord = await rewrapPassphrase(uid, record, current, next);
      } catch (e) {
        throw fromVaultError(e);
      }
      const saved = await replaceVaultKey(client, uid, toVaultKeysRow(record).wrapped_dek, toVaultKeysRow(nextRecord));
      if (!saved.ok) {
        if (saved.error === 'not_found') {
          setNotice('conflict');
          await load();
          throw new VaultActionFailed('conflict', true);
        }
        throw new VaultActionFailed('save_failed');
      }
      // The data key is the same, so an unlocked vault stays unlocked.
      recordRef.current = nextRecord;
    },
    [requireUser, load, checkLoginPassword, setNotice],
  );

  const reset = useCallback(async () => {
    const { db: client, userId: uid } = requireUser();
    lock();
    setNotice(null);
    // Every login goes: keep each capped login's cool-off on the device first (R4-S3), as Delete does.
    if (!(await holdCapsBeforeReset(client, uid))) throw new VaultActionFailed('reset_cap_not_kept');
    const done = await resetVaultRows(client, uid);
    setLoginsEpoch((n) => n + 1);
    if (!done.ok) throw new VaultActionFailed('reset_failed');
    recordRef.current = null;
    setStatus('absent');
  }, [requireUser, lock, setStatus, setNotice]);

  const getVault = useCallback((): UnlockedVault | null => {
    const v = vaultRef.current;
    return v && !v.isLocked() ? v : null;
  }, []);

  const checkCurrent = useCallback(async (): Promise<'current' | 'stale' | 'error'> => {
    const record = recordRef.current;
    if (!db || !userId || !record || !getVault()) return 'error';
    const row = await getVaultKey(db, userId);
    if (!row.ok) return 'error';
    const mine = toVaultKeysRow(record);
    const same =
      row.value !== null &&
      row.value.wrapped_dek === mine.wrapped_dek &&
      row.value.salt === mine.salt &&
      row.value.wrap_iv === mine.wrap_iv &&
      row.value.iterations === mine.iterations;
    if (same && recordRef.current === record) return 'current';
    setNotice('conflict');
    await load();
    return 'stale';
  }, [db, userId, getVault, load, setNotice]);

  // Try again on the page starts fresh: an old reason no longer applies.
  const reload = useCallback(() => {
    setNotice(null);
    return load();
  }, [load, setNotice]);

  const value = useMemo<VaultContextValue>(
    () => ({ status, keepUnlocked, getVault, checkCurrent, lock, unlock, setup, changePassphrase, reset, reload, loginsEpoch, notice }),
    [status, keepUnlocked, getVault, checkCurrent, lock, unlock, setup, changePassphrase, reset, reload, loginsEpoch, notice],
  );
  return <VaultContext.Provider value={value}>{children}</VaultContext.Provider>;
}

/** Keeps the cool-off of each capped login before a reset deletes them all; false when one could not be kept or the logins could not be read. */
async function holdCapsBeforeReset(client: Db, userId: string): Promise<boolean> {
  try {
    const { data, error } = await client.from('provider_logins').select('id, provider').eq('user_id', userId);
    if (error) return false;
    const now = Date.now();
    for (const row of (data ?? []) as { id: string; provider: string }[]) {
      const held = holdCapOnDelete(userId, row.provider, await policyToKeep(appPolicyStore(client), client, row.id), now);
      if (held === 'unchecked' || held === 'not_kept') return false;
    }
    return true;
  } catch {
    return false;
  }
}

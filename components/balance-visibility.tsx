'use client';

import { toast } from '@/hooks/use-toast';
import { nativeAuthenticator, type AppLockAuthenticator, type AuthResult } from '@/lib/app-lock/authenticator';
import { webAuthenticator } from '@/lib/app-lock/web-authenticator';
import { t, type MessageKey } from '@/lib/i18n';
import { hasNativeAppLock } from '@/lib/native/app-lock';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/** sessionStorage key holding the visibility expiry timestamp. */
export const BALANCE_VISIBILITY_STORAGE_KEY = 'finance-tracker-balance-visibility';

/** How long balances stay visible before automatically hiding again. */
export const BALANCE_VISIBILITY_DURATION_MS = 15 * 60 * 1000;

/** Placeholder rendered in place of any monetary amount while balances are hidden. */
export const MASKED_BALANCE = '₹ ••••••';

/** Short placeholder for tight spots like chart axis ticks. */
export const MASKED_BALANCE_COMPACT = '₹••';

interface BalanceVisibilityContextValue {
  balancesVisible: boolean;
  /** Reveals balances after the device check (verifyDeviceOwner). Resolves true if revealed. */
  showBalances: () => Promise<boolean>;
  hideBalances: () => void;
  toggleBalances: () => Promise<boolean>;
}

// Default value means components render safely (masked) even outside the provider.
const BalanceVisibilityContext = createContext<BalanceVisibilityContextValue>({
  balancesVisible: false,
  showBalances: async () => false,
  hideBalances: () => {},
  toggleBalances: async () => false,
});

function readStoredExpiry(): number | null {
  try {
    const raw = sessionStorage.getItem(BALANCE_VISIBILITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { expiresAt?: unknown };
    return typeof parsed.expiresAt === 'number' ? parsed.expiresAt : null;
  } catch {
    return null;
  }
}

/** Why a reveal was refused. Every one keeps balances hidden. */
export type RevealRefusal = 'cancelled' | 'no-check' | 'error';
export type RevealCheck = { ok: true } | { ok: false; reason: RevealRefusal };

export interface RevealEnv {
  /** Inside the Android app, where the AppLock plugin exists. */
  native: boolean;
  /** A phone or tablet browser (coarse pointer). */
  touch: boolean;
  phone: AppLockAuthenticator;
  browser: AppLockAuthenticator;
}

function defaultEnv(): RevealEnv {
  const touch = typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)')?.matches ?? false);
  return { native: hasNativeAppLock(), touch, phone: nativeAuthenticator, browser: webAuthenticator() };
}

/**
 * The device check before balances show. It fails closed: only a passed
 * check, or a desktop browser, reveals them.
 * - Android app: the AppLock plugin's prompt (fingerprint, face or screen
 *   lock). Any answer but `{ ok: true }` keeps them hidden.
 * - Phone browser: the platform authenticator with user verification. No
 *   authenticator means no reveal (kupraki's default call).
 * - Desktop browser: no check, as before.
 */
export async function verifyDeviceOwner(env: RevealEnv = defaultEnv()): Promise<RevealCheck> {
  const text = { title: t('balance.check.title'), subtitle: t('balance.check.subtitle') };
  const outcome = (r: AuthResult | undefined | null): RevealCheck => {
    if (r && r.ok === true) return { ok: true };
    const reason = r && r.ok === false ? r.reason : 'ERROR';
    if (reason === 'CANCELLED') return { ok: false, reason: 'cancelled' };
    if (reason === 'NO_SCREEN_LOCK') return { ok: false, reason: 'no-check' };
    return { ok: false, reason: 'error' };
  };
  try {
    if (env.native) return outcome(await env.phone.authenticate(text));
    if (!env.touch) return { ok: true };
    const available = await env.browser.isAvailable();
    if (!available || available.available !== true) return { ok: false, reason: 'no-check' };
    return outcome(await env.browser.authenticate(text));
  } catch {
    return { ok: false, reason: 'error' };
  }
}

const REFUSAL_TEXT: Record<RevealRefusal, MessageKey> = {
  cancelled: 'balance.refused.cancelled',
  'no-check': 'balance.refused.noCheck',
  error: 'balance.refused.error',
};

export function BalanceVisibilityProvider({ children, check }: { children: ReactNode; check?: () => Promise<RevealCheck> }) {
  const [balancesVisible, setBalancesVisible] = useState(false);
  const checkRef = useRef(check);
  useEffect(() => {
    checkRef.current = check;
  });
  const expiryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hideBalances = useCallback(() => {
    if (expiryTimerRef.current) {
      clearTimeout(expiryTimerRef.current);
      expiryTimerRef.current = null;
    }
    setBalancesVisible(false);
    try {
      sessionStorage.removeItem(BALANCE_VISIBILITY_STORAGE_KEY);
    } catch {
      // sessionStorage unavailable — in-memory state is still hidden.
    }
  }, []);

  const scheduleExpiry = useCallback(
    (expiresAt: number) => {
      if (expiryTimerRef.current) {
        clearTimeout(expiryTimerRef.current);
      }
      expiryTimerRef.current = setTimeout(hideBalances, Math.max(0, expiresAt - Date.now()));
    },
    [hideBalances]
  );

  // Restore visibility from the session on mount (page reloads within 15 min).
  // Restoring must happen post-hydration — sessionStorage doesn't exist during
  // SSR, so seeding useState with it would cause a hydration mismatch.
  useEffect(() => {
    const expiresAt = readStoredExpiry();
    if (expiresAt !== null && expiresAt > Date.now()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time post-hydration restore from sessionStorage
      setBalancesVisible(true);
      scheduleExpiry(expiresAt);
    } else if (expiresAt !== null) {
      try {
        sessionStorage.removeItem(BALANCE_VISIBILITY_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    return () => {
      if (expiryTimerRef.current) clearTimeout(expiryTimerRef.current);
    };
  }, [scheduleExpiry]);

  // Timers can be throttled/suspended in background tabs — re-check the expiry
  // whenever the tab becomes visible again so stale balances never linger.
  useEffect(() => {
    const recheck = () => {
      if (document.visibilityState !== 'visible') return;
      const expiresAt = readStoredExpiry();
      if (expiresAt === null || expiresAt <= Date.now()) {
        setBalancesVisible((visible) => {
          if (visible) hideBalances();
          return false;
        });
      }
    };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('focus', recheck);
    return () => {
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('focus', recheck);
    };
  }, [hideBalances]);

  const showBalances = useCallback(async () => {
    const verified = await (checkRef.current ?? verifyDeviceOwner)();
    if (!verified.ok) {
      // A cancel needs no message: the person chose it.
      if (verified.reason !== 'cancelled') toast({ title: t(REFUSAL_TEXT[verified.reason]) });
      return false;
    }

    const expiresAt = Date.now() + BALANCE_VISIBILITY_DURATION_MS;
    try {
      sessionStorage.setItem(BALANCE_VISIBILITY_STORAGE_KEY, JSON.stringify({ expiresAt }));
    } catch {
      // sessionStorage unavailable — visibility just won't survive a reload.
    }
    setBalancesVisible(true);
    scheduleExpiry(expiresAt);
    return true;
  }, [scheduleExpiry]);

  const toggleBalances = useCallback(async () => {
    if (balancesVisible) {
      hideBalances();
      return false;
    }
    return showBalances();
  }, [balancesVisible, hideBalances, showBalances]);

  return (
    <BalanceVisibilityContext.Provider
      value={{ balancesVisible, showBalances, hideBalances, toggleBalances }}
    >
      {children}
    </BalanceVisibilityContext.Provider>
  );
}

export function useBalanceVisibility() {
  return useContext(BalanceVisibilityContext);
}

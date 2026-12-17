'use client';

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useBalanceVisibility } from '@/components/balance-visibility';
import { LockScreen, type LockScreenMode, type LockScreenNote } from '@/components/app-lock/lock-screen';
import { nativeAuthenticator, type AppLockAuthenticator, type AuthResult, type Availability } from '@/lib/app-lock/authenticator';
import { initialState, isLocked, reduce, type AppLockState } from '@/lib/app-lock/machine';
import { appStorage, lockActive, readSettings, writeSettings, type AppLockSettings } from '@/lib/app-lock/settings';
import { webAuthenticator } from '@/lib/app-lock/web-authenticator';
import { hasNativeAppLock } from '@/lib/native/app-lock';
import { useRefreshBusy } from '@/lib/app-lock/refresh-activity';
import { setAppCovered } from '@/lib/app-lock/lock-cover';
import { t } from '@/lib/i18n';

/** How long the account password check may take before it counts as failed. */
const PASSWORD_CHECK_TIMEOUT_MS = 15_000;

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;
const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** What turning the lock on or off came to. 'ok' is the only success. */
export type LockChange = 'ok' | 'BUSY' | 'UNAVAILABLE' | 'PASSWORD_NEEDED' | 'SAVE_FAILED' | 'CANCELLED' | 'LOCKOUT' | 'NO_SCREEN_LOCK' | 'ERROR';

export interface AppLockContextValue {
  /** True inside the Android app. */
  native: boolean;
  settings: AppLockSettings;
  /** Whether the lock applies here (the Android switch in the app, the browser switch in a browser). */
  active: boolean;
  status: AppLockState['status'];
  availability: Availability | null;
  /** Turns the lock on or off. Both need a passed prompt first. */
  setLockOn(on: boolean): Promise<LockChange>;
  /** True when it was saved. */
  setTimeoutMs(ms: number): boolean;
}

const AppLockContext = createContext<AppLockContextValue | null>(null);

export function useAppLock(): AppLockContextValue {
  const v = useContext(AppLockContext);
  if (!v) throw new Error('useAppLock is used outside AppLockProvider');
  return v;
}

/** The lock for code that may sit outside the provider (dev previews, tests): null there. */
export function useAppLockOptional(): AppLockContextValue | null {
  return useContext(AppLockContext);
}

export function useAppLockStatus(): AppLockState['status'] | null {
  return useContext(AppLockContext)?.status ?? null;
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

export interface AppLockProviderProps {
  /** The signed-in user, null while signed out. Any change to a signed-in user locks. */
  userId: string | null;
  onSignOut(): Promise<void>;
  /** Checks the account password when the screen lock is gone. Absent: only Sign out is offered. */
  verifyPassword?(password: string): Promise<boolean>;
  /** Tests only. */
  authenticator?: AppLockAuthenticator;
  native?: boolean;
  storage?: Storage | null;
  now?: () => number;
  children: ReactNode;
}

/**
 * The app lock (ported from BankrollTracker's AppLockProvider at 1d44ecd, without the refresh
 * deferral, which waits for phase 2). It covers the signed-in app with an opaque lock screen on
 * cold start and after the timeout, measured on the wall clock so a suspended WebView still
 * locks on return. Only the platform prompt's `{ ok: true }`, or the account password when the
 * screen lock is gone, opens it. Every other answer keeps it locked.
 *
 * It never touches the vault: passing the lock does not unlock the vault, and the vault locks
 * itself when this lock closes (components/vault/vault-provider.tsx). Balances are hidden when
 * it locks. While it is on in the Android app, FLAG_SECURE is set (the stored flag survives a
 * restart).
 */
export function AppLockProvider({ userId, onSignOut, verifyPassword, authenticator, native: nativeProp, storage: storageProp, now, children }: AppLockProviderProps) {
  const native = nativeProp ?? hasNativeAppLock();
  const auth = useMemo(() => authenticator ?? (native ? nativeAuthenticator : webAuthenticator()), [authenticator, native]);
  const storage = storageProp === undefined ? appStorage() : storageProp;
  const clock = useRef(now ?? Date.now);
  const { hideBalances } = useBalanceVisibility();

  const [settings, setSettings] = useState<AppLockSettings>(() => readSettings(storage));
  const active = lockActive(settings, native);
  // Decided before the first paint: a lock that is on starts locked.
  const [state, dispatch] = useReducer(reduce, active, initialState);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [passwordMode, setPasswordMode] = useState(false);
  const [offerOff, setOfferOff] = useState(false);
  const [note, setNote] = useState<LockScreenNote>(null);
  const [busy, setBusy] = useState(false);
  const [covered, setCovered] = useState(false);
  const [promptRequest, setPromptRequest] = useState(0);
  // A refresh in progress holds a due lock until it ends (pf-security D7), so an OTP or CAPTCHA
  // prompt is never covered. It only ever delays a lock; it never unlocks.
  const refreshBusy = useRefreshBusy();
  const refreshBusyRef = useRef(refreshBusy);

  const settingsRef = useRef(settings);
  const passwordModeRef = useRef(passwordMode);
  useIsoLayoutEffect(() => {
    refreshBusyRef.current = refreshBusy;
  }, [refreshBusy]);
  useIsoLayoutEffect(() => {
    clock.current = now ?? Date.now;
    settingsRef.current = settings;
    passwordModeRef.current = passwordMode;
  });
  /** A prompt or password check is open. Hides while it is open are the prompt's own. */
  const promptingRef = useRef(false);
  const promptHiddenAtRef = useRef<number | null>(null);
  /** Bumped when the session goes away: a prompt still open is abandoned and its result ignored. */
  const promptGenRef = useRef(0);
  const signingOutRef = useRef(false);

  const signedIn = userId !== null;
  const lastUserRef = useRef(userId);
  useIsoLayoutEffect(() => {
    const prev = lastUserRef.current;
    lastUserRef.current = userId;
    if (userId !== null && userId !== prev) dispatch({ type: 'lock-now' });
    if (userId === null) {
      promptGenRef.current += 1;
      promptingRef.current = false;
      setBusy(false);
    }
  }, [userId]);

  const showLock = signedIn && isLocked(state);
  const showOffer = signedIn && !showLock && offerOff && state.status === 'unlocked';
  const showCover = signedIn && active && !showLock && !showOffer && covered;

  // The native provider page sits above the app's WebView, so it hides itself while the lock or
  // its cover is up (lib/app-lock/lock-cover.ts): an HTML lock screen cannot cover it.
  useIsoLayoutEffect(() => {
    setAppCovered(showLock || showCover);
  }, [showLock, showCover]);
  useEffect(() => () => setAppCovered(false), []);

  // Anything sensitive on screen goes when the lock closes over it.
  useIsoLayoutEffect(() => {
    if (showLock) hideBalances();
  }, [showLock, hideBalances]);

  // The window flag follows the stored setting (MainActivity set it from the native copy at launch).
  useEffect(() => {
    if (native) void auth.setSecureWindow(settingsRef.current.enabled);
  }, [auth, native]);

  useEffect(() => {
    let live = true;
    auth.isAvailable().then(
      (a) => live && setAvailability(a),
      () => live && setAvailability({ available: false, reason: 'UNSUPPORTED' }),
    );
    return () => {
      live = false;
    };
  }, [auth]);

  // Time away: wall clock at hide, compared at show. A hide while the prompt is open is the
  // prompt's own (Android 7-9 shows its PIN screen as another activity) and does not count.
  useEffect(() => {
    if (!active) return;
    const onVisibility = () => {
      if (promptingRef.current) {
        // Kept for when the prompt settles: a Settings prompt runs while unlocked, and a hide
        // then must still start the timeout.
        promptHiddenAtRef.current = isHidden() ? clock.current() : null;
        return;
      }
      const at = clock.current();
      if (isHidden()) {
        dispatch({ type: 'hidden', now: at });
        // While a refresh runs the person may step out to read an SMS: the provider page under
        // the cover would hide the OTP box on return, so nothing is covered until it ends.
        if (!refreshBusyRef.current) setCovered(true);
        return;
      }
      flushSync(() => {
        dispatch({ type: 'shown', now: at, timeoutMs: settingsRef.current.timeoutMs, refreshBusy: refreshBusyRef.current });
        setCovered(false);
      });
      setPromptRequest((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      setCovered(false);
    };
  }, [active]);

  // A lock held for a refresh shows once the refresh ends; a refresh that ends while the app is
  // away covers it until it returns.
  useEffect(() => {
    if (refreshBusy) return;
    dispatch({ type: 'refresh-idle' });
    // The page's visibility is the outside state this syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (active && isHidden()) setCovered(true);
  }, [refreshBusy, active]);

  // Leaving the unlocked state ends a pending "turn it off?" offer, and leaving the lock screen
  // drops its password mode and note. Adjusted during render, as React advises.
  const [seen, setSeen] = useState({ status: state.status, showLock });
  if (seen.status !== state.status || seen.showLock !== showLock) {
    setSeen({ status: state.status, showLock });
    if (state.status !== 'unlocked') setOfferOff(false);
    if (!showLock) {
      setPasswordMode(false);
      setNote(null);
    }
  }

  /** The prompt's result, or null when it was abandoned (signed out meanwhile). */
  const runPrompt = useCallback(async (): Promise<AuthResult | null> => {
    if (promptingRef.current) return { ok: false, reason: 'ERROR' };
    const gen = promptGenRef.current;
    promptingRef.current = true;
    let r: AuthResult;
    try {
      const raw = await auth.authenticate({ title: t('appLock.promptTitle'), subtitle: t('appLock.promptSubtitle') });
      r = raw && raw.ok === true ? { ok: true } : { ok: false, reason: raw && raw.ok === false ? raw.reason : 'ERROR' };
    } catch {
      r = { ok: false, reason: 'ERROR' };
    }
    if (gen !== promptGenRef.current) return null;
    promptingRef.current = false;
    const hiddenAt = promptHiddenAtRef.current;
    promptHiddenAtRef.current = null;
    if (hiddenAt !== null && isHidden()) {
      dispatch({ type: 'hidden', now: hiddenAt });
      setCovered(true);
    }
    return r;
  }, [auth]);

  const unlockWithPrompt = useCallback(async () => {
    if (promptingRef.current) return;
    setBusy(true);
    setNote(null);
    const r = await runPrompt();
    if (!r) return;
    setBusy(false);
    if (r.ok) {
      dispatch({ type: 'unlocked' });
      return;
    }
    if (r.reason === 'NO_SCREEN_LOCK') {
      setPasswordMode(true);
      return;
    }
    if (r.reason === 'LOCKOUT') {
      setNote('lockout');
      return;
    }
    // A prompt that cannot work any more (the computer's PIN removed, the phone's screen lock
    // unusable) leaves the account password as the way in, which is still a check.
    const gen = promptGenRef.current;
    const a = await auth.isAvailable().catch((): Availability => ({ available: false, reason: 'UNSUPPORTED' }));
    if (gen !== promptGenRef.current) return;
    setAvailability(a);
    if (!a.available) setPasswordMode(true);
    else if (r.reason === 'ERROR') setNote('error');
  }, [auth, runPrompt]);

  // Entering the lock, and each return to the app while locked: the prompt opens by itself, once.
  useEffect(() => {
    if (!showLock || isHidden()) return;
    const frame = requestAnimationFrame(() => {
      if (!passwordModeRef.current && !isHidden()) void unlockWithPrompt();
    });
    return () => cancelAnimationFrame(frame);
  }, [showLock, promptRequest, unlockWithPrompt]);

  const save = useCallback(
    (next: AppLockSettings): boolean => {
      if (!writeSettings(storage, next)) return false;
      settingsRef.current = next;
      setSettings(next);
      return true;
    },
    [storage],
  );

  const turnOff = useCallback(async (): Promise<boolean> => {
    const next: AppLockSettings = native ? { ...settingsRef.current, enabled: false } : { ...settingsRef.current, desktop: false };
    if (!save(next)) return false;
    dispatch({ type: 'disabled' });
    if (native) await auth.setSecureWindow(false);
    return true;
  }, [auth, native, save]);

  const setLockOn = useCallback(
    async (on: boolean): Promise<LockChange> => {
      if (promptingRef.current) return 'BUSY';
      if (on) {
        const a = await auth.isAvailable().catch((): Availability => ({ available: false, reason: 'UNSUPPORTED' }));
        setAvailability(a);
        if (!a.available) return 'UNAVAILABLE';
      }
      const r = await runPrompt();
      if (!r) return 'BUSY';
      if (!r.ok) {
        // The screen lock or authenticator is gone: the lock screen's password check is the way off.
        const gone =
          !on &&
          (r.reason === 'NO_SCREEN_LOCK' ||
            (r.reason === 'ERROR' && !(await auth.isAvailable().then((a) => a.available, () => false))));
        if (gone) {
          dispatch({ type: 'lock-now' });
          return 'PASSWORD_NEEDED';
        }
        return r.reason;
      }
      if (!on) return (await turnOff()) ? 'ok' : 'SAVE_FAILED';
      const next: AppLockSettings = native ? { ...settingsRef.current, enabled: true } : { ...settingsRef.current, desktop: true };
      // FLAG_SECURE first: a lock that is on is never left without it.
      if (native && !(await auth.setSecureWindow(true))) return 'SAVE_FAILED';
      if (!save(next)) {
        if (native) await auth.setSecureWindow(false);
        return 'SAVE_FAILED';
      }
      dispatch({ type: 'enabled' });
      return 'ok';
    },
    [auth, native, runPrompt, save, turnOff],
  );

  const setTimeoutMs = useCallback((ms: number) => save({ ...settingsRef.current, timeoutMs: ms }), [save]);

  const onPassword = useCallback(
    async (password: string) => {
      if (!verifyPassword || promptingRef.current) return;
      const gen = promptGenRef.current;
      promptingRef.current = true;
      setBusy(true);
      setNote(null);
      // A throw or no answer in time could not check: still locked, with a different note.
      const answer = await withTimeout(
        Promise.resolve()
          .then(() => verifyPassword(password))
          .then((v): boolean | 'failed' => v === true, (): 'failed' => 'failed'),
        PASSWORD_CHECK_TIMEOUT_MS,
        'failed' as const,
      );
      const ok = answer === true;
      if (gen !== promptGenRef.current) return;
      promptingRef.current = false;
      const hiddenAt = promptHiddenAtRef.current;
      promptHiddenAtRef.current = null;
      setBusy(false);
      if (!ok) {
        setNote(answer === 'failed' ? 'check-failed' : 'wrong-password');
        return;
      }
      flushSync(() => {
        dispatch({ type: 'unlocked' });
        setOfferOff(true);
      });
      // A hide while the check ran still starts the timeout.
      if (hiddenAt !== null && isHidden()) {
        dispatch({ type: 'hidden', now: hiddenAt });
        setCovered(true);
      }
    },
    [verifyPassword],
  );

  const onTurnOff = useCallback(async () => {
    setBusy(true);
    setNote(null);
    const ok = await turnOff();
    setBusy(false);
    if (ok) setOfferOff(false);
    else setNote('turn-off-failed');
  }, [turnOff]);

  const [signingOut, setSigningOut] = useState(false);
  const onSignOutClick = useCallback(() => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    setNote(null);
    void Promise.resolve()
      .then(onSignOut)
      .then(
        () => true,
        () => false,
      )
      .then((ok) => {
        signingOutRef.current = false;
        setSigningOut(false);
        if (!ok) setNote('sign-out-failed');
      });
  }, [onSignOut]);

  const value = useMemo<AppLockContextValue>(
    () => ({ native, settings, active, status: state.status, availability, setLockOn, setTimeoutMs }),
    [native, settings, active, state.status, availability, setLockOn, setTimeoutMs],
  );

  const mode: LockScreenMode = showOffer ? 'offer-off' : passwordMode ? 'password' : 'prompt';
  return (
    <AppLockContext.Provider value={value}>
      {children}
      {showLock || showOffer ? (
        <LockLayer>
          <LockScreen
            native={native}
            mode={mode}
            note={note}
            busy={busy}
            signingOut={signingOut}
            canCheckPassword={Boolean(verifyPassword)}
            onUnlock={() => void unlockWithPrompt()}
            onSignOut={onSignOutClick}
            onPassword={(pw) => void onPassword(pw)}
            onTurnOff={() => void onTurnOff()}
            onKeepOn={() => {
              setNote(null);
              setOfferOff(false);
            }}
          />
        </LockLayer>
      ) : showCover ? (
        <LockLayer>
          <div data-testid="app-lock-cover" className="fixed inset-0 z-[100] bg-background" />
        </LockLayer>
      ) : null}
    </AppLockContext.Provider>
  );
}

const LAYER_EVENTS = ['pointerdown', 'mousedown', 'touchstart', 'focusin', 'focusout'] as const;

/**
 * The lock screen's own layer in <body>. While it is up, every other child of <body> (the app,
 * and any dialog, menu or toast portalled there) is inert and hidden from assistive technology,
 * so nothing behind the lock can be focused, typed into or read out.
 */
function LockLayer({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useIsoLayoutEffect(() => {
    const el = document.createElement('div');
    el.setAttribute('data-app-lock-layer', '');
    document.body.appendChild(el);
    const stop = (e: Event) => e.stopPropagation();
    for (const type of LAYER_EVENTS) el.addEventListener(type, stop);
    const swallowKeys = (e: KeyboardEvent) => {
      if (e.target instanceof Node && el.contains(e.target)) return;
      e.stopImmediatePropagation();
      if (e.key === 'Tab') {
        const controls = el.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])');
        const target = e.shiftKey ? controls[controls.length - 1] : controls[0];
        if (target) {
          e.preventDefault();
          target.focus();
        }
      }
    };
    window.addEventListener('keydown', swallowKeys, true);
    const others = Array.from(document.body.children).filter((c): c is HTMLElement => c !== el && c instanceof HTMLElement);
    const changed: { node: HTMLElement; inert: boolean; hidden: boolean }[] = [];
    for (const node of others) {
      const inert = !node.inert;
      const hidden = node.getAttribute('aria-hidden') !== 'true';
      if (inert) node.inert = true;
      if (hidden) node.setAttribute('aria-hidden', 'true');
      changed.push({ node, inert, hidden });
    }
    const before = document.activeElement instanceof HTMLElement && !el.contains(document.activeElement) ? document.activeElement : null;
    before?.blur();
    setHost(el);
    return () => {
      window.removeEventListener('keydown', swallowKeys, true);
      for (const { node, inert, hidden } of changed) {
        if (inert) node.inert = false;
        if (hidden) node.removeAttribute('aria-hidden');
      }
      el.remove();
      setHost(null);
      // Back to where the person was, or the page's main content.
      const target = before?.isConnected ? before : document.querySelector<HTMLElement>('main');
      if (target) {
        if (target.tagName === 'MAIN' && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
        target.focus({ preventScroll: true });
      }
    };
  }, []);
  return host ? createPortal(children, host) : null;
}

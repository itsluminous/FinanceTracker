'use client';

import { useId, useState } from 'react';
import { Label } from '@/components/ui/label';
import { useAppLock, type LockChange } from '@/components/app-lock/app-lock-provider';
import { TIMEOUT_CHOICES_MS } from '@/lib/app-lock/settings';
import { t, type MessageKey } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const TIMEOUT_TEXT: Record<number, MessageKey> = {
  0: 'appLock.timeout.now',
  60_000: 'appLock.timeout.one',
  300_000: 'appLock.timeout.five',
  900_000: 'appLock.timeout.fifteen',
};

const CHANGE_TEXT: Record<Exclude<LockChange, 'ok'>, MessageKey> = {
  BUSY: 'appLock.change.busy',
  UNAVAILABLE: 'appLock.change.unavailable',
  PASSWORD_NEEDED: 'appLock.change.passwordNeeded',
  SAVE_FAILED: 'appLock.change.saveFailed',
  CANCELLED: 'appLock.change.cancelled',
  LOCKOUT: 'appLock.change.lockout',
  NO_SCREEN_LOCK: 'appLock.change.noScreenLock',
  ERROR: 'appLock.change.error',
};

/** A switch: a button with role="switch", so a screen reader says on or off. */
function Switch({ id, checked, disabled, onToggle, describedBy }: { id: string; checked: boolean; disabled?: boolean; onToggle: () => void; describedBy?: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={onToggle}
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border-2 border-transparent transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:opacity-50',
        checked ? 'bg-brand' : 'border-muted-foreground bg-muted',
      )}
    >
      <span className={cn('inline-block h-6 w-6 rounded-full bg-background shadow transition-transform', checked ? 'translate-x-5' : 'translate-x-0')} />
    </button>
  );
}

/** Settings > App lock. Off by default. On a desktop browser it has its own switch. */
export function AppLockSettings() {
  const lock = useAppLock();
  const base = useId();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const on = lock.active;
  const unavailable = lock.availability !== null && !lock.availability.available;
  const noScreenLock = lock.availability !== null && !lock.availability.available && lock.availability.reason === 'NO_SCREEN_LOCK';

  const toggle = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const result = await lock.setLockOn(!on);
    setBusy(false);
    if (result === 'ok') setMessage({ text: t(on ? 'appLock.change.off' : 'appLock.change.on'), error: false });
    else if (result !== 'CANCELLED') setMessage({ text: t(CHANGE_TEXT[result]), error: true });
  };

  const pickTimeout = (ms: number) => {
    setMessage(lock.setTimeoutMs(ms) ? null : { text: t('appLock.change.saveFailed'), error: true });
  };

  const switchLabel = lock.native ? t('appLock.switchNative') : t('appLock.switchWeb');
  const help = lock.native ? t('appLock.helpNative') : t('appLock.helpWeb');
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h1 className="text-[22px] font-bold">{t('settings.appLock')}</h1>
        <p className="text-muted-foreground">{t('appLock.intro')}</p>
      </div>
      <div className="flex items-start justify-between gap-4 rounded-lg border border-border p-4">
        <div className="space-y-1">
          <Label htmlFor={`${base}-switch`} className="text-base font-semibold">
            {switchLabel}
          </Label>
          <p id={`${base}-help`} className="text-sm text-muted-foreground">
            {help}
          </p>
          {!on && unavailable ? (
            <p className="text-sm font-medium">{noScreenLock ? t('appLock.needScreenLock') : lock.native ? t('appLock.needScreenLock') : t('appLock.noAuthenticator')}</p>
          ) : null}
        </div>
        <Switch id={`${base}-switch`} checked={on} disabled={busy || (!on && unavailable)} onToggle={() => void toggle()} describedBy={`${base}-help`} />
      </div>
      {message?.error ? (
        <p role="alert" className="text-sm font-medium text-destructive-text">
          {message.text}
        </p>
      ) : null}
      {/* Always mounted, so a new success message is read out. */}
      <p role="status" className="text-sm font-medium text-brand empty:hidden">
        {message && !message.error ? message.text : null}
      </p>
      <fieldset className="space-y-2" disabled={!on || busy}>
        <legend className="text-base font-semibold">{t('appLock.timeoutTitle')}</legend>
        <p className="text-sm text-muted-foreground">{t('appLock.timeoutBody')}</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {TIMEOUT_CHOICES_MS.map((ms) => (
            <label
              key={ms}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                !on && 'cursor-not-allowed opacity-60',
              )}
            >
              <input type="radio" name={`${base}-timeout`} value={ms} checked={lock.settings.timeoutMs === ms} onChange={() => pickTimeout(ms)} className="h-4 w-4 accent-[hsl(var(--brand))]" />
              {t(TIMEOUT_TEXT[ms])}
            </label>
          ))}
        </div>
      </fieldset>
      <section aria-labelledby={`${base}-screens`} className="space-y-2 rounded-lg border border-border bg-muted/40 p-4">
        <h2 id={`${base}-screens`} className="text-base font-semibold">
          {t('appLock.screenshotsTitle')}
        </h2>
        <p className="text-sm">{lock.native ? (lock.settings.enabled ? t('appLock.screenshotsOnNative') : t('appLock.screenshotsOffNative')) : t('appLock.screenshotsWeb')}</p>
      </section>
      <p className="text-sm text-muted-foreground">{t('appLock.separateFromVault')}</p>
    </div>
  );
}

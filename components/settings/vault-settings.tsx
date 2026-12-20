'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { KeyRound, Lock, LockOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormError, KeepUnlocked, SecretInput, shownByNotice, UnlockForm, vaultErrorText } from '@/components/vault/vault-forms';
import { useVault, VaultActionFailed } from '@/components/vault/vault-provider';
import { t } from '@/lib/i18n';
import { MIN_PASSPHRASE_CODE_POINTS } from '@/lib/vault';

const MIN = String(MIN_PASSPHRASE_CODE_POINTS);

function SetupForm() {
  const vault = useVault();
  const base = useId();
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = `${base}-error`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await vault.setup(passphrase, confirm, loginPassword, keep);
    } catch (err) {
      setLoginPassword('');
      if (!shownByNotice(err)) setError(vaultErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4" aria-label={t('vault.setupTitle')}>
      <SecretInput
        id={`${base}-new`}
        label={t('vault.newPassphrase')}
        value={passphrase}
        onChange={setPassphrase}
        autoComplete="new-password"
        hint={t('vault.passphraseRule', { min: MIN })}
        disabled={busy}
      />
      <SecretInput id={`${base}-confirm`} label={t('vault.confirmPassphrase')} value={confirm} onChange={setConfirm} autoComplete="new-password" disabled={busy} />
      <SecretInput
        id={`${base}-login`}
        label={t('vault.loginPassword')}
        value={loginPassword}
        onChange={setLoginPassword}
        autoComplete="current-password"
        hint={t('vault.loginPasswordHint')}
        disabled={busy}
        describedBy={error ? errorId : undefined}
      />
      <KeepUnlocked id={`${base}-keep`} checked={keep} onChange={setKeep} disabled={busy} />
      <FormError id={errorId} text={error} />
      <Button type="submit" disabled={busy || !passphrase || !confirm || !loginPassword}>
        {busy ? t('vault.creating') : t('vault.create')}
      </Button>
    </form>
  );
}

/**
 * The change form, shown only after the person taps Change passphrase. Focus starts in Current
 * passphrase. Cancel or Escape closes it, and a save closes it. The page puts focus back on the
 * button that opened it.
 */
function ChangeForm({ onClose }: { onClose: (saved: boolean) => void }) {
  const vault = useVault();
  const base = useId();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // A wrong current passphrase is shown under its own box. Any other failure shows at the end.
  const [wrongCurrent, setWrongCurrent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = `${base}-error`;
  const currentRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    currentRef.current?.focus();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setWrongCurrent(false);
    setError(null);
    try {
      await vault.changePassphrase(current, next, confirm, loginPassword);
      onClose(true);
    } catch (err) {
      setCurrent('');
      setLoginPassword('');
      if (err instanceof VaultActionFailed && err.code === 'wrong_passphrase') setWrongCurrent(true);
      else if (!shownByNotice(err)) setError(vaultErrorText(err));
      // Current passphrase was cleared, so the save button is off. Focus goes to the box to type in again.
      currentRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) {
          e.preventDefault();
          onClose(false);
        }
      }}
      className="space-y-4 rounded-lg border border-border bg-muted/40 p-4"
      aria-labelledby={`${base}-title`}
    >
      <h2 id={`${base}-title`} className="text-base font-semibold">
        {t('vault.changeTitle')}
      </h2>
      <SecretInput
        id={`${base}-current`}
        label={t('vault.currentPassphrase')}
        value={current}
        onChange={setCurrent}
        autoComplete="current-password"
        disabled={busy}
        error={wrongCurrent ? t('vault.error.wrongPassphrase') : null}
        inputRef={currentRef}
      />
      <SecretInput
        id={`${base}-new`}
        label={t('vault.newPassphrase')}
        value={next}
        onChange={setNext}
        autoComplete="new-password"
        hint={t('vault.passphraseRule', { min: MIN })}
        disabled={busy}
      />
      <SecretInput id={`${base}-confirm`} label={t('vault.confirmPassphrase')} value={confirm} onChange={setConfirm} autoComplete="new-password" disabled={busy} />
      <SecretInput
        id={`${base}-login`}
        label={t('vault.loginPassword')}
        value={loginPassword}
        onChange={setLoginPassword}
        autoComplete="off"
        hint={t('vault.loginPasswordHint')}
        disabled={busy}
        describedBy={error ? errorId : undefined}
      />
      <FormError id={errorId} text={error} />
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy || !current || !next || !confirm || !loginPassword}>
          {busy ? t('vault.changing') : t('vault.saveNew')}
        </Button>
        <Button type="button" variant="outline" onClick={() => onClose(false)} disabled={busy}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

function ResetDialog({ open, onOpenChange, onReturnFocus }: { open: boolean; onOpenChange: (open: boolean) => void; onReturnFocus: () => void }) {
  const vault = useVault();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reset = async () => {
    setBusy(true);
    setError(null);
    try {
      await vault.reset();
      onOpenChange(false);
    } catch (err) {
      if (!shownByNotice(err)) setError(vaultErrorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => (busy ? undefined : onOpenChange(o))}>
      <DialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onReturnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('vault.resetTitle')}</DialogTitle>
          <DialogDescription>{t('vault.resetBody')}</DialogDescription>
        </DialogHeader>
        <FormError text={error} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" onClick={() => void reset()} disabled={busy}>
            {busy ? t('vault.resetting') : t('vault.resetConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Settings > Vault: set up, unlock, lock, change the passphrase, or start over. */
export function VaultSettings() {
  const vault = useVault();
  const [resetWanted, setResetOpen] = useState(false);
  const status = vault.status;
  // The dialog shows only while the vault is locked, so it never acts on a vault that changed state.
  const resetOpen = resetWanted && status === 'locked';
  // The change form stays hidden until the person asks for it. It and its saved message belong to
  // one unlock: when the vault locks, both go, so the next unlock starts with the form closed.
  const [changeOpen, setChangeOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  const [shownFor, setShownFor] = useState(status);
  if (shownFor !== status) {
    setShownFor(status);
    if (status !== 'unlocked') {
      setChangeOpen(false);
      setChanged(false);
    }
  }
  const changeRef = useRef<HTMLButtonElement>(null);
  const focusChange = useRef(false);
  const openChange = () => {
    setChanged(false);
    setChangeOpen(true);
  };
  const closeChange = (saved: boolean) => {
    setChangeOpen(false);
    setChanged(saved);
    focusChange.current = true;
  };
  // Cancel, Escape or a save removes the form. Focus goes back to the button that opened it.
  useEffect(() => {
    if (changeOpen || !focusChange.current) return;
    focusChange.current = false;
    changeRef.current?.focus();
  }, [changeOpen]);
  // Unlock, create, lock now and start over each remove the control that had focus. Focus
  // then goes to the status line, so a keyboard or screen reader user keeps their place.
  const statusRef = useRef<HTMLDivElement>(null);
  const forgotRef = useRef<HTMLButtonElement>(null);
  const returnFromReset = () => (forgotRef.current?.isConnected ? forgotRef.current : statusRef.current)?.focus();
  const shownStatus = useRef(status);
  useEffect(() => {
    if (shownStatus.current === status) return;
    const fromLoading = shownStatus.current === 'loading';
    shownStatus.current = status;
    // The first load is not a user action: focus stays at the top of the page.
    if (fromLoading) return;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost) statusRef.current?.focus();
  }, [status]);

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h1 className="text-[22px] font-bold">{t('settings.vault')}</h1>
        <p className="text-muted-foreground">{t('vault.intro')}</p>
      </div>
      <div ref={statusRef} tabIndex={-1} role="status" className="flex items-center gap-2 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring border border-border bg-muted/40 px-3 py-2 text-sm font-medium">
        {status === 'unlocked' ? <LockOpen className="h-4 w-4 text-brand" aria-hidden="true" /> : status === 'locked' ? <Lock className="h-4 w-4" aria-hidden="true" /> : <KeyRound className="h-4 w-4" aria-hidden="true" />}
        <span>{t(`vault.status.${status}`)}</span>
      </div>
      <FormError text={vault.notice ? vaultErrorText(new VaultActionFailed(vault.notice)) : null} />
      {status === 'loading' || status === 'signed_out' ? null : status === 'error' ? (
        <Button variant="outline" onClick={() => void vault.reload()}>
          {t('common.tryAgain')}
        </Button>
      ) : status === 'absent' ? (
        <section className="space-y-3" aria-labelledby="vault-setup-title">
          <h2 id="vault-setup-title" className="text-base font-semibold">
            {t('vault.setupTitle')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('vault.setupBody')}</p>
          <SetupForm />
        </section>
      ) : status === 'locked' ? (
        <section className="space-y-3" aria-labelledby="vault-unlock-title">
          <h2 id="vault-unlock-title" className="text-base font-semibold">
            {t('vault.unlockTitle')}
          </h2>
          <UnlockForm />
          <Button ref={forgotRef} variant="link" className="h-auto px-0 text-muted-foreground" onClick={() => setResetOpen(true)}>
            {t('vault.forgot')}
          </Button>
          <ResetDialog open={resetOpen} onOpenChange={setResetOpen} onReturnFocus={returnFromReset} />
        </section>
      ) : (
        <>
          <section className="space-y-2">
            <p className="text-sm text-muted-foreground">{vault.keepUnlocked ? t('vault.autoLockLong') : t('vault.autoLockShort')}</p>
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" onClick={vault.lock}>
                <Lock className="mr-2 h-4 w-4" aria-hidden="true" />
                {t('vault.lockNow')}
              </Button>
              {changeOpen ? null : (
                <Button ref={changeRef} variant="outline" onClick={openChange}>
                  <KeyRound className="mr-2 h-4 w-4" aria-hidden="true" />
                  {t('vault.change')}
                </Button>
              )}
            </div>
            {/* Always mounted, so "Passphrase changed" is read out. */}
            <p role="status" className="text-sm font-medium text-brand empty:hidden">
              {changed ? t('vault.changed') : null}
            </p>
          </section>
          {changeOpen ? <ChangeForm onClose={closeChange} /> : null}
        </>
      )}
    </div>
  );
}

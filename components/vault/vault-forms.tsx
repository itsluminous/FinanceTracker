'use client';

import { useId, useState, type FormEvent, type Ref } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useVault, VaultActionFailed, type VaultActionError } from '@/components/vault/vault-provider';
import { MIN_PASSPHRASE_CODE_POINTS } from '@/lib/vault';
import { t, type MessageKey } from '@/lib/i18n';

const ERROR_TEXT: Record<VaultActionError, MessageKey> = {
  signed_out: 'vault.error.signedOut',
  wrong_passphrase: 'vault.error.wrongPassphrase',
  weak_passphrase: 'vault.error.weakPassphrase',
  passphrase_mismatch: 'vault.error.mismatch',
  login_password_required: 'vault.error.loginPasswordRequired',
  same_as_login: 'vault.error.sameAsLogin',
  login_wrong: 'vault.error.loginWrong',
  interrupted: 'vault.error.interrupted',
  conflict: 'vault.error.conflict',
  missing: 'vault.error.missing',
  save_failed: 'vault.error.saveFailed',
  reset_failed: 'vault.error.resetFailed',
  reset_cap_not_kept: 'vault.error.resetCapNotKept',
  crypto_failed: 'vault.error.cryptoFailed',
};

/** A failure the vault page's notice already shows, because the form may have unmounted. */
export function shownByNotice(e: unknown): boolean {
  return e instanceof VaultActionFailed && e.reloaded;
}

/** The sentence for a failed vault action. Anything unexpected reads as a save failure. */
export function vaultErrorText(e: unknown): string {
  return t(ERROR_TEXT[e instanceof VaultActionFailed ? e.code : 'save_failed'], { min: String(MIN_PASSPHRASE_CODE_POINTS) });
}

export function FormError({ id, text }: { id?: string; text: string | null }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-sm font-medium text-destructive-text">
      {text}
    </p>
  );
}

/** A labelled password box. The value is never put anywhere but this input. */
export function SecretInput({
  id,
  label,
  value,
  onChange,
  autoComplete,
  hint,
  disabled,
  describedBy,
  error,
  inputRef,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  hint?: string;
  disabled?: boolean;
  describedBy?: string;
  /** A message about this box, shown right under it and read out. Marks the box invalid. */
  error?: string | null;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const described = [error ? errorId : null, hint ? hintId : null, describedBy ?? null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        ref={inputRef}
        id={id}
        type="password"
        autoComplete={autoComplete}
        spellCheck={false}
        value={value}
        readOnly={disabled}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        className={error ? 'border-2 border-destructive-text' : undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      <FormError id={errorId} text={error ?? null} />
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function KeepUnlocked({ id, checked, onChange, disabled }: { id: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start gap-2">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(v) => onChange(v === true)} className="mt-0.5" aria-describedby={`${id}-hint`} />
      <div>
        <Label htmlFor={id}>{t('vault.keepUnlocked')}</Label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {t('vault.keepUnlockedHint')}
        </p>
      </div>
    </div>
  );
}

/** Unlock with the passphrase. Used on the Vault page and inside the Accounts dialogs. */
export function UnlockForm({ onUnlocked }: { onUnlocked?: () => void }) {
  const vault = useVault();
  const base = useId();
  const [passphrase, setPassphrase] = useState('');
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = `${base}-error`;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !passphrase) return;
    setBusy(true);
    setError(null);
    try {
      await vault.unlock(passphrase, keep);
      setPassphrase('');
      onUnlocked?.();
    } catch (err) {
      setPassphrase('');
      setError(vaultErrorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3" aria-label={t('vault.unlockTitle')}>
      <SecretInput
        id={`${base}-passphrase`}
        label={t('vault.passphrase')}
        value={passphrase}
        onChange={setPassphrase}
        autoComplete="current-password"
        disabled={busy}
        describedBy={error ? errorId : undefined}
      />
      <KeepUnlocked id={`${base}-keep`} checked={keep} onChange={setKeep} disabled={busy} />
      <FormError id={errorId} text={error} />
      <Button type="submit" disabled={busy || !passphrase}>
        {busy ? t('vault.unlocking') : t('vault.unlock')}
      </Button>
    </form>
  );
}

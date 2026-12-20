'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Pencil, PlusCircle, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useSession } from '@/components/auth-handler';
import { useSettingsFamily } from '@/components/settings/settings-shell';
import { LoginModeControl } from '@/components/settings/login-mode-control';
import { TypedAccountsSection } from '@/components/settings/typed-accounts-section';
import { FormError, UnlockForm, vaultErrorText } from '@/components/vault/vault-forms';
import { useVault, VaultActionFailed } from '@/components/vault/vault-provider';
import {
  createProviderLogin,
  deleteProviderLogin,
  listProviderLogins,
  updateProviderLogin,
  type ProviderLogin,
} from '@/lib/db/provider-logins';
import type { Db, DbErrorCode } from '@/lib/db/types';
import { t, type MessageKey } from '@/lib/i18n';
import {
  PROVIDER_CATEGORIES,
  categoryById,
  defaultLoginMode,
  loginCategory,
  offeredLoginModes,
  pickableCategories,
  providerById,
  providersIn,
  type LoginMode,
  type ProviderEntry,
  type ProviderYield,
  type SecretField,
} from '@/lib/providers/registry';
import { PAGES } from '@/lib/routes';
import { appPolicyStore } from '@/lib/refresh-ui/app-policy-store';
import { capHoldFor, holdCapOnDelete, policyToKeep, type CapHold } from '@/lib/refresh-ui/deleted-cap-hold';
import { MAX_FIELD_BYTES, toSecretRow, type SecretRowColumns, type UnlockedVault } from '@/lib/vault';

const LABEL_MAX = 100;

const YIELD_TEXT: Record<ProviderYield, MessageKey> = {
  bank_balance: 'providers.yield.bankBalance',
  fixed_deposit: 'providers.yield.fixedDeposit',
  holding_value: 'providers.yield.holdingValue',
  units: 'providers.yield.units',
  nav: 'providers.yield.nav',
  maturity: 'providers.yield.maturity',
};

function dbErrorText(error: DbErrorCode): string {
  if (error === 'network') return t('accounts.error.network');
  if (error === 'not_found') return t('accounts.error.gone');
  return t('accounts.error.saveFailed');
}

function newLoginId(): string {
  return crypto.randomUUID();
}

/** Encrypts each typed field, bound to this login and field. The values leave only as ciphertext. */
async function encryptFields(vault: UnlockedVault, loginId: string, values: Partial<Record<SecretField, string>>): Promise<SecretRowColumns[]> {
  const rows: SecretRowColumns[] = [];
  for (const [field, value] of Object.entries(values) as [SecretField, string][]) {
    if (!value) continue;
    rows.push(toSecretRow(loginId, field, await vault.encryptField(loginId, field, value)));
  }
  return rows;
}

function fieldProblem(provider: ProviderEntry, values: Partial<Record<SecretField, string>>, requireAll: boolean): string | null {
  for (const spec of provider.secretFields) {
    const v = values[spec.field] ?? '';
    if (requireAll && v.length === 0) return t('accounts.error.fieldMissing', { field: t(spec.label) });
    if (new TextEncoder().encode(v).length > MAX_FIELD_BYTES) return t('accounts.error.fieldLong', { field: t(spec.label) });
  }
  return null;
}

function labelProblem(label: string): string | null {
  const n = label.trim().length;
  if (n === 0) return t('accounts.error.labelMissing');
  if (n > LABEL_MAX) return t('accounts.error.labelLong', { max: String(LABEL_MAX) });
  return null;
}

/** Inside a dialog: the vault must be open before a field can be encrypted. */
function VaultGate({ children }: { children: React.ReactNode }) {
  const vault = useVault();
  if (vault.status === 'unlocked') return <>{children}</>;
  if (vault.status === 'absent') {
    return (
      <div className="space-y-2 rounded-lg border border-dashed border-border p-3 text-sm">
        <p>{t('accounts.needVault')}</p>
        <Link href={PAGES.settingsVault} className="inline-flex min-h-6 items-center font-medium text-brand underline underline-offset-4">
          {t('accounts.openVault')}
        </Link>
      </div>
    );
  }
  if (vault.status === 'locked') {
    return (
      <div className="space-y-2 rounded-lg border border-dashed border-border p-3">
        <p className="text-sm">{t('accounts.unlockFirst')}</p>
        <UnlockForm />
      </div>
    );
  }
  return <p className="text-sm text-muted-foreground">{t('accounts.vaultUnavailable')}</p>;
}

function SecretFields({
  provider,
  values,
  onChange,
  keepHint,
  disabled,
  idBase,
}: {
  provider: ProviderEntry;
  values: Partial<Record<SecretField, string>>;
  onChange: (field: SecretField, value: string) => void;
  keepHint: boolean;
  disabled: boolean;
  idBase: string;
}) {
  return (
    <>
      {provider.secretFields.map((spec) => {
        const id = `${idBase}-${spec.field}`;
        return (
          <div key={spec.field} className="space-y-1.5">
            <Label htmlFor={id}>{t(spec.label)}</Label>
            <Input
              id={id}
              type={spec.input}
              autoComplete={spec.autoComplete}
              spellCheck={false}
              value={values[spec.field] ?? ''}
              readOnly={disabled}
              aria-describedby={keepHint ? `${id}-hint` : undefined}
              onChange={(e) => onChange(spec.field, e.target.value)}
            />
            {keepHint ? (
              <p id={`${id}-hint`} className="text-xs text-muted-foreground">
                {t('accounts.keepBlank')}
              </p>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

const MODE_NAME: Record<LoginMode, MessageKey> = {
  user_types: 'accounts.loginMode.user_types',
  autofill: 'accounts.loginMode.autofill',
  auto: 'accounts.loginMode.auto',
};
const MODE_BODY: Record<LoginMode, MessageKey> = {
  user_types: 'accounts.loginMode.user_typesBody',
  autofill: 'accounts.loginMode.autofillBody',
  auto: 'accounts.loginMode.autoBody',
};

/** The mode a new login is saved at: the one picked, if this provider offers it, else the default. */
function chosenMode(provider: ProviderEntry, picked: LoginMode | null): LoginMode {
  return picked !== null && offeredLoginModes(provider).includes(picked) ? picked : defaultLoginMode(provider);
}

/**
 * "How the app logs in" in the Add dialog, for a provider whose reader can fill (HDFC, PNB). Under
 * a hold left by a capped login of this bank deleted on this device, the new login is saved at
 * typing whatever is picked, so the choice is not offered and a line says why (D1-C3).
 */
const heldLineId = (idBase: string) => `${idBase}-mode-held`;
/** What the Add dialog shows for a hold: the radios, the paused line, or the unreadable-record line. */
const holdKind = (h: CapHold | null) => (!h ? 'none' : h.promptAt === null ? 'unchecked' : 'held');

function AddLoginMode({ provider, mode, onChange, busy, held, idBase }: { provider: ProviderEntry; mode: LoginMode; onChange: (m: LoginMode) => void; busy: boolean; held: CapHold | null; idBase: string }) {
  const offered = offeredLoginModes(provider);
  if (offered.length < 2) return null;
  const noteId = `${idBase}-mode-hdfc`;
  if (held) {
    return (
      <div className="space-y-1" role="group" aria-labelledby={`${idBase}-mode-held-title`}>
        <p id={`${idBase}-mode-held-title`} className="text-sm font-medium">{t('accounts.loginMode.title')}</p>
        <p id={heldLineId(idBase)} className="text-sm" data-testid="add-login-mode-held">
          {held.promptAt !== null ? t('accounts.loginMode.addHeld') : t('accounts.loginMode.addHeldUnchecked')}
        </p>
      </div>
    );
  }
  return (
    <fieldset className="space-y-2" aria-describedby={provider.id === 'hdfc' ? noteId : undefined}>
      <legend className="text-sm font-medium">{t('accounts.loginMode.title')}</legend>
      <div className="grid gap-2">
        {offered.map((m) => (
          <label key={m} className="flex min-h-11 cursor-pointer items-start gap-2.5 rounded-md border border-border p-2.5 has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[[aria-disabled=true]]:cursor-not-allowed">
            {/* Not disabled while saving: that drops focus from the radio Enter was pressed on (D1-A4). */}
            <input
              type="radio"
              name={`${idBase}-mode`}
              value={m}
              checked={mode === m}
              onChange={() => {
                if (!busy) onChange(m);
              }}
              aria-disabled={busy || undefined}
              aria-labelledby={`${idBase}-mode-${m}-name`}
              aria-describedby={`${idBase}-mode-${m}`}
              className="mt-0.5 h-4 w-4 accent-[hsl(var(--brand))] aria-disabled:opacity-50"
            />
            <span className="min-w-0">
              <span id={`${idBase}-mode-${m}-name`} className="block text-sm font-medium">{t(MODE_NAME[m])}</span>
              <span id={`${idBase}-mode-${m}`} className="mt-0.5 block text-xs text-foreground">{t(MODE_BODY[m])}</span>
            </span>
          </label>
        ))}
      </div>
      {provider.id === 'hdfc' ? <p id={noteId} className="text-xs text-muted-foreground">{t('accounts.loginMode.hdfcNote')}</p> : null}
    </fieldset>
  );
}

function AddDialog({ open, onOpenChange, memberId, onSaved, onReturnFocus }: { open: boolean; onOpenChange: (o: boolean) => void; memberId: string; onSaved: () => void; onReturnFocus: () => void }) {
  const vault = useVault();
  const { db, user } = useSession();
  const base = useId();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [providerId, setProviderId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [values, setValues] = useState<Partial<Record<SecretField, string>>>({});
  /** How the app will log in, chosen here as in BankrollTracker's login card; starts at filling where offered. */
  const [mode, setMode] = useState<LoginMode | null>(null);
  /** The hold this bank's new login would start under, read when the provider is picked; submit reads it again. */
  const [held, setHeld] = useState<CapHold | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const categories = pickableCategories();
  const provider = providerById(providerId);

  const pickCategory = (id: string) => {
    setCategoryId(id);
    setProviderId(null);
    setValues({});
    setMode(null);
    setHeld(null);
  };
  const pickProvider = (id: string) => {
    setProviderId(id);
    setValues({});
    const picked = providerById(id);
    setLabel(picked?.displayName ?? '');
    setMode(picked ? defaultLoginMode(picked) : null);
    setHeld(picked && user ? capHoldFor(user.id, picked.id, Date.now()) : null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const v = vault.getVault();
    if (busy || !db || !user || !provider || !v) return;
    const problem = labelProblem(label) ?? fieldProblem(provider, values, true);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Another device may have reset or changed the vault since this one unlocked: never encrypt
      // with a key the server no longer holds.
      const current = await vault.checkCurrent();
      if (current !== 'current') {
        setError(t(current === 'stale' ? 'vault.error.conflict' : 'accounts.error.network'));
        return;
      }
      const id = newLoginId();
      let secrets: SecretRowColumns[];
      try {
        secrets = await encryptFields(v, id, values);
      } catch {
        setError(t('accounts.error.encrypt'));
        return;
      }
      // A capped login of this bank deleted on this device in its cool-off: the new one starts at
      // typing with the cap on its own row, in the same insert. A hold the device could not read
      // starts it at typing without a cap.
      const hold = capHoldFor(user.id, provider.id, Date.now());
      // The dialog showed the hold read when the provider was picked. If it has changed since, show
      // the new one and save nothing yet, so what is saved is what the dialog said (D2-S3, D2-C2).
      // Only a change the dialog shows counts (no hold, a paused bank, or an unreadable record), and
      // only for a provider with a choice; the person is told why nothing was saved (D3-C3, D3-A1).
      if (offeredLoginModes(provider).length > 1 && holdKind(hold) !== holdKind(held)) {
        setHeld(hold);
        setError(t('accounts.loginMode.holdChanged'));
        return;
      }
      const capAtTyping = hold && hold.promptAt !== null ? { promptAt: hold.promptAt, blockedUntil: hold.until } : undefined;
      const saved = await createProviderLogin(db, { id, memberId, provider: provider.id, label: label.trim(), loginMode: hold ? 'user_types' : chosenMode(provider, mode), capAtTyping, secrets });
      if (!saved.ok) {
        setError(dbErrorText(saved.error));
        return;
      }
      onSaved();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (busy ? undefined : onOpenChange(o))}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onReturnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('accounts.addTitle')}</DialogTitle>
          <DialogDescription>{t('accounts.addBody')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <fieldset className="space-y-2" disabled={busy}>
            <legend className="text-sm font-semibold">{t('accounts.pickCategory')}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {categories.map((c) => (
                <label key={c.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                  <input type="radio" name={`${base}-category`} value={c.id} checked={categoryId === c.id} onChange={() => pickCategory(c.id)} className="h-4 w-4 accent-[hsl(var(--brand))]" />
                  {t(c.title)}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t('accounts.moreLater')}</p>
          </fieldset>
          {categoryId ? (
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-sm font-semibold">{t('accounts.pickProvider')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {providersIn(categoryId).map((p) => (
                  <label key={p.id} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                    <input type="radio" name={`${base}-provider`} value={p.id} checked={providerId === p.id} onChange={() => pickProvider(p.id)} className="h-4 w-4 accent-[hsl(var(--brand))]" />
                    {p.displayName}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          {provider && vault.status !== 'unlocked' ? <VaultGate>{null}</VaultGate> : null}
          {provider && vault.status === 'unlocked' ? (
            <form id={`${base}-form`} onSubmit={submit} className="space-y-3" aria-label={t('accounts.addTitle')}>
                <div className="space-y-1.5">
                  <Label htmlFor={`${base}-label`}>{t('accounts.label')}</Label>
                  <Input id={`${base}-label`} value={label} maxLength={LABEL_MAX} readOnly={busy} onChange={(e) => setLabel(e.target.value)} aria-describedby={`${base}-label-hint`} />
                  <p id={`${base}-label-hint`} className="text-xs text-muted-foreground">
                    {t('accounts.labelHint')}
                  </p>
                </div>
                <SecretFields provider={provider} values={values} onChange={(f, v) => setValues((old) => ({ ...old, [f]: v }))} keepHint={false} disabled={busy} idBase={base} />
                <AddLoginMode provider={provider} mode={chosenMode(provider, mode)} onChange={setMode} busy={busy} held={held} idBase={base} />
                <p className="text-xs text-muted-foreground">{t('accounts.encryptedNote')}</p>
            </form>
          ) : null}
          <FormError text={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form={`${base}-form`} disabled={busy || !provider || vault.status !== 'unlocked'} aria-describedby={held && provider && vault.status === 'unlocked' && offeredLoginModes(provider).length > 1 ? heldLineId(base) : undefined}>
              {busy ? t('common.saving') : t('accounts.save')}
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditDialog({ login, onOpenChange, onSaved, onReturnFocus }: { login: ProviderLogin | null; onOpenChange: (o: boolean) => void; onSaved: () => void; onReturnFocus: () => void }) {
  const vault = useVault();
  const { db } = useSession();
  const base = useId();
  const provider = providerById(login?.provider);
  const [label, setLabel] = useState(login?.label ?? '');
  const [values, setValues] = useState<Partial<Record<SecretField, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changing = Object.values(values).some((v) => v && v.length > 0);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !db || !login || !provider) return;
    const problem = labelProblem(label) ?? fieldProblem(provider, values, false);
    if (problem) {
      setError(problem);
      return;
    }
    const v = changing ? vault.getVault() : null;
    if (changing && !v) return;
    setBusy(true);
    setError(null);
    try {
      let secrets: SecretRowColumns[] = [];
      if (v) {
        const current = await vault.checkCurrent();
        if (current !== 'current') {
          setError(t(current === 'stale' ? 'vault.error.conflict' : 'accounts.error.network'));
          return;
        }
        try {
          secrets = await encryptFields(v, login.id, values);
        } catch {
          setError(t('accounts.error.encrypt'));
          return;
        }
      }
      const saved = await updateProviderLogin(db, login.id, label.trim(), secrets);
      if (!saved.ok) {
        setError(dbErrorText(saved.error));
        return;
      }
      onSaved();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={login !== null} onOpenChange={(o) => (busy ? undefined : onOpenChange(o))}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onReturnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('accounts.editTitle', { provider: provider?.displayName ?? '' })}</DialogTitle>
          <DialogDescription>{t('accounts.editBody')}</DialogDescription>
        </DialogHeader>
        {provider ? (
          <div className="space-y-4">
          <form id={`${base}-form`} onSubmit={submit} className="space-y-4" aria-label={t('accounts.editTitle', { provider: provider.displayName })}>
            <div className="space-y-1.5">
              <Label htmlFor={`${base}-label`}>{t('accounts.label')}</Label>
              <Input id={`${base}-label`} value={label} maxLength={LABEL_MAX} readOnly={busy} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <SecretFields provider={provider} values={values} onChange={(f, val) => setValues((old) => ({ ...old, [f]: val }))} keepHint disabled={busy} idBase={base} />
          </form>
            {changing ? <VaultGate>{null}</VaultGate> : null}
            <FormError text={error} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
                {t('common.cancel')}
              </Button>
              <Button type="submit" form={`${base}-form`} disabled={busy || (changing && vault.status !== 'unlocked')}>
                {busy ? t('common.saving') : t('common.save')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <p className="text-sm">{t('accounts.unknownProvider')}</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function DeleteDialog({ login, onOpenChange, onDeleted, onReturnFocus }: { login: ProviderLogin | null; onOpenChange: (o: boolean) => void; onDeleted: (id: string) => void; onReturnFocus: () => void }) {
  const { db, user } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = async () => {
    if (busy || !db || !login || !user) return;
    setBusy(true);
    setError(null);
    // A cap on this login goes with its row: keep its cool-off on the device first, so a login
    // added again for the same bank starts capped. No delete when it could not be checked or kept.
    const held = holdCapOnDelete(user.id, login.provider, await policyToKeep(appPolicyStore(db), db, login.id), Date.now());
    if (held === 'unchecked' || held === 'not_kept') {
      setBusy(false);
      setError(t(held === 'unchecked' ? 'accounts.error.capUnchecked' : 'accounts.error.capNotKept'));
      return;
    }
    const done = await deleteProviderLogin(db, login.id);
    setBusy(false);
    if (!done.ok) {
      setError(t('accounts.error.deleteFailed'));
      return;
    }
    onDeleted(login.id);
    onOpenChange(false);
  };
  const name = login ? `${providerById(login.provider)?.displayName ?? login.provider}, ${login.label}` : '';
  return (
    <Dialog open={login !== null} onOpenChange={(o) => (busy ? undefined : onOpenChange(o))}>
      <DialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onReturnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('accounts.deleteTitle', { login: name })}</DialogTitle>
          <DialogDescription>{t('accounts.deleteBody')}</DialogDescription>
        </DialogHeader>
        <FormError text={error} />
        <DialogFooter>
          {/* Not disabled while busy: a disabled button drops focus, and an error then leaves it nowhere. */}
          <Button variant="outline" onClick={() => (busy ? undefined : onOpenChange(false))} aria-disabled={busy || undefined}>
            {t('common.cancel')}
          </Button>
          <Button variant="destructive" onClick={() => void remove()} aria-disabled={busy || undefined}>
            {busy ? t('accounts.deleting') : t('accounts.deleteConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function savedLine(login: ProviderLogin, provider: ProviderEntry | null): string {
  if (!provider) return t('accounts.unknownProvider');
  const missing = provider.secretFields.filter((s) => !login.savedFields.includes(s.field));
  if (missing.length === 0) return t('accounts.allSaved');
  return t('accounts.missingFields', { fields: missing.map((s) => t(s.label)).join(', ') });
}

function readsLine(login: ProviderLogin, provider: ProviderEntry | null): string {
  if (login.holdings.length > 0) {
    return t('accounts.reads', { items: login.holdings.map((h) => (h.ref ? `${h.label} (${h.ref})` : h.label)).join(', ') });
  }
  if (!provider) return t('accounts.readsNothing');
  if (provider.reader === 'planned') return t('accounts.readerPlanned');
  return t('accounts.willRead', { items: provider.yields.map((y) => t(YIELD_TEXT[y])).join(', ') });
}

/** For a provider read only in part: the categories its reader leaves to be typed in. */
export function typedTooLine(provider: ProviderEntry): string {
  // A title inside a sentence: "Bonds" reads "bonds", "US stocks" stays as it is.
  const inSentence = (s: string) => (/^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s);
  const names = (provider.typedCategories ?? []).flatMap((c) => {
    const cat = categoryById(c);
    return cat ? [inSentence(t(cat.title))] : [];
  });
  return t('accounts.typedToo', { categories: names.join(' and ') });
}

function LoginCard({ login, db, onEdit, onDelete }: { login: ProviderLogin; db: Db | null; onEdit: () => void; onDelete: () => void }) {
  const provider = providerById(login.provider);
  const name = provider?.displayName ?? login.provider;
  return (
    <li className="rounded-lg border border-border bg-background p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold leading-tight">
            {name} <span className="font-normal text-muted-foreground">{login.label}</span>
          </p>
          <p className="text-sm text-muted-foreground">{savedLine(login, provider)}</p>
          <p className="text-sm text-muted-foreground">{readsLine(login, provider)}</p>
          {provider && provider.reader === 'ported' && (provider.typedCategories ?? []).length > 0 ? (
            <p className="text-sm text-muted-foreground">{typedTooLine(provider)}</p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onEdit} aria-label={t('accounts.editAria', { login: `${name}, ${login.label}` })}>
            <Pencil aria-hidden="true" />
            {t('accounts.edit')}
          </Button>
          <Button variant="outline" size="sm" onClick={onDelete} aria-label={t('accounts.deleteAria', { login: `${name}, ${login.label}` })}>
            <Trash2 aria-hidden="true" />
            {t('accounts.delete')}
          </Button>
        </div>
      </div>
      {/* Keyed by the saved mode, so a reload that brings another device's choice shows it. */}
      {db && provider ? <LoginModeControl key={`${login.id}-${login.loginMode}`} db={db} loginId={login.id} loginName={`${name}, ${login.label}`} mode={login.loginMode} provider={provider} /> : null}
    </li>
  );
}

type ListState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; logins: ProviderLogin[] };

/** Settings > Accounts: your provider logins, grouped by category. */
export function AccountsSettings() {
  const { db, user } = useSession();
  const { family } = useSettingsFamily();
  const vault = useVault();
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [adding, setAddingState] = useState(false);
  // A new key each time the add dialog opens starts it empty.
  const [addKey, setAddKey] = useState(0);
  // A new key on close as well drops typed secrets as soon as the dialog shuts.
  const setAdding = (open: boolean) => {
    if (open) rememberOpener();
    setAddKey((k) => k + 1);
    setAddingState(open);
  };
  // Focus goes back to what opened a dialog, or to Add login when that is gone (a deleted login).
  const openerRef = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const rememberOpener = () => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  // The deleted card goes at once, and focus goes to Add login, not to its vanishing Delete button.
  const onDeleted = (id: string) => {
    openerRef.current = null;
    setList((prev) => (prev.kind === 'ready' ? { kind: 'ready', logins: prev.logins.filter((l) => l.id !== id) } : prev));
    void load();
  };
  const returnFocus = () => {
    const opener = openerRef.current;
    (opener?.isConnected ? opener : addButtonRef.current)?.focus();
  };
  const [editing, setEditing] = useState<ProviderLogin | null>(null);
  const [deleting, setDeleting] = useState<ProviderLogin | null>(null);
  const loadGen = useRef(0);

  const load = useCallback(async () => {
    if (!db || !user) return;
    const gen = ++loadGen.current;
    // A reload after a save keeps the list on screen, so focus can go back to it.
    setList((prev) => (prev.kind === 'ready' ? prev : { kind: 'loading' }));
    const result = await listProviderLogins(db, user.id);
    if (gen !== loadGen.current) return;
    setList(result.ok ? { kind: 'ready', logins: result.value } : { kind: 'error' });
  }, [db, user]);

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    void load();
  }, [load, vault.loginsEpoch]);

  // A vault that locks while a dialog holds typed secrets closes the dialog, which drops them.
  const [seenStatus, setSeenStatus] = useState(vault.status);
  if (seenStatus !== vault.status) {
    setSeenStatus(vault.status);
    if (seenStatus === 'unlocked') {
      setAddingState(false);
      setAddKey((k) => k + 1);
      setEditing(null);
    }
  }

  const groups = useMemo(() => {
    if (list.kind !== 'ready') return [];
    return PROVIDER_CATEGORIES.map((c) => ({
      category: c,
      logins: list.logins.filter((l) => loginCategory(l.provider) === c.id),
    })).filter((g) => g.logins.length > 0);
  }, [list]);
  const unknown = list.kind === 'ready' ? list.logins.filter((l) => !categoryById(loginCategory(l.provider))) : [];
  const memberId = family.kind === 'ready' ? family.membership.memberId : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-prose flex-1 space-y-2">
          <h1 className="text-[22px] font-bold">{t('settings.accounts')}</h1>
          <p className="text-muted-foreground">{t('accounts.intro')}</p>
          <p className="text-sm text-muted-foreground">
            {t('accounts.manualNote')}{' '}
            <Link href={PAGES.myValues} className="inline-flex min-h-6 items-center font-medium text-foreground underline underline-offset-4">
              {t('accounts.manualLink')}
            </Link>
          </p>
        </div>
        <Button ref={addButtonRef} onClick={() => setAdding(true)} disabled={!memberId || list.kind !== 'ready'}>
          <PlusCircle aria-hidden="true" />
          {t('accounts.add')}
        </Button>
      </div>
      {/* A save stopped because the vault changed on another device closes the dialog with the
          typed secrets, so the reason is shown here, where focus returns. */}
      <FormError text={vault.notice ? vaultErrorText(new VaultActionFailed(vault.notice)) : null} />
      {/* Always mounted, so "Loading" is read out. */}
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {list.kind === 'loading' ? t('common.loading') : null}
      </p>
      {list.kind === 'loading' ? null : list.kind === 'error' ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive-text">
            {t('accounts.loadFailed')}
          </p>
          <Button variant="outline" onClick={() => void load()}>
            {t('common.tryAgain')}
          </Button>
        </div>
      ) : groups.length === 0 && unknown.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t('accounts.empty')}</p>
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <section key={g.category.id} aria-labelledby={`accounts-${g.category.id}`} className="space-y-2">
              <h2 id={`accounts-${g.category.id}`} className="text-base font-semibold">
                {t(g.category.title)}
              </h2>
              <ul className="space-y-2">
                {g.logins.map((l) => (
                  <LoginCard key={l.id} login={l} db={db} onEdit={() => {
                      rememberOpener();
                      setEditing(l);
                    }} onDelete={() => {
                      rememberOpener();
                      setDeleting(l);
                    }} />
                ))}
              </ul>
            </section>
          ))}
          {unknown.length > 0 ? (
            <section aria-labelledby="accounts-unknown" className="space-y-2">
              <h2 id="accounts-unknown" className="text-base font-semibold">
                {t('providers.category.unknown')}
              </h2>
              <ul className="space-y-2">
                {unknown.map((l) => (
                  <LoginCard key={l.id} login={l} db={db} onEdit={() => {
                      rememberOpener();
                      setEditing(l);
                    }} onDelete={() => {
                      rememberOpener();
                      setDeleting(l);
                    }} />
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
      <TypedAccountsSection />
      {memberId ? <AddDialog key={addKey} open={adding} onOpenChange={setAdding} memberId={memberId} onSaved={() => void load()} onReturnFocus={returnFocus} /> : null}
      <EditDialog key={`edit-${editing?.id ?? 'none'}`} login={editing} onOpenChange={(o) => (o ? undefined : setEditing(null))} onSaved={() => void load()} onReturnFocus={returnFocus} />
      <DeleteDialog key={`delete-${deleting?.id ?? 'none'}`} login={deleting} onOpenChange={(o) => (o ? undefined : setDeleting(null))} onDeleted={onDeleted} onReturnFocus={returnFocus} />
    </div>
  );
}

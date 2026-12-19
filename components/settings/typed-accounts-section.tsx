'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { format } from 'date-fns';
import { Pencil, PlusCircle, Trash2 } from 'lucide-react';
import { useSession } from '@/components/auth-handler';
import { useBalanceVisibility } from '@/components/balance-visibility';
import { UsdRateBlock, useUsdEntry, type UsdEntry } from '@/components/fx/usd-entry';
import { Money, Usd } from '@/components/money';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormError } from '@/components/vault/vault-forms';
import type { CategoryKey } from '@/lib/database.types';
import { CATEGORIES } from '@/lib/categories';
import { isDate, localToday } from '@/lib/db/dates';
import {
  EARLIER_PROVIDER,
  USD_CATEGORY,
  addMyTypedAccount,
  isDue,
  isUsdAccount,
  lastKnownRate,
  listMyTypedAccounts,
  removeMyTypedAccount,
  saveMyTypedValues,
  typedCategoriesFor,
  type TypedAccount,
  type UsdValue,
} from '@/lib/db/typed-accounts';
import type { DbErrorCode } from '@/lib/db/types';
import { t, type MessageKey } from '@/lib/i18n';
import { centsToInput, formatRate, inputToCents, usdToPaise } from '@/lib/fx/usd';
import { inputToPaise, paiseToInput } from '@/lib/money';
import { providerById, typedEntryProviders } from '@/lib/providers/registry';
import { notifyValuesChanged, onValuesChanged } from '@/lib/values-changed';

const NAME_MAX = 60;
const RADIO =
  'flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring';

/** "2 Dec 2026" for a YYYY-MM-DD day. */
export function dayText(date: string): string {
  return format(new Date(`${date}T00:00:00`), 'd MMM yyyy');
}

/** What a typed account is called on screen: "ICICI Bank, Savings", or "Earlier total". */
export function typedAccountName(a: Pick<TypedAccount, 'provider' | 'name'>): string {
  if (a.provider === EARLIER_PROVIDER) return a.name;
  return `${providerById(a.provider)?.displayName ?? a.provider}, ${a.name}`;
}

function errorText(error: DbErrorCode, fallback: MessageKey): string {
  if (error === 'network') return t('typed.error.network');
  if (error === 'not_found') return t('typed.error.gone');
  return t(fallback);
}

/** The value and date boxes both dialogs share. */
function ValueFields({
  idBase,
  value,
  date,
  today,
  onValue,
  onDate,
  disabled,
  invalid,
  usd = false,
}: {
  idBase: string;
  value: string;
  date: string;
  today: string;
  onValue: (v: string) => void;
  onDate: (v: string) => void;
  disabled: boolean;
  /** The box the error message is about, if any. */
  invalid: ErrorField;
  /** The value is typed in dollars (US stocks). */
  usd?: boolean;
}) {
  const errorId = `${idBase}-error`;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-value`}>
          {usd ? t('typed.valueUsd') : t('typed.value')}
          {usd ? null : <span className="sr-only"> {t('common.inRupees')}</span>}
        </Label>
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">
            {usd ? '$' : '₹'}
          </span>
          <Input
            id={`${idBase}-value`}
            inputMode="decimal"
            autoComplete="off"
            className="h-11 pl-7"
            value={value}
            readOnly={disabled}
            aria-invalid={invalid === 'value' ? true : undefined}
            aria-describedby={invalid === 'value' ? errorId : undefined}
            onChange={(e) => onValue(e.target.value)}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idBase}-date`}>{usd ? t('typed.dateUsd') : t('typed.date')}</Label>
        <Input
          id={`${idBase}-date`}
          type="date"
          className="h-11"
          max={today}
          value={date}
          readOnly={disabled}
          aria-invalid={invalid === 'date' ? true : undefined}
          aria-describedby={invalid === 'date' ? errorId : undefined}
          onChange={(e) => onDate(e.target.value)}
        />
      </div>
    </div>
  );
}

type ErrorField = 'provider' | 'name' | 'value' | 'date' | 'rate' | null;

type Checked = { paise: number; usd: UsdValue | null } | { error: string; field: ErrorField };

function checkValue(value: string, date: string, today: string): Checked {
  const paise = inputToPaise(value);
  if (value.trim() === '' || paise === null) return { error: t('typed.error.value'), field: 'value' };
  if (!isDate(date) || date > today) return { error: t('typed.error.date'), field: 'date' };
  return { paise, usd: null };
}

/** A US stocks value: dollars, and the rate the app got or the person picked. */
export function checkUsdValue(value: string, date: string, today: string, entry: UsdEntry): Checked {
  const cents = inputToCents(value);
  if (cents === null) return { error: t('typed.error.usd'), field: 'value' };
  if (!isDate(date) || date > today) return { error: t('typed.error.date'), field: 'date' };
  const choice = entry.resolve(date);
  if ('error' in choice) {
    if (choice.error === 'loading') return { error: t('typed.error.rateLoading'), field: null };
    return choice.error === 'pick' ? { error: t('typed.error.pickRate'), field: 'rate' } : { error: t('typed.error.rate'), field: 'rate' };
  }
  const paise = usdToPaise(cents, choice.rate.rateMicros);
  if (paise === null) return { error: t('typed.error.usd'), field: 'value' };
  return { paise, usd: { cents, rateMicros: choice.rate.rateMicros, rateDate: choice.rate.rateDate } };
}

/** Puts the focus on the box an error is about, once the message shows. */
function focusField(idBase: string, field: ErrorField) {
  if (field === 'provider') {
    document.querySelector<HTMLInputElement>(`input[name="${idBase}-provider"]`)?.focus();
  } else if (field === 'rate') {
    (document.getElementById(`${idBase}-rate`) ?? document.querySelector<HTMLInputElement>(`input[name="${idBase}-ratechoice"]`))?.focus();
  } else if (field) {
    document.getElementById(`${idBase}-${field}`)?.focus();
  }
}

function AddTypedDialog({
  open,
  accounts,
  onOpenChange,
  onSaved,
  onReturnFocus,
}: {
  open: boolean;
  /** The caller's typed accounts, for the last rate the app has. */
  accounts: readonly TypedAccount[];
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
  onReturnFocus: () => void;
}) {
  const { db, user } = useSession();
  const base = useId();
  const today = localToday();
  const [providerId, setProviderId] = useState<string | null>(null);
  const [category, setCategory] = useState<CategoryKey | null>(null);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<ErrorField>(null);
  const kinds = providerId ? typedCategoriesFor(providerId) : [];
  const usd = category === USD_CATEGORY;
  const entry = useUsdEntry(open && usd ? date : null, lastKnownRate(accounts, date));
  const fail = (text: string, field: ErrorField) => {
    setError(text);
    setErrorField(field);
    focusField(base, field);
  };

  const pickProvider = (id: string) => {
    setProviderId(id);
    const options = typedCategoriesFor(id);
    setCategory(options.length === 1 ? options[0] : null);
    setError(null);
    setErrorField(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !db || !user) return;
    if (!providerId || !category) return fail(t('typed.error.provider'), 'provider');
    const trimmed = name.trim();
    if (trimmed === '') return fail(t('typed.error.name'), 'name');
    if (trimmed.length > NAME_MAX) return fail(t('typed.error.nameLong', { max: String(NAME_MAX) }), 'name');
    const checked = usd ? checkUsdValue(value, date, today, entry) : checkValue(value, date, today);
    if ('error' in checked) return fail(checked.error, checked.field);
    setBusy(true);
    setError(null);
    setErrorField(null);
    try {
      const saved = await addMyTypedAccount(
        db,
        user.id,
        { provider: providerId, category, name: trimmed, valuePaise: checked.paise, date, usd: checked.usd },
        t('typed.earlierName'),
        today,
      );
      if (!saved.ok) return setError(errorText(saved.error, 'typed.error.saveFailed'));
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
          <DialogTitle>{t('typed.addTitle')}</DialogTitle>
          <DialogDescription>{t('typed.addBody')}</DialogDescription>
        </DialogHeader>
        <form id={`${base}-form`} onSubmit={submit} className="space-y-4" aria-label={t('typed.addTitle')} noValidate>
          <fieldset className="space-y-2" disabled={busy}>
            <legend className="text-sm font-semibold">{t('typed.provider')}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {typedEntryProviders().map((p) => (
                <label key={p.id} className={RADIO}>
                  <input type="radio" name={`${base}-provider`} value={p.id} checked={providerId === p.id} onChange={() => pickProvider(p.id)} className="h-4 w-4 accent-[hsl(var(--brand))]" />
                  {p.displayName}
                </label>
              ))}
            </div>
          </fieldset>
          {kinds.length > 1 ? (
            <fieldset className="space-y-2" disabled={busy}>
              <legend className="text-sm font-semibold">{t('typed.kind')}</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {kinds.map((k) => (
                  <label key={k} className={RADIO}>
                    <input type="radio" name={`${base}-kind`} value={k} checked={category === k} onChange={() => setCategory(k)} className="h-4 w-4 accent-[hsl(var(--brand))]" />
                    {t(`category.${k}` as MessageKey)}
                  </label>
                ))}
              </div>
            </fieldset>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor={`${base}-name`}>{t('typed.name')}</Label>
            <Input
              id={`${base}-name`}
              className="h-11"
              value={name}
              maxLength={NAME_MAX + 20}
              readOnly={busy}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={errorField === 'name' ? true : undefined}
              aria-describedby={errorField === 'name' ? `${base}-error ${base}-name-hint` : `${base}-name-hint`}
            />
            <p id={`${base}-name-hint`} className="text-xs text-muted-foreground">
              {t('typed.nameHint')}
            </p>
          </div>
          <ValueFields idBase={base} value={value} date={date} today={today} onValue={setValue} onDate={setDate} disabled={busy} invalid={errorField} usd={usd} />
          {usd && isDate(date) && date <= today ? (
            <UsdRateBlock idBase={base} day={date} cents={inputToCents(value)} entry={entry}
              invalid={errorField === 'rate'}
              disabled={busy}
              onEdit={() => {
                if (errorField === 'rate') {
                  setError(null);
                  setErrorField(null);
                }
              }}
            />
          ) : null}
          <FormError id={`${base}-error`} text={error} />
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={`${base}-form`} disabled={busy}>
            {busy ? t('common.saving') : t('typed.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UpdateTypedDialog({
  account,
  accounts,
  onOpenChange,
  onSaved,
  onReturnFocus,
}: {
  account: TypedAccount | null;
  /** The caller's typed accounts, for the last rate the app has. */
  accounts: readonly TypedAccount[];
  onOpenChange: (o: boolean) => void;
  onSaved: () => void;
  onReturnFocus: () => void;
}) {
  const { db, user } = useSession();
  const base = useId();
  const today = localToday();
  const usd = account !== null && isUsdAccount(account);
  const { balancesVisible } = useBalanceVisibility();
  // The saved dollars are a balance, so the box starts empty while balances are hidden.
  const [value, setValue] = useState(
    usd ? (balancesVisible ? centsToInput(account?.lastUsd?.cents) : '') : account?.lastPaise != null ? paiseToInput(account.lastPaise) : '',
  );
  const [date, setDate] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<ErrorField>(null);
  const label = account ? typedAccountName(account) : '';
  const entry = useUsdEntry(usd ? date : null, lastKnownRate(accounts, date));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !db || !user || !account) return;
    const checked = usd ? checkUsdValue(value, date, today, entry) : checkValue(value, date, today);
    if ('error' in checked) {
      setError(checked.error);
      setErrorField(checked.field);
      focusField(base, checked.field);
      return;
    }
    setBusy(true);
    setError(null);
    setErrorField(null);
    try {
      const saved = await saveMyTypedValues(db, user.id, date, [{ holdingId: account.id, valuePaise: checked.paise, usd: checked.usd }], today);
      if (!saved.ok) return setError(errorText(saved.error, 'typed.error.saveFailed'));
      onSaved();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={account !== null} onOpenChange={(o) => (busy ? undefined : onOpenChange(o))}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onReturnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('typed.updateTitle', { account: label })}</DialogTitle>
          <DialogDescription>{usd ? t('typed.updateBodyUsd') : t('typed.updateBody')}</DialogDescription>
        </DialogHeader>
        <form id={`${base}-form`} onSubmit={submit} className="space-y-4" aria-label={t('typed.updateTitle', { account: label })} noValidate>
          <ValueFields idBase={base} value={value} date={date} today={today} onValue={setValue} onDate={setDate} disabled={busy} invalid={errorField} usd={usd} />
          {usd && isDate(date) && date <= today ? (
            <UsdRateBlock idBase={base} day={date} cents={inputToCents(value)} entry={entry}
              invalid={errorField === 'rate'}
              disabled={busy}
              onEdit={() => {
                if (errorField === 'rate') {
                  setError(null);
                  setErrorField(null);
                }
              }}
            />
          ) : null}
          <FormError id={`${base}-error`} text={error} />
        </form>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={`${base}-form`} disabled={busy}>
            {busy ? t('common.saving') : t('typed.updateSave')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RemoveTypedDialog({ account, onOpenChange, onRemoved, onReturnFocus }: { account: TypedAccount | null; onOpenChange: (o: boolean) => void; onRemoved: (id: string) => void; onReturnFocus: () => void }) {
  const { db, user } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = account ? typedAccountName(account) : '';
  const remove = async () => {
    if (busy || !db || !user || !account) return;
    setBusy(true);
    setError(null);
    try {
      const done = await removeMyTypedAccount(db, user.id, account.id);
      if (!done.ok) return setError(errorText(done.error, 'typed.error.removeFailed'));
      onRemoved(account.id);
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={account !== null} onOpenChange={(o) => (busy ? undefined : onOpenChange(o))}>
      <DialogContent
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          onReturnFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('typed.removeTitle', { account: label })}</DialogTitle>
          <DialogDescription>{t('typed.removeBody')}</DialogDescription>
        </DialogHeader>
        <FormError text={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="button" variant="destructive" onClick={() => void remove()} disabled={busy}>
            {busy ? t('typed.removing') : t('typed.removeConfirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TypedCard({ account, today, onUpdate, onRemove }: { account: TypedAccount; today: string; onUpdate: () => void; onRemove: () => void }) {
  const label = typedAccountName(account);
  const earlier = account.provider === EARLIER_PROVIDER;
  const old = isDue(account, today);
  const usd = account.lastUsd;
  return (
    <li className="rounded-lg border border-border bg-background p-4" data-testid="typed-account">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-semibold leading-tight">
            {earlier ? (
              label
            ) : (
              <>
                {providerById(account.provider)?.displayName ?? account.provider} <span className="font-normal text-muted-foreground">{account.name}</span>
              </>
            )}
          </p>
          <p className="text-sm text-muted-foreground">{earlier ? t('typed.earlierNote') : t('typed.youType')}</p>
          <p className="text-sm text-muted-foreground">
            {account.lastPaise !== null && account.lastDate !== null ? (
              usd ? (
                <>
                  {t('typed.lastValue')} <Usd cents={usd.cents} className="font-medium text-foreground" /> (<Money paise={account.lastPaise} />){' '}
                  {t('typed.onDate', { date: dayText(account.lastDate) })}
                </>
              ) : (
                <>
                  {t('typed.lastValue')} <Money paise={account.lastPaise} className="font-medium text-foreground" /> {t('typed.onDate', { date: dayText(account.lastDate) })}
                </>
              )
            ) : (
              t('typed.noValue')
            )}{' '}
            {old ? <span className="font-medium text-foreground">{t('typed.old')}</span> : null}
          </p>
          {usd ? <p className="text-sm text-muted-foreground">{t('typed.lastRate', { rate: formatRate(usd.rateMicros), date: dayText(usd.rateDate) })}</p> : null}
          {usd && account.lastTypedDate && account.lastTypedDate !== account.lastDate ? (
            <p className="text-sm text-muted-foreground">{t('typed.typedOn', { date: dayText(account.lastTypedDate) })}</p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onUpdate} aria-label={t('typed.updateAria', { account: label })}>
            <Pencil aria-hidden="true" />
            {t('typed.update')}
          </Button>
          <Button variant="outline" size="sm" onClick={onRemove} aria-label={t('typed.removeAria', { account: label })}>
            <Trash2 aria-hidden="true" />
            {t('typed.remove')}
          </Button>
        </div>
      </div>
    </li>
  );
}

type ListState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; accounts: TypedAccount[] };

/** Settings > Accounts: the accounts the person types in, grouped by kind of value. */
export function TypedAccountsSection() {
  const { db, user } = useSession();
  const today = localToday();
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [adding, setAddingState] = useState(false);
  const [addKey, setAddKey] = useState(0);
  const [updating, setUpdating] = useState<TypedAccount | null>(null);
  const [removing, setRemoving] = useState<TypedAccount | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const loadGen = useRef(0);
  const rememberOpener = () => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  const returnFocus = () => {
    const opener = openerRef.current;
    (opener?.isConnected ? opener : addRef.current)?.focus();
  };
  const setAdding = (open: boolean) => {
    if (open) rememberOpener();
    setAddKey((k) => k + 1);
    setAddingState(open);
  };

  const load = useCallback(async () => {
    if (!db || !user) return;
    const gen = ++loadGen.current;
    setList((prev) => (prev.kind === 'ready' ? prev : { kind: 'loading' }));
    const result = await listMyTypedAccounts(db, user.id);
    if (gen !== loadGen.current) return;
    setList(result.ok ? { kind: 'ready', accounts: result.value } : { kind: 'error' });
  }, [db, user]);
  // The signal reaches this section too, so one call reloads it and Home.
  const changed = () => notifyValuesChanged();

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  // A balance typed in Refresh balances changes the dates shown here.
  useEffect(() => onValuesChanged(() => void load()), [load]);

  const accounts = useMemo(() => (list.kind === 'ready' ? list.accounts : []), [list]);
  const groups = useMemo(() => {
    if (list.kind !== 'ready') return [];
    return CATEGORIES.map((c) => ({ category: c, accounts: list.accounts.filter((a) => a.category === c) })).filter((g) => g.accounts.length > 0);
  }, [list]);

  const onRemoved = (id: string) => {
    openerRef.current = null;
    setList((prev) => (prev.kind === 'ready' ? { kind: 'ready', accounts: prev.accounts.filter((a) => a.id !== id) } : prev));
    changed();
  };

  return (
    <section aria-labelledby="typed-accounts" className="space-y-3 border-t border-border pt-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 max-w-prose space-y-1 sm:flex-1">
          <h2 id="typed-accounts" className="text-lg font-semibold">
            {t('typed.title')}
          </h2>
          <p className="text-sm text-muted-foreground">{t('typed.intro')}</p>
        </div>
        <Button ref={addRef} variant="outline" onClick={() => setAdding(true)} disabled={list.kind !== 'ready'}>
          <PlusCircle aria-hidden="true" />
          {t('typed.add')}
        </Button>
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {list.kind === 'loading' ? t('common.loading') : null}
      </p>
      {list.kind === 'error' ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-destructive-text">
            {t('typed.loadFailed')}
          </p>
          <Button variant="outline" onClick={() => void load()}>
            {t('common.tryAgain')}
          </Button>
        </div>
      ) : list.kind === 'ready' && groups.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{t('typed.empty')}</p>
      ) : (
        groups.map((g) => (
          <div key={g.category} className="space-y-2">
            <h3 className="text-base font-semibold">{t(`category.${g.category}` as MessageKey)}</h3>
            <ul className="space-y-2">
              {g.accounts.map((a) => (
                <TypedCard
                  key={a.id}
                  account={a}
                  today={today}
                  onUpdate={() => {
                    rememberOpener();
                    setUpdating(a);
                  }}
                  onRemove={() => {
                    rememberOpener();
                    setRemoving(a);
                  }}
                />
              ))}
            </ul>
          </div>
        ))
      )}
      <AddTypedDialog key={addKey} open={adding} accounts={accounts} onOpenChange={setAdding} onSaved={changed} onReturnFocus={returnFocus} />
      <UpdateTypedDialog
        key={`update-${updating?.id ?? 'none'}`}
        account={updating}
        accounts={accounts}
        onOpenChange={(o) => (o ? undefined : setUpdating(null))}
        onSaved={changed}
        onReturnFocus={returnFocus}
      />
      <RemoveTypedDialog key={`remove-${removing?.id ?? 'none'}`} account={removing} onOpenChange={(o) => (o ? undefined : setRemoving(null))} onRemoved={onRemoved} onReturnFocus={returnFocus} />
    </section>
  );
}

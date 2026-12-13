'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AppHeader } from '@/components/app-header';
import { useSession } from '@/components/auth-handler';
import { useBalanceVisibility } from '@/components/balance-visibility';
import { Money } from '@/components/money';
import { PageState } from '@/components/page-state';
import { categoryName } from '@/components/category-breakdown';
import { useToast } from '@/hooks/use-toast';
import { HIGH_MEDIUM_RISK_CATEGORIES, LOW_RISK_CATEGORIES } from '@/lib/categories';
import type { CategoryKey } from '@/lib/database.types';
import { localToday } from '@/lib/db/dates';
import { readDayValues } from '@/lib/db/day-values';
import { getMyMembership } from '@/lib/db/families';
import { readMyLatestValues, saveMyDayValues, type DayValues } from '@/lib/db/values';
import { t, type MessageKey } from '@/lib/i18n';
import { resolveLanding, ROUTES } from '@/lib/landing';
import { inputToPaise, paiseToInput } from '@/lib/money';
import { PAGES } from '@/lib/routes';
import { useDocumentTitle } from '@/lib/use-document-title';
import { format, parseISO } from 'date-fns';

type Loaded =
  | { kind: 'loading' }
  | { kind: 'error' }
  | {
      kind: 'ready';
      today: string;
      lastDate: string | null;
      /** Categories set by holdings today. Shown, not editable, not saved. */
      locked: Partial<Record<CategoryKey, number>>;
    };

const GROUPS: { title: MessageKey; categories: readonly CategoryKey[] }[] = [
  { title: 'values.groupHigher', categories: HIGH_MEDIUM_RISK_CATEGORIES },
  { title: 'values.groupLower', categories: LOW_RISK_CATEGORIES },
];

/**
 * Add or edit my values. Only the signed-in person's own values, for today,
 * filled in from their last entry. There is no person picker: the save takes
 * the member from the caller's own membership. Nothing typed is stored on
 * the device.
 */
export default function MyValuesPage() {
  const router = useRouter();
  const { toast } = useToast();
  const { db, user } = useSession();
  const { balancesVisible, showBalances } = useBalanceVisibility();
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  // What the person typed, kept here so it survives the eye hiding the form.
  const [inputs, setInputs] = useState<Partial<Record<CategoryKey, string>>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const [checked, setChecked] = useState(false);
  useDocumentTitle(t('values.title'));

  const load = useCallback(async () => {
    if (!db || !user) return;
    setLoaded({ kind: 'loading' });
    const today = localToday();
    const mine = await getMyMembership(db, user.id);
    if (!mine.ok) {
      setLoaded({ kind: 'error' });
      return;
    }
    if (!mine.value) {
      const route = await resolveLanding(db);
      if (route === ROUTES.home) setLoaded({ kind: 'error' });
      else router.replace(route);
      return;
    }
    const [latest, day] = await Promise.all([
      readMyLatestValues(db, user.id),
      readDayValues(db, [mine.value.memberId], today),
    ]);
    if (!latest.ok || !day.ok) {
      setLoaded({ kind: 'error' });
      return;
    }
    const locked: Partial<Record<CategoryKey, number>> = {};
    const todays = day.value.find((d) => d.memberId === mine.value?.memberId)?.categories ?? {};
    for (const [key, entry] of Object.entries(todays) as [CategoryKey, NonNullable<(typeof todays)[CategoryKey]>][]) {
      if (!entry.editable) locked[key] = entry.effectivePaise;
    }
    const start: DayValues = latest.value?.values ?? {};
    const next: Partial<Record<CategoryKey, string>> = {};
    for (const [key, paise] of Object.entries(start) as [CategoryKey, number][]) {
      if (locked[key] === undefined) next[key] = paiseToInput(paise);
    }
    setInputs(next);
    setLoaded({ kind: 'ready', today, lastDate: latest.value?.date ?? null, locked });
  }, [db, router, user]);

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const parsed = useMemo(() => {
    const values: DayValues = {};
    const bad: CategoryKey[] = [];
    for (const group of GROUPS) {
      for (const key of group.categories) {
        if (loaded.kind === 'ready' && loaded.locked[key] !== undefined) continue;
        const paise = inputToPaise(inputs[key] ?? '');
        if (paise === null) bad.push(key);
        else values[key] = paise;
      }
    }
    return { values, bad };
  }, [inputs, loaded]);

  const total =
    Object.values(parsed.values).reduce((sum, v) => sum + (v ?? 0), 0) +
    (loaded.kind === 'ready' ? Object.values(loaded.locked).reduce((sum, v) => sum + (v ?? 0), 0) : 0);

  const back = { href: PAGES.home, label: t('common.back') };

  if (loaded.kind !== 'ready') {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader back={back} />
        <PageState state={loaded.kind} loadingText={t('values.loading')} errorText={t('values.loadFailed')} onRetry={load} />
      </div>
    );
  }

  // The summary goes away once every box can be read again.
  const shownError = error === 'values.invalid' && parsed.bad.length === 0 ? null : error;

  const onSave = async () => {
    if (!db || !user || saving) return;
    setError(null);
    if (parsed.bad.length > 0) {
      setChecked(true);
      setError('values.invalid');
      // Focus the first box that could not be read; its own message names the fix.
      document.getElementById(`value-${parsed.bad[0]}`)?.focus();
      return;
    }
    setSaving(true);
    const result = await saveMyDayValues(db, user.id, loaded.today, parsed.values, loaded.today);
    setSaving(false);
    if (result.ok) {
      toast({ title: t('values.saved') });
      router.push(PAGES.home);
      return;
    }
    setError(result.error === 'not_allowed' ? 'values.notAllowed' : result.error === 'network' ? 'family.network' : 'values.saveFailed');
    errorRef.current?.focus();
  };

  const todayText = format(parseISO(loaded.today), 'd MMM yyyy');
  const intro = loaded.lastDate
    ? t('values.introLast', { date: todayText, last: format(parseISO(loaded.lastDate), 'd MMM yyyy') })
    : t('values.introNone', { date: todayText });

  return (
    <div className="min-h-screen bg-background">
      <AppHeader back={back} />
      <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
        <h1 className="text-2xl font-bold">{t('values.title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{intro}</p>
        {!balancesVisible ? (
          <section className="mt-6 space-y-3 rounded-lg border border-border bg-card p-6 shadow-sm">
            <h2 className="font-semibold">{t('values.hiddenTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('values.hiddenBody')}</p>
            <Button className="bg-brand text-brand-foreground hover:bg-brand/90" onClick={() => void showBalances()}>
              <Eye aria-hidden="true" />
              {t('balances.show')}
            </Button>
          </section>
        ) : (
          <form
            className="mt-6 space-y-6"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void onSave();
            }}
          >
            {GROUPS.map((group) => (
              <fieldset key={group.title} className="rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5">
                <legend className="px-1 font-semibold">{t(group.title)}</legend>
                <div className="grid gap-4 sm:grid-cols-2">
                  {group.categories.map((key) => {
                    const id = `value-${key}`;
                    const locked = loaded.locked[key];
                    // Marked only after a save attempt, so typing 1500. on the way to 1500.50 is not flagged.
                    const invalid = checked && parsed.bad.includes(key);
                    return (
                      <div key={key}>
                        <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
                          {categoryName(key)}
                        </label>
                        {locked !== undefined ? (
                          <p id={id} className="flex min-h-11 items-center gap-2 text-sm">
                            <Money paise={locked} className="font-semibold" />
                            <span className="inline-flex items-center gap-1 text-muted-foreground">
                              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                              {t('values.lockedByHoldings')}
                            </span>
                          </p>
                        ) : (
                          <div className="relative">
                            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">
                              ₹
                            </span>
                            <Input
                              id={id}
                              inputMode="decimal"
                              autoComplete="off"
                              className={invalid ? 'h-11 border-2 border-destructive-text pl-7' : 'h-11 pl-7'}
                              value={inputs[key] ?? ''}
                              aria-invalid={invalid || undefined}
                              aria-describedby={invalid ? `${id}-error` : undefined}
                              onChange={(event) => {
                                const next = { ...inputs, [key]: event.target.value };
                                setInputs(next);
                                // Once every box reads again, the next problem waits for the next Save.
                                if (checked && GROUPS.every((g) => g.categories.every((k) => inputToPaise(next[k] ?? '') !== null))) {
                                  setChecked(false);
                                  setError(null);
                                }
                              }}
                            />
                          </div>
                        )}
                        {invalid && (
                          <p id={`${id}-error`} className="mt-1 text-sm text-destructive-text">
                            {t('values.fieldInvalid')}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4 shadow-sm">
              <p className="text-sm">
                {t('values.total')} <Money paise={total} className="ml-1 text-lg font-bold" />
              </p>
              <Button type="submit" className="bg-brand text-brand-foreground hover:bg-brand/90" aria-disabled={saving || undefined}>
                {saving ? t('common.saving') : t('common.save')}
              </Button>
            </div>
            <p
              id="values-error"
              ref={errorRef}
              tabIndex={-1}
              role={shownError ? 'alert' : undefined}
              className="text-sm text-destructive-text outline-none"
            >
              {shownError ? t(shownError) : ''}
            </p>
          </form>
        )}
      </main>
    </div>
  );
}

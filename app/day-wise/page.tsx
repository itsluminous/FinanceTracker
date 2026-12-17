'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { CalendarDays, Check, CloudOff, Eye, Info, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AppHeader } from '@/components/app-header';
import { useSession } from '@/components/auth-handler';
import { useBalanceVisibility } from '@/components/balance-visibility';
import { EditValues, LeaveDialog } from '@/components/day-wise/edit';
import { DayPicker, PeoplePicker } from '@/components/day-wise/pickers';
import { FamilyTotals, PersonValues } from '@/components/day-wise/values';
import { LoadingScreen } from '@/components/loading-screen';
import { PageState } from '@/components/page-state';
import { useFamilyMembers } from '@/hooks/use-family-members';
import type { CategoryKey } from '@/lib/database.types';
import {
  checkEdits,
  dayPeople,
  dayShort,
  hasValues,
  personTotal,
  startInputs,
  type DayCategories,
  type DayInputs,
} from '@/lib/day-wise';
import { localToday } from '@/lib/db/dates';
import { listValueDates, readDayValues } from '@/lib/db/day-values';
import { saveMyDayValues } from '@/lib/db/values';
import { t, type MessageKey } from '@/lib/i18n';
import { setLeaveGuard } from '@/lib/leave-guard';
import { PAGES } from '@/lib/routes';
import { useDocumentTitle } from '@/lib/use-document-title';
import { useToast } from '@/hooks/use-toast';
import { parseDayParam, resolveLinkDay } from '@/lib/app-links/link-date';
import { shareDay } from '@/lib/app-links/share-day';
import type { MenuAction } from '@/components/header-menu';

type Dates = { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; dates: string[]; more: boolean };
type Day =
  | { kind: 'idle' }
  | { kind: 'loading'; date: string }
  | { kind: 'error'; date: string }
  | { kind: 'ready'; date: string; values: Map<string, DayCategories> };

/** Pages of older days read to find the day in the address before falling back to the newest. */
const FIND_PAGES = 50;

/**
 * Day-wise data: every value the family saved on one day. The day list has
 * only days with values. One person shows at a time, the signed-in person
 * first. Edit opens the signed-in person's own values for that day, and only
 * theirs: saveMyDayValues takes the member from the caller's own membership.
 */
/** Set while the page itself steps back in the history, so its popstate is not read as the person's Back. */
let selfPop = false;

function stepBack(steps: number) {
  selfPop = true;
  const clear = () => {
    window.removeEventListener('popstate', clear);
    // After every popstate listener for this step has run.
    window.setTimeout(() => {
      selfPop = false;
    }, 0);
  };
  window.addEventListener('popstate', clear);
  window.setTimeout(clear, 1000);
  window.history.go(-steps);
}

/**
 * Take the history guard entry off, then run go. Going back first keeps the
 * history clean, so go() does not race that back step.
 */
function dropGuardThen(go?: () => void) {
  if (!window.history.state?.dayWiseGuard) {
    go?.();
    return;
  }
  let done = false;
  const after = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', after);
    go?.();
  };
  window.addEventListener('popstate', after);
  window.setTimeout(after, 500);
  stepBack(1);
}

export default function DayWisePage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <DayWise />
    </Suspense>
  );
}

function DayWise() {
  const router = useRouter();
  const params = useSearchParams();
  const { db, user } = useSession();
  const { data: family, reload: reloadFamily } = useFamilyMembers();
  const { balancesVisible, showBalances } = useBalanceVisibility();
  useDocumentTitle(t('dayWise.title'));

  const [dates, setDates] = useState<Dates>({ kind: 'loading' });
  const [moreState, setMoreState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [date, setDate] = useState<string | null>(null);
  const [day, setDay] = useState<Day>({ kind: 'idle' });
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [inputs, setInputs] = useState<DayInputs>({});
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<MessageKey | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Why a shared link opened another day than it named. Shown once, until another day is picked.
  const [linkNote, setLinkNote] = useState<string | null>(null);
  const linkNoted = useRef(false);
  const [sharing, setSharing] = useState(false);
  const { toast } = useToast();
  const [pending, setPending] = useState<{ go: () => void; fromBack?: boolean } | null>(null);

  // The day in the address is read once, so a reload opens the same day.
  const wanted = useRef(params.get('date'));
  const dayRequest = useRef(0);
  const editRef = useRef<HTMLButtonElement>(null);
  const editHeadingRef = useRef<HTMLHeadingElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const saveErrorRef = useRef<HTMLDivElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const hiddenHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<'edit' | 'heading' | 'notice' | 'summary' | 'saveError' | 'day' | null>(null);
  // Set when the code that ends the edit takes the history guard entry off itself.
  const guardHandled = useRef(false);
  const editingNow = useRef(false);

  const ready = family.kind === 'ready' ? family : null;
  const myMemberId = ready?.membership.memberId ?? '';
  const memberIds = useMemo(() => (ready ? ready.members.map((m) => m.id) : []), [ready]);

  const loadDay = useCallback(
    async (target: string, silent = false): Promise<Map<string, DayCategories> | null> => {
      if (!db || memberIds.length === 0) return null;
      const request = ++dayRequest.current;
      if (!silent) setDay({ kind: 'loading', date: target });
      const result = await readDayValues(db, memberIds, target);
      if (request !== dayRequest.current) return null;
      if (!result.ok) {
        if (!silent) setDay({ kind: 'error', date: target });
        return null;
      }
      const values = new Map(result.value.map((v) => [v.memberId, v.categories]));
      setDay({ kind: 'ready', date: target, values });
      return values;
    },
    [db, memberIds],
  );

  const loadDates = useCallback(async () => {
    // A date that is not a real day goes to Home with a note, before anything loads.
    if (wanted.current !== null && parseDayParam(wanted.current) === null) {
      router.replace(`${PAGES.home}?${new URLSearchParams({ link: 'bad-date' })}`);
      return;
    }
    if (!db || memberIds.length === 0) return;
    setDates({ kind: 'loading' });
    let result = await listValueDates(db, memberIds);
    if (!result.ok) {
      setDates({ kind: 'error' });
      return;
    }
    let list = result.value.dates;
    let more = result.value.more;
    const target = wanted.current !== null ? parseDayParam(wanted.current) : null;
    for (let i = 0; target && more && !list.includes(target) && target < list[list.length - 1] && i < FIND_PAGES; i += 1) {
      result = await listValueDates(db, memberIds, { before: list[list.length - 1] });
      if (!result.ok) break;
      list = [...list, ...result.value.dates];
      more = result.value.more;
    }
    setDates({ kind: 'ready', dates: list, more });
    // A day with no values opens the nearest day, and a future day the latest, each with a note.
    const resolved = target === null ? null : resolveLinkDay({ raw: target, valueDays: list, today: localToday() });
    const first = resolved ? resolved.day : (list[0] ?? null);
    if (resolved?.notice && resolved.asked && resolved.day && !linkNoted.current) {
      linkNoted.current = true;
      setLinkNote(
        t(resolved.notice === 'futureDate' ? 'link.futureDate' : 'link.noValues', {
          asked: dayShort(resolved.asked),
          day: dayShort(resolved.day),
        }),
      );
      router.replace(`${PAGES.dayWise}?date=${encodeURIComponent(resolved.day)}`, { scroll: false });
    }
    setDate(first);
    if (first) void loadDay(first);
    else setDay({ kind: 'idle' });
  }, [db, loadDay, memberIds, router]);

  useEffect(() => {
    // Loading from Supabase is the external system this effect syncs with.
    void loadDates();
  }, [loadDates]);

  const people = useMemo(() => {
    if (!ready) return [];
    const withValues = new Set<string>();
    if (day.kind === 'ready') for (const [id, categories] of day.values) if (hasValues(categories)) withValues.add(id);
    return dayPeople(ready.members, ready.membership.memberId, withValues);
  }, [ready, day]);
  const shownId = picked && people.some((p) => p.id === picked) ? picked : myMemberId;
  const person = people.find((p) => p.id === shownId) ?? null;
  const values = day.kind === 'ready' ? day.values : null;
  const mine = values?.get(myMemberId);
  const check = useMemo(() => checkEdits(mine, inputs), [mine, inputs]);
  const dirty = editing && check.dirty > 0;
  const dateText = date ? dayShort(date) : '';
  const totals = useMemo(() => {
    if (!values) return null;
    return new Map(people.map((p) => [p.id, hasValues(values.get(p.id)) ? personTotal(values.get(p.id)) : null]));
  }, [people, values]);

  const stopEditing = useCallback(() => {
    setEditing(false);
    setInputs({});
    setShowErrors(false);
    setSaveError(null);
  }, []);

  /** Run go, after asking first when it would drop unsaved changes. */
  const guarded = useCallback(
    (go: () => void) => {
      // A save in flight finishes first, so its result lands on the day it was for.
      if (saving) return;
      if (dirty) {
        setPending({ go });
        return;
      }
      if (editing) stopEditing();
      go();
    },
    [dirty, editing, saving, stopEditing],
  );

  // While there are unsaved changes: closing or reloading the tab asks, and
  // so do links (Back, the menu, the logo) and the menu's other ways out.
  useEffect(() => {
    if (!dirty) return;
    const clearGuard = setLeaveGuard((go) => setPending({ go }));
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(target instanceof HTMLAnchorElement) || target.target === '_blank' || target.hasAttribute('download')) return;
      const href = target.getAttribute('href') ?? '';
      if (!href.startsWith('/') || href.startsWith('//')) return;
      event.preventDefault();
      event.stopPropagation();
      setPending({ go: () => router.push(href) });
    };
    // The browser's Back button: a guard entry in the history takes the first
    // Back, so the page can ask. Leaving goes back past it.
    window.history.pushState({ ...window.history.state, dayWiseGuard: true }, '');
    const onPopState = () => {
      // Our own step back to drop the guard, not the person's Back.
      if (selfPop) return;
      // The person pressed Back. Put the guard back at once, so another Back
      // while the prompt is open asks too. Leaving goes back past both entries.
      window.history.pushState({ ...window.history.state, dayWiseGuard: true }, '');
      setPending({ go: () => stepBack(2), fromBack: true });
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('popstate', onPopState);
    document.addEventListener('click', onClick, true);
    return () => {
      clearGuard();
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('popstate', onPopState);
      document.removeEventListener('click', onClick, true);
      // The changes went away in place (undone by hand): drop the guard entry.
      if (!guardHandled.current && window.history.state?.dayWiseGuard) stepBack(1);
      guardHandled.current = false;
    };
  }, [dirty, router]);

  useEffect(() => {
    editingNow.current = editing;
  }, [editing]);

  // Balances hid during an edit (the timer ran out): the form is gone, so say why.
  useEffect(() => {
    if (editing && !balancesVisible && document.activeElement === document.body) hiddenHeadingRef.current?.focus();
  }, [editing, balancesVisible]);

  // Move focus once the element it goes to is on screen.
  useEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    const element = {
      edit: editRef.current,
      heading: editHeadingRef.current,
      notice: noticeRef.current,
      summary: summaryRef.current,
      saveError: saveErrorRef.current,
      day: document.getElementById('dw-day'),
    }[next];
    if (element) {
      focusNext.current = null;
      element.focus();
    }
  });

  const selectDate = useCallback(
    (next: string, keepNotice = false) => {
      setDate(next);
      setLinkNote(null);
      if (!keepNotice) setNotice(null);
      void loadDay(next);
      router.replace(`${PAGES.dayWise}?date=${encodeURIComponent(next)}`, { scroll: false });
    },
    [loadDay, router],
  );

  const loadMore = useCallback(async (focusDayIfLast = false): Promise<string[] | null> => {
    if (!db || dates.kind !== 'ready' || !dates.more) return null;
    setMoreState('loading');
    const known = dates.dates;
    const result = await listValueDates(db, memberIds, { before: known[known.length - 1] });
    if (!result.ok) {
      setMoreState('error');
      return null;
    }
    const list = [...known, ...result.value.dates.filter((d) => !known.includes(d))];
    // The last page hides Show older days: keep focus on the day list.
    if (focusDayIfLast && !result.value.more) focusNext.current = 'day';
    setDates({ kind: 'ready', dates: list, more: result.value.more });
    setMoreState('idle');
    return list;
  }, [db, dates, memberIds]);

  /** Read the day list again after a save, in case the day was added or emptied. */
  const refreshDates = useCallback(
    async (current: string) => {
      if (!db || dates.kind !== 'ready') return;
      const result = await listValueDates(db, memberIds, { maxDates: Math.max(60, dates.dates.length) });
      if (!result.ok) return;
      setDates({ kind: 'ready', dates: result.value.dates, more: result.value.more });
      if (!result.value.dates.includes(current)) {
        const first = result.value.dates[0];
        if (first) selectDate(first, true);
        else {
          setDate(null);
          setDay({ kind: 'idle' });
        }
      }
    },
    [db, dates, memberIds, selectDate],
  );

  const startEditing = async () => {
    if (day.kind !== 'ready') return;
    if (!balancesVisible && !(await showBalances())) return;
    setInputs(startInputs(day.values.get(myMemberId)));
    setShowErrors(false);
    setSaveError(null);
    setNotice(null);
    setEditing(true);
    focusNext.current = 'heading';
  };

  const onSave = async () => {
    if (!db || !user || !date || saving) return;
    setSaveError(null);
    if (Object.keys(check.errors).length > 0) {
      if (showErrors) {
        // Already showing: no render follows, so move focus now.
        summaryRef.current?.focus();
        return;
      }
      setShowErrors(true);
      focusNext.current = 'summary';
      return;
    }
    const count = Object.keys(check.changes).length;
    if (count === 0) {
      setSaveError('dayWise.nothingToSave');
      return;
    }
    setSaving(true);
    const result = await saveMyDayValues(db, user.id, date, check.changes, localToday());
    setSaving(false);
    if (result.ok) {
      guardHandled.current = true;
      // Drop the guards first, so the step back below is not read as the person's Back.
      flushSync(() => {
        setPending(null);
        stopEditing();
      });
      dropGuardThen();
      setNotice(count === 1 ? t('dayWise.savedOne', { date: dayShort(date) }) : t('dayWise.saved', { count: String(count), date: dayShort(date) }));
      focusNext.current = 'notice';
      // Not silent: the card shows loading, then the saved values, or the day error.
      const fresh = await loadDay(date);
      if (fresh && ![...fresh.values()].some(hasValues)) await refreshDates(date);
      return;
    }
    if (result.error === 'not_allowed') {
      // Holdings arrived for some category since the day loaded. Show them as locked.
      await loadDay(date, true);
      setSaveError('dayWise.saveLocked');
    } else if (result.error === 'invalid') {
      setSaveError('dayWise.saveFuture');
    } else {
      setSaveError('dayWise.saveFailed');
    }
    focusNext.current = 'saveError';
  };

  const onCancel = () => {
    if (dirty) {
      setPending({ go: () => undefined });
      return;
    }
    stopEditing();
    focusNext.current = 'edit';
  };

  const back = { href: PAGES.home, label: t('common.back') };

  if (family.kind !== 'ready' || dates.kind !== 'ready') {
    const state = family.kind === 'error' || dates.kind === 'error' ? 'error' : 'loading';
    return (
      <div className="min-h-screen bg-background">
        <AppHeader back={back} />
        <PageState
          state={state}
          loadingText={t('dayWise.loading')}
          errorText={t('dayWise.loadFailed')}
          onRetry={family.kind === 'error' ? reloadFamily : loadDates}
        />
      </div>
    );
  }

  if (dates.dates.length === 0 || !date) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader back={back} />
        <main className="mx-auto max-w-xl px-4 py-10">
          <h1 className="mb-4 text-xl font-bold">{t('dayWise.title')}</h1>
          <section className="space-y-3 rounded-lg border border-border bg-card p-6 text-center shadow-sm">
            <CalendarDays className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
            <h2 className="text-lg font-semibold">{t('dayWise.emptyTitle')}</h2>
            <p className="text-sm text-muted-foreground">{t('dayWise.emptyBody')}</p>
            <Button asChild className="bg-brand text-brand-foreground hover:bg-brand/90">
              <Link href={PAGES.myValues}>{t('dayWise.addMine')}</Link>
            </Button>
          </section>
        </main>
      </div>
    );
  }

  const index = dates.dates.indexOf(date);
  const goOlder = () =>
    guarded(() => {
      const next = dates.dates[index + 1];
      if (next) {
        selectDate(next);
        return;
      }
      void loadMore().then((list) => {
        const older = list?.[list.indexOf(date) + 1];
        // Edit opened while the older days loaded: stay on this day.
        if (older && !editingNow.current) selectDate(older);
      });
    });
  // Shares a link to the day on screen. The link and its words hold the day only.
  const shareThisDay = async () => {
    if (!date || sharing) return;
    setSharing(true);
    try {
      const result = await shareDay(date);
      if (result === 'copied') toast({ title: t('share.copied') });
      else if (result === 'failed') toast({ title: t('share.failed'), variant: 'destructive' });
    } finally {
      setSharing(false);
    }
  };
  const menuActions: MenuAction[] = [{ label: t('share.day'), icon: Share2, disabled: !date || sharing, onSelect: () => void shareThisDay() }];
  const goNewer = () => guarded(() => index > 0 && selectDate(dates.dates[index - 1]));
  const pickPerson = (id: string) => {
    if (id === shownId) return;
    guarded(() => setPicked(id));
  };

  const peoplePicker = (variant: 'panel' | 'buttons') => (
    <PeoplePicker people={people} picked={shownId} totals={totals} onPick={pickPerson} variant={variant} />
  );

  let body;
  if (day.kind === 'loading' || day.kind === 'idle') {
    body = (
      <section aria-busy="true" className="space-y-4 rounded-lg border border-border bg-card p-5 shadow-sm">
        <p role="status" className="text-sm text-muted-foreground">
          {t('dayWise.dayLoading', { date: dateText })}
        </p>
        <div aria-hidden="true" className="space-y-3">
          {[60, 45, 70, 50, 65, 40].map((w) => (
            <div key={w} className="flex justify-between gap-4">
              <div className="h-4 animate-pulse rounded bg-muted motion-reduce:animate-none" style={{ width: `${w}%` }} />
              <div className="h-4 w-24 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            </div>
          ))}
        </div>
      </section>
    );
  } else if (day.kind === 'error') {
    body = (
      <section role="alert" className="space-y-3 rounded-lg border border-border bg-card p-6 text-center shadow-sm">
        <CloudOff className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <h2 className="text-lg font-semibold">{t('dayWise.dayFailed', { date: dateText })}</h2>
        <p className="text-sm text-muted-foreground">{t('dayWise.dayFailedBody')}</p>
        <Button
          className="bg-brand text-brand-foreground hover:bg-brand/90"
          onClick={() => {
            focusNext.current = 'day';
            void loadDay(date);
          }}
        >
          {t('common.tryAgain')}
        </Button>
      </section>
    );
  } else if (editing && person?.isYou) {
    body = balancesVisible ? (
      <EditValues
        dateText={dateText}
        categories={mine}
        inputs={inputs}
        check={check}
        showErrors={showErrors}
        saveError={saveError}
        saving={saving}
        headingRef={editHeadingRef}
        summaryRef={summaryRef}
        saveErrorRef={saveErrorRef}
        onChange={(key: CategoryKey, text: string) => {
          setInputs((current) => ({ ...current, [key]: text }));
          setSaveError((current) => (current === 'dayWise.nothingToSave' ? null : current));
        }}
        onSave={() => void onSave()}
        onCancel={onCancel}
      />
    ) : (
      <section className="space-y-3 rounded-lg border border-border bg-card p-6 shadow-sm">
        <h2 ref={hiddenHeadingRef} tabIndex={-1} className="font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {t('dayWise.hiddenTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('dayWise.hiddenBody')}</p>
        <Button
          className="bg-brand text-brand-foreground hover:bg-brand/90"
          onClick={async () => {
            focusNext.current = 'heading';
            if (!(await showBalances())) focusNext.current = null;
          }}
        >
          <Eye aria-hidden="true" />
          {t('balances.show')}
        </Button>
      </section>
    );
  } else if (person) {
    body = <PersonValues ref={editRef} person={person} categories={day.values.get(person.id)} onEdit={() => void startEditing()} />;
  }

  return (
    <div className="min-h-screen bg-background">
      <AppHeader back={back} menuActions={menuActions} />
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-6 lg:px-8 lg:py-7">
        <aside className="space-y-5 rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5 lg:self-start">
          <h1 className="text-xl font-bold">{t('dayWise.title')}</h1>
          <DayPicker
            dates={dates.dates}
            more={dates.more}
            date={date}
            moreState={moreState}
            onPick={(next) => guarded(() => selectDate(next))}
            onOlder={goOlder}
            onNewer={goNewer}
            onMore={() => void loadMore(true)}
          />
          <Button type="button" variant="outline" className="min-h-11 w-full" disabled={!date || sharing} onClick={() => void shareThisDay()}>
            <Share2 className="h-4 w-4" aria-hidden="true" />
            <span>{t('share.day')}</span>
          </Button>
          {values ? (
            <FamilyTotals people={people} values={values} />
          ) : (
            <div aria-hidden="true" className="space-y-2">
              <div className="h-4 w-32 animate-pulse rounded bg-muted motion-reduce:animate-none" />
              <div className="h-8 w-48 animate-pulse rounded bg-muted motion-reduce:animate-none" />
            </div>
          )}
          <div className="hidden lg:block">{peoplePicker('panel')}</div>
        </aside>
        <div className="mt-4 flex min-w-0 flex-col gap-4 lg:mt-0">
          <div className="lg:hidden">{peoplePicker('buttons')}</div>
          <div role="status">
            {linkNote && (
              <p className="flex items-center gap-2 rounded-lg border border-border bg-muted p-3 text-sm">
                <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
                {linkNote}
              </p>
            )}
            {notice && (
              <p
                ref={noticeRef}
                tabIndex={-1}
                className="flex items-center gap-2 rounded-lg border border-brand bg-brand-soft p-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Check className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
                {notice}
              </p>
            )}
          </div>
          {body}
        </div>
      </main>
      <LeaveDialog
        open={pending !== null}
        count={check.dirty}
        dateText={dateText}
        onKeep={() => setPending(null)}
        onDiscard={() => {
          const go = pending?.go;
          const fromBack = pending?.fromBack;
          guardHandled.current = true;
          // Drop the changes and the guards first, so leaving does not ask again.
          flushSync(() => {
            setPending(null);
            stopEditing();
          });
          if (fromBack) go?.();
          else dropGuardThen(go);
          // flushSync already ran the effects, so focus Edit directly when it is still here.
          if (editRef.current) editRef.current.focus();
          else focusNext.current = 'edit';
        }}
      />
    </div>
  );
}

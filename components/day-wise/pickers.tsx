'use client';

import { useId } from 'react';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Avatar } from '@/components/family-panel';
import { Money } from '@/components/money';
import { dayLabel, groupByMonth, monthLabel, type DayPerson } from '@/lib/day-wise';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const ARROW = 'h-11 w-11 shrink-0 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

/**
 * The day list: only days that have values, newest first, grouped by month.
 * A native select, so a phone shows its own picker and a screen reader hears
 * the month groups. The arrows step to the older or newer day. Older days
 * load a page at a time.
 */
export function DayPicker({
  dates,
  more,
  date,
  moreState,
  onPick,
  onOlder,
  onNewer,
  onMore,
}: {
  dates: readonly string[];
  more: boolean;
  date: string | null;
  moreState: 'idle' | 'loading' | 'error';
  onPick: (date: string) => void;
  onOlder: () => void;
  onNewer: () => void;
  onMore: () => void;
}) {
  const id = 'dw-day';
  const index = date ? dates.indexOf(date) : -1;
  const noOlder = (index === dates.length - 1 && !more) || moreState === 'loading';
  const noNewer = index <= 0;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {t('dayWise.day')}
      </label>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={ARROW}
          aria-label={t('dayWise.older')}
          title={t('dayWise.older')}
          aria-disabled={noOlder || undefined}
          onClick={() => {
            if (!noOlder) onOlder();
          }}
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        <div className="relative min-w-0 flex-1">
          <CalendarDays
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <select
            id={id}
            value={date ?? ''}
            onChange={(event) => onPick(event.target.value)}
            className="h-11 w-full cursor-pointer appearance-none truncate rounded-md border border-input bg-background pl-9 pr-9 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          >
            {groupByMonth(dates).map((group) => (
              <optgroup key={group.month} label={monthLabel(group.month)}>
                {group.dates.map((d) => (
                  <option key={d} value={d}>
                    {dayLabel(d)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          className={ARROW}
          aria-label={t('dayWise.newer')}
          title={t('dayWise.newer')}
          aria-disabled={noNewer || undefined}
          onClick={() => {
            if (!noNewer) onNewer();
          }}
        >
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
      {more && (
        <Button
          type="button"
          variant="ghost"
          className="-ml-2 mt-1 min-h-11 px-2 font-semibold text-brand hover:text-brand"
          aria-disabled={moreState === 'loading' || undefined}
          onClick={() => {
            if (moreState !== 'loading') onMore();
          }}
        >
          {moreState === 'loading' ? t('dayWise.loadingMore') : t('dayWise.moreDays')}
        </Button>
      )}
      {moreState === 'error' && (
        <p role="alert" className="mt-1 text-sm text-destructive-text">
          {t('dayWise.moreFailed')}
        </p>
      )}
    </div>
  );
}

/**
 * Who to show, one person at a time: a list in the side panel on a wide
 * screen, or buttons with a check on the picked one on a phone. Native
 * radios, so arrow keys move between people.
 */
export function PeoplePicker({
  people,
  picked,
  totals,
  onPick,
  variant,
}: {
  people: readonly DayPerson[];
  picked: string;
  /** Each person's total on the day, or null when they have no values. Undefined while the day loads. */
  totals: ReadonlyMap<string, number | null> | null;
  onPick: (memberId: string) => void;
  variant: 'panel' | 'buttons';
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className={cn('font-bold', variant === 'buttons' && 'sr-only')}>{t('dayWise.people')}</legend>
      <div className={variant === 'panel' ? 'mt-1.5' : 'grid grid-cols-2 gap-2 sm:grid-cols-3'}>
        {people.map((person) => {
          const on = person.id === picked;
          const total = totals?.get(person.id);
          const amount =
            totals === null ? (
              '\u00a0'
            ) : total === null || total === undefined ? (
              t('dayWise.noValues')
            ) : (
              <Money paise={total} exact />
            );
          const label = (
            <>
              {person.name}
              {person.isYou && <>{' '}<span className="font-normal text-muted-foreground">{t('home.you')}</span></>}
            </>
          );
          const radio = (
            <input type="radio" name={name} value={person.id} checked={on} onChange={() => onPick(person.id)} className="sr-only" />
          );
          if (variant === 'panel') {
            return (
              <label
                key={person.id}
                className={cn(
                  'flex min-h-14 cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-muted/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                  on && 'bg-brand-soft hover:bg-brand-soft',
                )}
              >
                {radio}
                <span
                  className={cn(
                    'flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-[1.5px] border-brand',
                  )}
                  aria-hidden="true"
                >
                  {on && <span className="h-2 w-2 rounded-full bg-brand" />}
                </span>
                <Avatar name={person.name} />
                <span className="min-w-0 flex-1 truncate font-semibold">{label}</span>
                {/* A space, so the radio's name reads "Asha (you) <amount>". Flex hides it. */}
                {' '}
                <span className="text-right text-sm font-semibold">{amount}</span>
              </label>
            );
          }
          return (
            <label
              key={person.id}
              className={cn(
                'flex min-h-14 cursor-pointer flex-col justify-center rounded-lg border px-3 py-2 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                on ? 'border-2 border-brand bg-brand-soft' : 'border-border bg-card',
              )}
            >
              {radio}
              <span className="flex items-center gap-1 font-semibold">
                {on && <Check className="h-4 w-4 shrink-0 text-brand" strokeWidth={3} aria-hidden="true" />}
                <span className="truncate">{label}</span>
              </span>{' '}
              <span className="text-xs text-muted-foreground">{amount}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

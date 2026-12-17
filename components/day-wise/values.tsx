'use client';

import { forwardRef, useId } from 'react';
import { Lock, Pencil, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useBalanceVisibility } from '@/components/balance-visibility';
import { categoryName } from '@/components/category-breakdown';
import { Avatar } from '@/components/family-panel';
import { Money } from '@/components/money';
import {
  amountOf,
  groupTotal,
  hasValues,
  isLocked,
  personTotal,
  RISK_GROUPS,
  shownCategories,
  type DayCategories,
  type DayPerson,
} from '@/lib/day-wise';
import { CATEGORIES } from '@/lib/categories';
import { t, type MessageKey } from '@/lib/i18n';

export const GROUP_TITLES: Record<(typeof RISK_GROUPS)[number]['id'], MessageKey> = {
  higher: 'dayWise.groupHigher',
  lower: 'dayWise.groupLower',
};

/** The family total for the day, split by risk, and who has no values. */
export function FamilyTotals({
  people,
  values,
}: {
  people: readonly DayPerson[];
  values: ReadonlyMap<string, DayCategories>;
}) {
  const withValues = people.filter((p) => hasValues(values.get(p.id)));
  const missing = people.filter((p) => !hasValues(values.get(p.id)));
  const sum = (keys?: readonly (typeof CATEGORIES)[number][]) =>
    withValues.reduce((total, p) => total + (keys ? groupTotal(values.get(p.id), keys) : personTotal(values.get(p.id))), 0);
  return (
    <section aria-labelledby="dw-family-total">
      <p className="text-sm text-muted-foreground">
        {t('dayWise.peopleWithValues', { count: String(withValues.length), total: String(people.length) })}
      </p>
      <h2 id="dw-family-total" className="mt-4 text-[13px] font-medium text-muted-foreground">
        {t('dayWise.familyTotal')}
      </h2>
      <p className="my-1 break-words text-[28px] font-bold leading-tight tracking-tight">
        <Money paise={sum()} exact />
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-2">
        {RISK_GROUPS.map((group) => (
          <div key={group.id} className="rounded-md bg-muted/60 p-2.5">
            <dt className="text-xs text-muted-foreground">{t(GROUP_TITLES[group.id])}</dt>
            <dd className="break-words text-sm font-semibold">
              <Money paise={sum(group.categories)} exact />
            </dd>
          </div>
        ))}
      </dl>
      {missing.length > 0 && withValues.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          {t('dayWise.leftOut', { names: missing.map((p) => p.name).join(', ') })}
        </p>
      )}
    </section>
  );
}

/** One person's values on the day, read only, grouped by risk with group totals. */
export const PersonValues = forwardRef<
  HTMLButtonElement,
  { person: DayPerson; categories: DayCategories | undefined; onEdit: () => void }
>(function PersonValues({ person, categories, onEdit }, editRef) {
  const { balancesVisible } = useBalanceVisibility();
  const headingId = useId();
  const hintId = useId();
  const any = hasValues(categories);
  const hidden = CATEGORIES.length - RISK_GROUPS.reduce((n, g) => n + shownCategories(categories, g.categories).length, 0);
  return (
    <section aria-labelledby={headingId} className="rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5 lg:px-6">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar name={person.name} size="md" />
        <h2 id={headingId} className="min-w-0 flex-1 text-lg font-semibold">
          {person.name}
          {person.isYou && <>{' '}<span className="font-normal text-muted-foreground">{t('home.you')}</span></>}
        </h2>
        {any && (
          <p className="text-right">
            <span className="block text-xs text-muted-foreground">{t('dayWise.total')}</span>
            <Money paise={personTotal(categories)} exact className="font-bold" />
          </p>
        )}
      </div>
      {person.isYou ? (
        <div className="mt-4">
          <Button
            ref={editRef}
            type="button"
            className="w-full bg-brand text-brand-foreground hover:bg-brand/90 sm:w-auto"
            aria-describedby={balancesVisible ? undefined : hintId}
            onClick={onEdit}
          >
            <Pencil aria-hidden="true" />
            {t('dayWise.edit')}
          </Button>
          {!balancesVisible && (
            <p id={hintId} className="mt-1 text-xs text-muted-foreground">
              {t('dayWise.editHint')}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-3 flex items-start gap-2 text-sm text-muted-foreground">
          <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {person.noAccount ? t('dayWise.noAccount', { name: person.name }) : t('member.readOnly', { name: person.name })}
        </p>
      )}
      {any ? (
        <>
          <div className="mt-2 grid gap-x-8 md:grid-cols-2">
            {RISK_GROUPS.map((group) => {
              const keys = shownCategories(categories, group.categories);
              return (
                <div key={group.id}>
                  <div className="flex items-baseline justify-between gap-3 border-b border-border pb-2 pt-4">
                    <h3 className="text-sm font-semibold">{t(GROUP_TITLES[group.id])}</h3>
                    <Money paise={groupTotal(categories, group.categories)} exact className="text-sm font-semibold" />
                  </div>
                  {keys.length > 0 ? (
                    <dl className="divide-y divide-border">
                      {keys.map((key) => (
                        <div key={key} className="flex items-start justify-between gap-3 py-2.5">
                          <dt className="text-sm">
                            {categoryName(key)}
                            {isLocked(categories, key) && (
                              <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                                {t('dayWise.fromAccounts')}
                              </span>
                            )}
                          </dt>
                          <dd className="text-right text-sm font-medium">
                            <Money paise={amountOf(categories?.[key])} exact />
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="py-2.5 text-sm text-muted-foreground">{t('dayWise.groupEmpty')}</p>
                  )}
                </div>
              );
            })}
          </div>
          {hidden > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {t(person.isYou ? 'dayWise.hiddenCountEdit' : 'dayWise.hiddenCount', { count: String(hidden) })}
            </p>
          )}
        </>
      ) : (
        <p className="mt-4 text-sm text-muted-foreground">{t('dayWise.noValues')}</p>
      )}
    </section>
  );
});

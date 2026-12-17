'use client';

import { forwardRef, type RefObject } from 'react';
import { AlertCircle, Check, CloudOff, Lock, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { categoryName } from '@/components/category-breakdown';
import { Money } from '@/components/money';
import { GROUP_TITLES } from '@/components/day-wise/values';
import type { CategoryKey } from '@/lib/database.types';
import { amountOf, isLocked, RISK_GROUPS, type DayCategories, type DayInputs, type EditCheck, type FieldError } from '@/lib/day-wise';
import { t, type MessageKey } from '@/lib/i18n';
import { formatInrExact, paiseToInput } from '@/lib/money';
import { cn } from '@/lib/utils';

export const ERROR_TEXT: Record<FieldError, MessageKey> = {
  negative: 'dayWise.error.negative',
  decimals: 'dayWise.error.decimals',
  notNumber: 'dayWise.error.notNumber',
  tooBig: 'dayWise.error.tooBig',
};

export function boxId(key: CategoryKey): string {
  return `dw-value-${key}`;
}

/**
 * The signed-in person's own values for the day, all 20 categories. A
 * category set by holdings that day shows its amount with a note and has no
 * box. Errors show after Save, next to the box and in a list at the top.
 * Only rendered while balances are shown.
 */
export function EditValues({
  dateText,
  categories,
  inputs,
  check,
  showErrors,
  saveError,
  saving,
  headingRef,
  summaryRef,
  saveErrorRef,
  onChange,
  onSave,
  onCancel,
}: {
  dateText: string;
  categories: DayCategories | undefined;
  inputs: DayInputs;
  check: EditCheck;
  showErrors: boolean;
  saveError: MessageKey | null;
  saving: boolean;
  headingRef: RefObject<HTMLHeadingElement>;
  summaryRef: RefObject<HTMLDivElement>;
  saveErrorRef: RefObject<HTMLDivElement>;
  onChange: (key: CategoryKey, text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const errors = showErrors ? (Object.entries(check.errors) as [CategoryKey, FieldError][]) : [];
  // Keep the list in the order of the boxes.
  const order = RISK_GROUPS.flatMap((g) => g.categories as readonly CategoryKey[]);
  errors.sort(([a], [b]) => order.indexOf(a) - order.indexOf(b));
  // Count every box that differs, valid or not, so the bar agrees with the leave prompt.
  const changeCount = check.dirty;
  const quiet = saveError === 'dayWise.nothingToSave';
  return (
    <section aria-labelledby="dw-edit-title" className="space-y-4">
      {saveError && !quiet && (
        <div
          ref={saveErrorRef}
          tabIndex={-1}
          role="alert"
          className="flex items-start gap-3 rounded-lg border-2 border-destructive-text bg-card p-4 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CloudOff className="mt-0.5 h-5 w-5 shrink-0 text-destructive-text" aria-hidden="true" />
          <p>
            <span className="block font-semibold">{t(saveError)}</span>
            {saveError === 'dayWise.saveFailed' && <span className="block">{t('dayWise.saveFailedNext')}</span>}
          </p>
        </div>
      )}
      <ErrorSummary ref={summaryRef} errors={errors} />
      <div>
        <h2 id="dw-edit-title" ref={headingRef} tabIndex={-1} className="text-lg font-semibold outline-none">
          {t('dayWise.editingTitle', { date: dateText })}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('dayWise.editHelp')}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('dayWise.blank')}</p>
      </div>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        {RISK_GROUPS.map((group) => (
          <fieldset key={group.id} className="rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5">
            <legend className="px-1 font-semibold">{t(GROUP_TITLES[group.id])}</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              {group.categories.map((key) => (
                <EditRow
                  key={key}
                  category={key}
                  categories={categories}
                  text={inputs[key] ?? ''}
                  error={showErrors ? check.errors[key] : undefined}
                  changed={check.changes[key] !== undefined}
                  readOnly={saving}
                  onChange={(text) => onChange(key, text)}
                />
              ))}
            </div>
          </fieldset>
        ))}
        <div
          role="region"
          aria-label={t('dayWise.editBar')}
          className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-lg sm:border"
        >
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">{dateText}</span>
            <span className="text-muted-foreground">
              {': '}
              {changeCount === 0
                ? t('dayWise.noChanges')
                : changeCount === 1
                  ? t('dayWise.changesOne')
                  : t('dayWise.changes', { count: String(changeCount) })}
            </span>
          </p>
          <Button type="button" variant="outline" aria-disabled={saving || undefined} onClick={() => !saving && onCancel()}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" className="bg-brand text-brand-foreground hover:bg-brand/90" aria-disabled={saving || undefined}>
            <Check aria-hidden="true" />
            {saving ? t('common.saving') : t('common.save')}
          </Button>
          <p role="status" className="basis-full text-sm text-muted-foreground">
            {quiet ? t('dayWise.nothingToSave') : ''}
          </p>
        </div>
      </form>
    </section>
  );
}

const ErrorSummary = forwardRef<HTMLDivElement, { errors: [CategoryKey, FieldError][] }>(function ErrorSummary({ errors }, ref) {
  if (errors.length === 0) return null;
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="region"
      aria-labelledby="dw-error-title"
      className="rounded-lg border-2 border-destructive-text bg-card p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <h2 id="dw-error-title" className="flex items-center gap-2 font-semibold text-destructive-text">
        <AlertCircle className="h-5 w-5 shrink-0" aria-hidden="true" />
        {errors.length === 1 ? t('dayWise.errorTitleOne') : t('dayWise.errorTitle', { count: String(errors.length) })}
      </h2>
      <ul className="mt-2 list-disc space-y-1 pl-6 text-sm">
        {errors.map(([key, error]) => (
          <li key={key}>
            <a
              href={`#${boxId(key)}`}
              className="inline-flex min-h-11 items-center underline underline-offset-2"
              onClick={(event) => {
                event.preventDefault();
                document.getElementById(boxId(key))?.focus();
              }}
            >
              {categoryName(key)}: {t(ERROR_TEXT[error])}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
});

function EditRow({
  category,
  categories,
  text,
  error,
  changed,
  readOnly,
  onChange,
}: {
  category: CategoryKey;
  categories: DayCategories | undefined;
  text: string;
  error: FieldError | undefined;
  changed: boolean;
  readOnly: boolean;
  onChange: (text: string) => void;
}) {
  const id = boxId(category);
  const name = categoryName(category);
  if (isLocked(categories, category)) {
    return (
      <div role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-locked`}>
        <p id={`${id}-label`} className="mb-1.5 text-sm font-medium">
          {name}
        </p>
        <p className="flex min-h-11 items-center">
          <Money paise={amountOf(categories?.[category])} exact className="font-semibold" />
        </p>
        <p id={`${id}-locked`} className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {t('dayWise.locked')}
        </p>
      </div>
    );
  }
  const saved = categories?.[category]?.categoryPaise ?? 0;
  const describedBy = error ? `${id}-error` : changed ? `${id}-was` : undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
        {name}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground" aria-hidden="true">
          ₹
        </span>
        <Input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          value={text}
          readOnly={readOnly}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn('h-11 scroll-mb-28 scroll-mt-24 pl-7', error ? 'border-2 border-destructive-text' : changed && 'border-2 border-brand')}
          onChange={(event) => onChange(event.target.value)}
        />
      </div>
      {error ? (
        <p id={`${id}-error`} className="mt-1 flex items-start gap-1.5 text-sm text-destructive-text">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {t(ERROR_TEXT[error])}
        </p>
      ) : changed ? (
        <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span id={`${id}-was`}>{t('dayWise.was', { amount: formatInrExact(saved) })}</span>
          <Button
            type="button"
            variant="ghost"
            className="h-11 min-w-11 px-2 text-xs font-semibold text-brand hover:text-brand"
            aria-label={t('dayWise.undoLabel', { name })}
            aria-disabled={readOnly || undefined}
            onClick={() => {
              if (readOnly) return;
              onChange(paiseToInput(saved));
              // This button goes away once the box is back to its saved value.
              document.getElementById(id)?.focus();
            }}
          >
            {t('dayWise.undo')}
          </Button>
        </p>
      ) : null}
    </div>
  );
}

/** "Leave without saving?", shown before anything would drop unsaved changes. */
export function LeaveDialog({
  open,
  count,
  dateText,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  count: number;
  dateText: string;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onKeep()}>
      <DialogContent role="alertdialog" className="max-w-md bg-card">
        <DialogHeader>
          <DialogTitle>{t('dayWise.leaveTitle')}</DialogTitle>
          <DialogDescription>
            {count === 1
              ? t('dayWise.leaveBodyOne', { date: dateText })
              : t('dayWise.leaveBody', { count: String(count), date: dateText })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2">
          <Button className="bg-brand text-brand-foreground hover:bg-brand/90" onClick={onKeep}>
            {t('dayWise.keep')}
          </Button>
          <Button variant="outline" className="text-destructive-text hover:text-destructive-text" onClick={onDiscard}>
            {t('dayWise.discard')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

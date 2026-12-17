'use client';

import { AlertTriangle, CheckCircle2, Circle, Loader2, MinusCircle, XCircle } from 'lucide-react';
import type { StepView } from '@/lib/refresh';
import { stepReasonKey, type LoginRow, type RowStatus, type RunView } from '@/lib/refresh-ui/view-state';
import { cn } from '@/lib/utils';
import { rt as t } from '@/lib/refresh-ui/i18n';
import { Money } from '@/components/money';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { stepText } from './step-text';
import { LoginBlockNotice } from './login-block-notice';
import type { BlockView } from '@/hooks/use-refresh-controller';

const ROW_BADGE: Record<RowStatus, string> = {
  waiting: 'border-border bg-transparent text-muted-foreground',
  running: 'bg-secondary text-secondary-foreground',
  needs_user: 'bg-primary text-primary-foreground',
  done: 'bg-accent text-accent-foreground',
  failed: 'bg-destructive text-destructive-foreground',
  stopped: 'bg-destructive text-destructive-foreground',
  cancelled: 'border-border bg-muted text-muted-foreground',
};

function StepIcon({ step }: { step: StepView }) {
  const cls = 'h-4 w-4 shrink-0';
  switch (step.status) {
    case 'done':
      return <CheckCircle2 className={cn(cls, 'text-accent')} aria-hidden />;
    case 'failed':
      return <XCircle className={cn(cls, 'text-destructive')} aria-hidden />;
    case 'skipped':
      return <MinusCircle className={cn(cls, 'text-muted-foreground')} aria-hidden />;
    case 'running':
      return <Loader2 className={cn(cls, 'animate-spin text-primary')} aria-hidden />;
    case 'needs_user':
      return <AlertTriangle className={cn(cls, 'text-primary')} aria-hidden />;
    default:
      return <Circle className={cn(cls, 'text-muted-foreground')} aria-hidden />;
  }
}

/**
 * One login's card in the Refresh screen's Steps drawer: its steps with their state, the last thing
 * automation did, and a timeout. Prompts for the person are not here: they sit in the top bar.
 */
export function LoginRowCard({ row, view }: { row: LoginRow; view: RunView }) {
  return (
    <li className="space-y-2 rounded-md border bg-card p-3" data-testid={`row-${row.loginId}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 font-medium">{row.label}</span>
        <Badge className={cn('whitespace-nowrap', ROW_BADGE[row.status])} data-testid="row-badge" data-status={row.status}>{t(`refresh.status.${row.status}`)}</Badge>
      </div>
      <ul className="space-y-1 text-sm">
        {row.steps.map((s) => (
          <li key={s.id} className="flex items-start gap-2" data-testid={`step-${s.id}`} data-status={s.status}>
            <StepIcon step={s} />
            <span className="min-w-0">
              <span>{stepText(t, s.kind, s.target)}</span>
              <span className="sr-only"> {t(`refresh.status.${s.status}`)}</span>
              {s.errorCode && (s.status === 'failed' || s.status === 'skipped') && (
                <span className="block text-xs text-muted-foreground">{t(stepReasonKey(s.errorCode, row.loginId, view.securityStop))}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {row.lastAction && row.status !== 'done' && (
        <p className="text-xs text-muted-foreground" data-testid="last-action">
          {t('refresh.lastAction', { action: row.lastAction })}
        </p>
      )}
      {row.timedOut && (
        <p className="flex items-center gap-2 text-xs font-medium text-destructive" data-testid="timed-out">
          <AlertTriangle className="h-4 w-4" aria-hidden />
          {t('refresh.timedOut')}
        </p>
      )}
    </li>
  );
}

export interface RunSummaryViewProps {
  view: RunView;
  canRetry: boolean;
  onRetry: () => void;
  storeFailed: boolean;
  /** Logins the next run skips, and the deliberate way to clear one. */
  blocks?: BlockView[];
  onClearBlock?: (loginId: string) => Promise<boolean>;
}

export function RunSummaryView({ view, canRetry, onRetry, storeFailed, blocks = [], onClearBlock }: RunSummaryViewProps) {
  const s = view.summary;
  if (!s) return null;
  const updated = s.results.filter((a) => a.saved);
  const notDone = s.steps.filter((x) => x.status !== 'done');
  return (
    <section className="space-y-3 rounded-md border bg-card p-3" data-testid="summary" aria-label={t('refresh.summary.title')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{t('refresh.summary.title')}</h3>
        <span className="text-sm text-muted-foreground">
          {t('refresh.summary.counts', { done: s.counts.done, failed: s.counts.failed, skipped: s.counts.skipped })}
        </span>
      </div>
      {s.status === 'cancelled' && <p className="text-sm">{t('refresh.summary.cancelled')}</p>}
      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t('refresh.summary.updated')}</h4>
        {updated.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('refresh.summary.noneUpdated')}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {updated.map((a) => (
              <li key={a.stepId} className="flex flex-wrap justify-between gap-2" data-testid={`result-${a.stepId}`}>
                <span>
                  {a.loginLabel} · {t(`refresh.step.${a.target}`)}
                  {a.count !== null && <span className="text-muted-foreground"> · {t('refresh.summary.items', { count: a.count })}</span>}
                </span>
                {a.totalPaise !== null && <Money paise={a.totalPaise} />}
              </li>
            ))}
          </ul>
        )}
      </div>
      {notDone.length > 0 && (
        <div className="space-y-1">
          <h4 className="text-sm font-medium">{t('refresh.summary.failedSteps')}</h4>
          <ul className="space-y-1 text-sm">
            {notDone.map((x) => (
              <li key={x.id}>
                <span className="font-medium">
                  {x.loginLabel} · {stepText(t, x.kind, x.target)}
                </span>
                {x.errorCode && <span className="block text-xs text-muted-foreground">{t(stepReasonKey(x.errorCode, x.loginId, view.securityStop))}</span>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t('refresh.summary.keptNote')}</p>
        </div>
      )}
      {blocks.map((b) => (
        <LoginBlockNotice key={b.loginId} block={b} where="summary" onClear={onClearBlock ?? (async () => false)} canClear={!!onClearBlock} />
      ))}
      {storeFailed && (
        <Alert variant="destructive">
          <AlertDescription>{t('refresh.summary.storeFailed')}</AlertDescription>
        </Alert>
      )}
      {canRetry && (
        <Button type="button" onClick={onRetry}>
          {t('refresh.summary.retry')}
        </Button>
      )}
    </section>
  );
}

'use client';

import { useRef, useState, type ComponentType, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Eye, Hand, Loader2, Lock, Minus, ShieldAlert, Square, X } from 'lucide-react';
import type { Clock } from '@/lib/refresh';
import type { LoginHelp } from '@/lib/refresh/events';
import type { BankPageProps } from '@/lib/refresh-ui/deps';
import { rt as t } from '@/lib/refresh-ui/i18n';
import { barStep, currentRow, progress, type RunView } from '@/lib/refresh-ui/view-state';
import type { BlockView } from '@/hooks/use-refresh-controller';
import { cn } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { CodePrompt, Countdown, newFocusMemory, type FocusMemory } from './code-prompt';
import { LoginRowCard, RunSummaryView } from './run-panel';
import { stepText } from './step-text';

export interface RunScreenProps {
  view: RunView;
  clock: Clock;
  BankPage: ComponentType<BankPageProps>;
  /** Opens the keyboard on the in-app code box once it has the focus (RefreshPlatform.showKeyboard). */
  showKeyboard?: (opts?: { takeFocus?: boolean }) => void;
  onAnswer: (stepId: string, value: string) => boolean;
  onSkip: (stepId: string) => void;
  /** Asks the bank for a new code (an OTP prompt that offers it). */
  onResend?: (stepId: string) => void;
  /** The provider of a login, by display name (for example "PNB"), for the bar and the OTP prompt. */
  providerOf?: (loginId: string) => string | undefined;
  /** The vault locked during the run: a line under the bar says so. */
  vaultLocked: boolean;
  /** Hide: the screen goes away, the refresh keeps going (automation waits while the page is not shown). */
  onHide: () => void;
  onStop: () => void;
  /** Finished: closes the screen. */
  onClose: () => void;
  canRetry: boolean;
  onRetry: () => void;
  storeFailed: boolean;
  blocks?: BlockView[];
  onClearBlock?: (loginId: string) => Promise<boolean>;
  /** Shown under the summary once the run finished: the typing part of the refresh. */
  afterSummary?: ReactNode;
}

/** The hint under a login prompt, by what the person does on the page (LoginHelp; none in user_types). */
const LOGIN_HINT: Record<LoginHelp | 'none', string> = {
  none: 'refresh.bankPage.loginHint',
  tap_login: 'refresh.bankPage.loginHintFilled',
  finish: 'refresh.bankPage.loginHintFinish',
  handover_wait: 'refresh.bankPage.loginHintHandoverWait',
  handover_filled: 'refresh.bankPage.loginHintHandoverFilled',
  handover_finish: 'refresh.bankPage.loginHintHandoverFinish',
  handover_not_filled: 'refresh.bankPage.loginHintHandoverNotFilled',
  solve_puzzle: 'refresh.bankPage.loginHintSolvePuzzle',
};

/**
 * The provider page itself, filling the space under the bar. The page is shared: the person can use
 * it the whole time, and automation keeps going. Only while the app types a login does native
 * lock it (the engine's page lock), which the bar announces.
 */

function PageArea({ view, BankPage }: { view: RunView; BankPage: ComponentType<BankPageProps> }) {
  return (
    <section className="relative min-h-0 flex-1 bg-background" aria-label={t('refresh.bankPage.title')} data-testid="bank-page-area" data-locked={String(view.pageLocked)}>
      {view.bankPage.visible ? (
        <BankPage interactive origin={view.bankPage.origin} />
      ) : (
        <p className="p-4 text-sm text-muted-foreground">{t('refresh.bankPage.notShown')}</p>
      )}
    </section>
  );
}

function Hint({ icon, children, tone = 'info', testId }: { icon: ReactNode; children: ReactNode; tone?: 'info' | 'prompt'; testId: string }) {
  return (
    <div
      className={cn('flex items-center gap-2 rounded-sm px-2 py-1 text-xs', tone === 'info' ? 'bg-secondary text-secondary-foreground' : 'bg-primary/20 text-foreground')}
      data-testid={testId}
    >
      {icon}
      <span className="min-w-0">{children}</span>
    </div>
  );
}

/**
 * The Refresh screen while a run goes and once it is over, full screen. A top bar says which
 * login runs and the step being executed, with progress, Steps, Hide and Stop. The provider page fills
 * the rest. Prompts for the person (CAPTCHA, OTP) grow the bar, above the keyboard. The Steps
 * drawer and the bar only ever take space from the page, never cover it: the native page is drawn
 * over the app, so it gets exactly the box below them.
 */
export function RunScreen(props: RunScreenProps) {
  const { view, clock, BankPage, showKeyboard, onAnswer, onSkip, onResend, providerOf, vaultLocked } = props;
  const finished = !!view.summary;
  const [stepsOpen, setStepsOpen] = useState(false);
  // Outlives each CodePrompt, which unmounts between asks (see CodePromptProps.focusMemory).
  const focusMemory = useRef<FocusMemory>(newFocusMemory());
  // Finished: the summary replaces the page. After a security stop the page comes first, so the
  // person can finish there by hand.
  const [showPage, setShowPage] = useState(!!view.securityStop);
  // A new run starts with the drawer closed and the page shown. Adjusted during render, as React
  // recommends for state that follows a prop.
  const [seenRun, setSeenRun] = useState(view.runId);
  const [seenStop, setSeenStop] = useState(view.securityStop);
  if (seenRun !== view.runId) {
    setSeenRun(view.runId);
    setStepsOpen(false);
    setShowPage(false);
  }
  if (seenStop !== view.securityStop) {
    setSeenStop(view.securityStop);
    if (view.securityStop) setShowPage(true);
  }

  const p = progress(view);
  const row = currentRow(view);
  const rowIndex = row ? view.rows.indexOf(row) : 0;
  const providerName = row ? providerOf?.(row.loginId) : undefined;
  const step = barStep(view);
  const prompt = view.prompt && !finished ? view.prompt : null;
  const promptRow = prompt ? view.rows.find((r) => r.loginId === prompt.loginId) : null;
  const pct = p.total ? (p.finished / p.total) * 100 : 0;
  const position = t('refresh.screen.position', { finished: p.finished, total: p.total, login: rowIndex + 1, logins: view.rows.length });

  const vaultLine = vaultLocked && (
    <Alert data-testid="vault-locked-run" role="status" className="rounded-none border-x-0 border-t-0 py-2">
      <Lock className="h-4 w-4" aria-hidden />
      <AlertDescription className="text-xs">{t('refresh.vaultLockedRun')}</AlertDescription>
    </Alert>
  );

  if (finished && !showPage) {
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="run-screen" data-mode="summary">
        <header className="flex flex-none flex-col gap-1.5 border-b bg-popover px-3 py-2" data-testid="run-bar">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">{t('refresh.titleDone')}</h2>
            <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={props.onClose} aria-label={t('refresh.screen.closeLabel')}>
              <X className="h-4 w-4" aria-hidden />
            </Button>
          </div>
          <Progress value={pct} className="h-1.5" aria-label={t('refresh.progress', p)} aria-valuetext={t('refresh.progress', p)} />
        </header>
        {vaultLine}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {view.securityStop && <SecurityAlert view={view} />}
          <RunSummaryView
            view={view}
            storeFailed={props.storeFailed}
            canRetry={false}
            onRetry={props.onRetry}
            blocks={props.blocks}
            onClearBlock={props.onClearBlock}
          />
          {props.afterSummary}
        </div>
        <footer className="flex flex-none flex-wrap gap-2 border-t bg-background px-3 py-2">
          {view.bankPage.visible && (
            <Button type="button" variant="outline" className="flex-1" onClick={() => setShowPage(true)}>
              <Eye className="mr-1 h-4 w-4" aria-hidden />
              {t('refresh.screen.showPage')}
            </Button>
          )}
          {props.canRetry && (
            <Button type="button" className="flex-1" onClick={props.onRetry}>
              {t('refresh.summary.retry')}
            </Button>
          )}
          <Button type="button" variant="outline" className="flex-1" onClick={props.onClose}>
            {t('refresh.close')}
          </Button>
        </footer>
      </div>
    );
  }

  const stop = step.kind === 'security';
  let icon: ReactNode;
  let stepLine: string;
  switch (step.kind) {
    case 'security':
      icon = <ShieldAlert className="h-5 w-5 shrink-0 text-destructive" aria-hidden />;
      stepLine = t('refresh.security.title', { label: view.securityStop?.label ?? '' });
      break;
    case 'needs':
      icon = <AlertTriangle className="h-5 w-5 shrink-0 text-primary" aria-hidden />;
      // A picture puzzle is the person's on the page: said as that, not as a login to type.
      stepLine = step.what === 'login' && view.prompt?.loginHelp === 'solve_puzzle' ? t('refresh.screen.needs_puzzle') : t(`refresh.screen.needs_${step.what}`);
      break;
    case 'locked':
      icon = <Lock className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />;
      stepLine = t('refresh.screen.typingLogin');
      break;
    case 'action':
      icon = finished ? <Eye className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden /> : <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden />;
      stepLine = finished ? t('refresh.titleDone') : step.text;
      break;
    case 'step':
      icon = <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden />;
      stepLine = stepText(t, step.step.kind, step.step.target);
      break;
    default:
      icon = <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden />;
      stepLine = finished ? t('refresh.titleDone') : t('refresh.screen.starting');
  }

  let hint: ReactNode;
  if (stop) {
    hint = (
      <Hint icon={<ShieldAlert className="h-4 w-4 shrink-0" aria-hidden />} testId="security-stop">
        {t('refresh.security.body', { label: view.securityStop?.label ?? '' })}
        {view.securityStop && view.lowered.includes(view.securityStop.loginId) ? ` ${t('refresh.security.lowered')}` : ''}
      </Hint>
    );
  } else if (finished) {
    hint = (
      <Hint icon={<Hand className="h-4 w-4 shrink-0" aria-hidden />} testId="bank-page-mode">
        {t('refresh.bankPage.yours')}
      </Hint>
    );
  } else if (view.pageLocked) {
    hint = (
      <Hint icon={<Lock className="h-4 w-4 shrink-0" aria-hidden />} testId="page-locked">
        {prompt && prompt.inApp && prompt.kind === 'captcha' ? t('refresh.screen.lockedForCaptcha') : t('refresh.screen.locked')}
      </Hint>
    );
  } else if (prompt && prompt.kind === 'login') {
    hint = (
      <div className="space-y-1 rounded-sm bg-primary/20 px-2 py-1" data-testid="login-prompt">
        <p className="text-xs font-medium">{t(LOGIN_HINT[prompt.loginHelp ?? 'none'])}</p>
        <Countdown deadline={prompt.deadline} clock={clock} compact />
      </div>
    );
  } else if (prompt && !prompt.inApp) {
    hint = (
      <div className="space-y-1 rounded-sm bg-primary/20 px-2 py-1" data-testid="on-page-prompt">
        <p className="text-xs font-medium">{t(prompt.appFinishes && prompt.kind === 'captcha' ? 'refresh.prompt.onPageAppFinishes_captcha' : `refresh.prompt.onPage_${prompt.kind}`)}</p>
        <Countdown deadline={prompt.deadline} clock={clock} compact />
      </div>
    );
  } else if (!prompt) {
    hint = (
      <Hint icon={<Hand className="h-4 w-4 shrink-0" aria-hidden />} testId="bank-page-mode">
        {t('refresh.screen.shared')}
      </Hint>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="run-screen" data-mode="page">
      <header className={cn('flex flex-none flex-col gap-1.5 border-b px-3 py-2', stop ? 'bg-destructive/10' : 'bg-popover')} data-testid="run-bar">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate text-xs text-muted-foreground" data-testid="bar-login">
              {providerName && row?.label && !row.label.startsWith(providerName) ? `${providerName} · ` : ''}
              {row?.label ?? ''}
            </span>
          </div>
          <div className="flex flex-none items-center gap-1">
            {finished ? (
              <>
                <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => setShowPage(false)}>
                  {view.securityStop ? t('refresh.screen.summary') : t('refresh.screen.backToSummary')}
                </Button>
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={props.onClose} aria-label={t('refresh.screen.closeLabel')}>
                  <X className="h-4 w-4" aria-hidden />
                </Button>
              </>
            ) : (
              <>
                <Button type="button" size="icon" variant="ghost" className="h-8 w-8" onClick={props.onHide} aria-label={t('refresh.screen.hideLabel')} title={t('refresh.screen.hideLabel')}>
                  <Minus className="h-4 w-4" aria-hidden />
                </Button>
                <Button type="button" size="sm" variant="destructive" className="h-8" onClick={props.onStop}>
                  <Square className="mr-1 h-3.5 w-3.5 fill-current" aria-hidden />
                  {t('refresh.screen.stop')}
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {icon}
          <span className="min-w-0 truncate text-[15px] font-semibold" data-testid="bar-step" aria-live="polite">
            {stepLine}
          </span>
        </div>
        <Progress value={pct} className="h-1.5" aria-label={position} />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground" data-testid="bar-position">{position}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs font-semibold"
            onClick={() => setStepsOpen((v) => !v)}
            aria-expanded={stepsOpen}
            aria-controls="refresh-steps"
          >
            {t('refresh.screen.steps')}
            {stepsOpen ? <ChevronUp className="ml-1 h-4 w-4" aria-hidden /> : <ChevronDown className="ml-1 h-4 w-4" aria-hidden />}
          </Button>
        </div>
        {/* One live region that stays mounted: each hint is read when it appears or changes (the login
            hint changes mid-login). While the app types a login under the lock the step line changes
            too, so the lock is read twice, as in fully automatic. The countdown inside is role=timer
            with aria-live=off, so its ticks are not read. */}
        <div role="status" data-testid="run-hint" className="empty:sr-only">
          {hint}
        </div>
        {prompt && prompt.inApp && (prompt.kind === 'otp' || prompt.kind === 'captcha') && (
          <CodePrompt prompt={prompt} providerName={(promptRow && providerOf?.(promptRow.loginId)) || (promptRow?.label ?? '')} clock={clock} onSubmit={onAnswer} onSkip={onSkip} onResend={onResend} showKeyboard={showKeyboard} focusMemory={focusMemory} pageLocked={view.pageLocked} compact />
        )}
      </header>
      {vaultLine}
      {stepsOpen && (
        <div id="refresh-steps" className="max-h-[40vh] flex-none space-y-2 overflow-y-auto border-b bg-background px-3 py-2" data-testid="steps-drawer">
          {/* The note comes first, so it shows when the drawer opens (code-review.md R1-4). */}
          <p className="text-xs text-muted-foreground">{t('refresh.screen.drawerNote')}</p>
          <ul className="space-y-2" aria-label={t('refresh.screen.stepsLabel')}>
            {view.rows.map((r) => (
              <LoginRowCard key={r.loginId} row={r} view={view} />
            ))}
          </ul>
        </div>
      )}
      <PageArea view={view} BankPage={BankPage} />
    </div>
  );
}

function SecurityAlert({ view }: { view: RunView }) {
  if (!view.securityStop) return null;
  return (
    <Alert variant="destructive" data-testid="security-alert">
      <ShieldAlert className="h-4 w-4" aria-hidden />
      <AlertDescription>
        {t('refresh.security.body', { label: view.securityStop.label })}
        {view.lowered.includes(view.securityStop.loginId) ? ` ${t('refresh.security.lowered')}` : ''}
      </AlertDescription>
    </Alert>
  );
}

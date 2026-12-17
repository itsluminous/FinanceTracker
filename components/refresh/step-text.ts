import type { LoginTarget, StepKind, TargetKind } from '@/lib/refresh';
import type { RefreshT } from '@/lib/refresh-ui/i18n';

/** "Log in", "Balances" or "Fixed deposits". */
export function stepText(t: RefreshT, kind: StepKind, target: TargetKind | null): string {
  if (kind === 'login') return t('refresh.step.login');
  if (target) return t(`refresh.step.${target}`);
  // A read with no known target (a newer engine): name it plainly, never mislabel it.
  return t('refresh.step.other');
}

/** Names a stored step (which has only ids) from the current Settings. */
export function describeStoredStep(
  t: RefreshT,
  step: { loginId: string; target: TargetKind | null; kind: StepKind },
  logins: readonly LoginTarget[],
): { label: string; step: string } {
  const login = logins.find((l) => l.id === step.loginId);
  return { label: login?.label ?? '', step: stepText(t, step.kind, step.target) };
}

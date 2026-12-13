import { t } from '@/lib/i18n';

/** Full-page loading state. role=status so a screen reader announces it once. */
export function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background" role="status" aria-live="polite">
      <div className="text-center">
        <div
          className="mx-auto h-8 w-8 animate-spin rounded-full border-4 border-muted border-t-primary motion-reduce:animate-none"
          aria-hidden="true"
        />
        <p className="mt-4 text-muted-foreground">{t('common.loading')}</p>
      </div>
    </div>
  );
}

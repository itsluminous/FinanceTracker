'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';

/**
 * Loading and error states of a page body. Loading shows grey blocks in the
 * shape of the page and says it once to a screen reader. Error says what
 * happened and offers Try again.
 */
export function PageState({
  state,
  loadingText,
  errorText,
  onRetry,
}: {
  state: 'loading' | 'error';
  loadingText: string;
  errorText: string;
  onRetry: () => Promise<void> | void;
}) {
  const [retrying, setRetrying] = useState(false);
  if (state === 'loading') {
    return (
      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-6 lg:px-8 lg:py-7">
        <p role="status" className="sr-only">
          {loadingText}
        </p>
        <div aria-hidden="true" className="space-y-4">
          <div className="h-36 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
          <div className="h-56 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
        </div>
        <div aria-hidden="true" className="mt-4 space-y-4 lg:mt-0">
          <div className="h-80 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
          <div className="h-56 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
        </div>
      </main>
    );
  }
  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      <section className="space-y-4 rounded-lg border border-border bg-card p-6 shadow-sm">
        <p role="alert">{errorText}</p>
        <Button
          aria-disabled={retrying || undefined}
          onClick={async () => {
            if (retrying) return;
            setRetrying(true);
            try {
              await onRetry();
            } finally {
              setRetrying(false);
            }
          }}
        >
          {retrying ? t('common.retrying') : t('common.tryAgain')}
        </Button>
      </section>
    </main>
  );
}

'use client';

import { useState } from 'react';
import { DatabaseZap, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { t } from '@/lib/i18n';
import { reloadPage } from '@/lib/native/full-load';

/**
 * Shown when Supabase cannot be reached, most often because a free-tier
 * project paused after a quiet week, or when the build has no Supabase settings.
 */
export function DatabaseUnavailable({ reason = 'unreachable' }: { reason?: 'unreachable' | 'unconfigured' }) {
  const [retrying, setRetrying] = useState(false);

  const handleRetry = () => {
    setRetrying(true);
    reloadPage();
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <div className="mx-auto mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/30">
            <DatabaseZap className="h-6 w-6 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          </div>
          <CardTitle>
            <h1>{t('db.unavailableTitle')}</h1>
          </CardTitle>
          <CardDescription>{t('db.unavailableShort')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {reason === 'unconfigured' ? t('db.notConfigured') : t('db.unavailableBody')}
          </p>
          <Button onClick={handleRetry} disabled={retrying} className="w-full">
            <RefreshCw
              className={`mr-2 h-4 w-4 ${retrying ? 'animate-spin motion-reduce:animate-none' : ''}`}
              aria-hidden="true"
            />
            {retrying ? t('common.retrying') : t('common.tryAgain')}
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}

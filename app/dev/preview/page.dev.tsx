'use client';

/**
 * DEV-ONLY PREVIEW. Routed only under `next dev` (the `dev.tsx` page
 * extension exists only in that phase), so it is never in a build or the
 * static export. Under `npm run dev:preview` the whole app runs against an
 * in-memory fake Supabase with made-up families. This page resets that data,
 * can make the fake "go offline", and lists the accounts to sign in with.
 */
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ThemeToggle } from '@/components/theme-toggle';
import { BACKEND_KIND } from '@/lib/db/browser-client';
import { previewFake } from '@/lib/dev-preview/fake-browser-client';
import { PREVIEW_ACCOUNTS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import { t } from '@/lib/i18n';

export default function DevPreviewPage() {
  const router = useRouter();
  const [offline, setOffline] = useState(() => (BACKEND_KIND === 'preview' ? previewFake().snapshot().offline : false));

  if (BACKEND_KIND !== 'preview') {
    return (
      <main className="mx-auto max-w-xl p-8">
        <p role="alert">Start the app with npm run dev:preview to use made-up families.</p>
      </main>
    );
  }

  const start = (goOffline: boolean) => {
    const seed = previewSeed();
    seed.offline = goOffline;
    previewFake().reset(seed);
    setOffline(goOffline);
    router.push('/auth/login');
  };

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <div className="flex justify-end">
        <ThemeToggle />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>{t('preview.title')}</h1>
          </CardTitle>
          <CardDescription>{t('preview.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm">
            Password for every account: <code>{PREVIEW_PASSWORD}</code>
          </p>
          <ul className="space-y-1 text-sm">
            {PREVIEW_ACCOUNTS.map((account) => (
              <li key={account.email}>
                <code>{account.email}</code>: {account.shows}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">Now: {offline ? 'offline' : 'online'}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => start(false)}>Reset and start</Button>
            <Button variant="outline" onClick={() => start(true)}>
              Reset and start offline
            </Button>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

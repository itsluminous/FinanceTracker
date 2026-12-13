'use client';

/**
 * DEV-ONLY PREVIEW. Routed only under `next dev` (the `dev.tsx` page
 * extension exists only in that phase), so it is never in a build or the
 * static export. Under `npm run dev:preview` the whole app runs against an
 * in-memory fake Supabase with made-up families. This page resets that data,
 * can make the fake "go offline", and lists the accounts to sign in with.
 */
import { useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ThemeToggle } from '@/components/theme-toggle';
import { BACKEND_KIND } from '@/lib/db/browser-client';
import { previewFake } from '@/lib/dev-preview/fake-browser-client';
import { PREVIEW_ACCOUNTS, PREVIEW_PASSWORD, previewSeed } from '@/lib/dev-preview/preview-data';
import { resolveLanding } from '@/lib/landing';
import type { Db } from '@/lib/db/types';

const noSubscribe = () => () => {};

export default function DevPreviewPage() {
  const router = useRouter();
  // The fake keeps its state in sessionStorage, which the server render cannot
  // see, so the server and the first browser render both say online.
  const offline = useSyncExternalStore(
    noSubscribe,
    () => BACKEND_KIND === 'preview' && previewFake().snapshot().offline,
    () => false,
  );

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
    router.push('/auth/login');
  };

  // Browser automation may not type into a password field, so this signs in
  // with the made-up password through the same Supabase call and landing
  // rule the sign-in form uses.
  const signInAs = async (email: string) => {
    const fake = previewFake();
    const { error } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
    if (error) return;
    router.push(await resolveLanding(fake as unknown as Db));
  };

  const signUpAs = async (email: string) => {
    const fake = previewFake();
    const { error } = await fake.auth.signUp({ email, password: PREVIEW_PASSWORD });
    if (!error) await signInAs(email);
  };

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <div className="flex justify-end">
        <ThemeToggle />
      </div>
      <Card>
        <CardHeader>
          <CardTitle>
            <h1>Dev preview</h1>
          </CardTitle>
          <CardDescription>Pick a made-up family to try the app with. Nothing here reaches a real database.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm">
            Password for every account: <code>{PREVIEW_PASSWORD}</code>
          </p>
          <ul className="space-y-1 text-sm">
            {PREVIEW_ACCOUNTS.map((account) => (
              <li key={account.email} className="flex flex-wrap items-center gap-2">
                <code>{account.email}</code>: {account.shows}
                {account.email === 'neha@example.com' ? (
                  <Button size="sm" variant="outline" onClick={() => void signUpAs(account.email)}>
                    Sign up as neha
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => void signInAs(account.email)}>
                    Sign in as {account.email.split('@')[0]}
                  </Button>
                )}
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

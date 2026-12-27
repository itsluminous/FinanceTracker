'use client';

/**
 * DEV-ONLY PREVIEW. Routed only under `next dev` (the `dev.tsx` page
 * extension exists only in that phase), so it is never in a build or the
 * static export. Under `npm run dev:preview` the whole app runs against an
 * in-memory fake Supabase with made-up families. This page resets that data,
 * can make the fake "go offline", and lists the accounts to sign in with.
 */
import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ThemeToggle } from '@/components/theme-toggle';
import { BACKEND_KIND } from '@/lib/db/browser-client';
import { previewFake } from '@/lib/dev-preview/fake-browser-client';
import { PREVIEW_ACCOUNTS, PREVIEW_PASSWORD, previewFailRpc, previewSeed } from '@/lib/dev-preview/preview-data';
import { resolveLanding } from '@/lib/landing';
import type { Db } from '@/lib/db/types';

const noSubscribe = () => () => {};

export default function DevPreviewPage() {
  return (
    <Suspense fallback={null}>
      <DevPreview />
    </Suspense>
  );
}

/**
 * Shortcuts for scripted checks: /dev/preview?reset=1&as=asha&next=/settings
 * resets the made-up data, signs in as asha and opens /settings. slow=1 and
 * fail=1 turn on the two switches below. failday=YYYY-MM-DD makes that day's
 * values fail to load, and failsave=1 makes saving values fail, for the
 * Day-wise page's error states. oldrate=1 seeds Asha's US stocks with a rate
 * from August, so Home finds it old, and failrate=1 makes the made-up USD to
 * INR rate fail. logins=1 seeds Asha's provider logins for Settings > Accounts.
 */
function useShortcuts(signInAs: (email: string, next?: string) => Promise<void>) {
  const params = useSearchParams();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || BACKEND_KIND !== 'preview') return;
    const as = params.get('as');
    if (!as && !params.get('reset')) return;
    done.current = true;
    if (params.get('reset')) previewFake().reset(previewSeed({ history: true, typed: true, oldRate: !!params.get('oldrate'), logins: !!params.get('logins') }));
    const failDay = params.get('failday');
    previewFake().configure({
      latencyMs: params.get('slow') ? 1500 : 0,
      failRpc: previewFailRpc({ totals: !!params.get('fail'), save: !!params.get('failsave'), rate: !!params.get('failrate') }),
      failDates: failDay ? [failDay] : [],
    });
    if (as) void signInAs(`${as}@example.com`, params.get('next') ?? undefined);
  }, [params, signInAs]);
}

function DevPreview() {
  const router = useRouter();
  // Bumped after a knob changes, so the snapshot below is read again.
  const [, setKnobVersion] = useState(0);
  const knobText = useSyncExternalStore(
    noSubscribe,
    () => {
      if (BACKEND_KIND !== 'preview') return '0,0';
      const state = previewFake().snapshot();
      return `${(state.latencyMs ?? 0) > 0 ? 1 : 0},${(state.failRpc ?? []).includes('family_daily_totals') ? 1 : 0}`;
    },
    () => '0,0',
  );
  const knobs = { slow: knobText[0] === '1', failTotals: knobText[2] === '1' };
  // The fake keeps its state in sessionStorage, which the server render cannot
  // see, so the server and the first browser render both say online.
  const offline = useSyncExternalStore(
    noSubscribe,
    () => BACKEND_KIND === 'preview' && previewFake().snapshot().offline,
    () => false,
  );

  const start = (goOffline: boolean) => {
    const seed = previewSeed({ history: true, typed: true });
    seed.offline = goOffline;
    previewFake().reset(seed);
    router.push('/auth/login');
  };

  // Browser automation may not type into a password field, so this signs in
  // with the made-up password through the same Supabase call and landing
  // rule the sign-in form uses.
  const signInAs = async (email: string, next?: string) => {
    const fake = previewFake();
    const { error } = await fake.auth.signInWithPassword({ email, password: PREVIEW_PASSWORD });
    if (error) return;
    router.push(next && next.startsWith('/') && !next.startsWith('//') ? next : await resolveLanding(fake as unknown as Db));
  };
  useShortcuts(signInAs);

  if (BACKEND_KIND !== 'preview') {
    return (
      <main className="mx-auto max-w-xl p-8">
        <p role="alert">Start the app with npm run dev:preview to use made-up families.</p>
      </main>
    );
  }


  const setKnobs = (next: { slow: boolean; failTotals: boolean }) => {
    previewFake().configure({
      latencyMs: next.slow ? 1500 : 0,
      failRpc: next.failTotals ? ['family_daily_totals'] : [],
      failDates: previewFake().snapshot().failDates,
    });
    setKnobVersion((v) => v + 1);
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
          <div className="space-y-2 text-sm">
            <h2 className="font-semibold">Screens to try</h2>
            <ul className="list-disc space-y-1 pl-5">
              <li>Home with three members and three years of values: sign in as asha. Tick and untick members, change the range, zoom.</li>
              <li>Member detail: tap a member on Home. Asha edits her own, Ravi and Meera are read only.</li>
              <li>Add or edit my values: Add or edit my values on Home.</li>
              <li>
                Day-wise data: the 3-dot menu as asha. Her newest day, 12 Dec 2026, has bank and fixed deposit values from a
                balance refresh, so Edit shows them locked. Over a year of weekly days shows Show older days. Empty: leela. A day
                that fails to load: add failday=2026-12-05 to the address. A save that fails: add failsave=1.
              </li>
              <li>Settings and Family as an admin: asha. As a member: ravi.</li>
              <li>Invitations, accept and decline: kabir. Sign up with an invite: neha.</li>
              <li>Empty home: leela. No family: dev.</li>
              <li>Loading and error: turn on the switches below, then open Home.</li>
            </ul>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" aria-pressed={knobs.slow} onClick={() => setKnobs({ ...knobs, slow: !knobs.slow })}>
              Slow answers: {knobs.slow ? 'on' : 'off'}
            </Button>
            <Button variant="outline" aria-pressed={knobs.failTotals} onClick={() => setKnobs({ ...knobs, failTotals: !knobs.failTotals })}>
              Totals fail: {knobs.failTotals ? 'on' : 'off'}
            </Button>
          </div>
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

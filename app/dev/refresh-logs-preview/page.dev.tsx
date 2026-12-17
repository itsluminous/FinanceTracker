'use client';

/**
 * DEV-ONLY PREVIEW: /dev/refresh-logs-preview?platform=android|web&logs=sample|none&dialog=open&theme=light|dark
 *
 * Routed only under `next dev` (the `dev.tsx` page extension exists only in that phase,
 * lib/dev-preview/page-extensions.ts), so a build and its static export never contain it. It
 * renders the real Settings > Refresh logs page (SettingsShell and RefreshLogsView) with a made-up
 * log source: the phone's detailed logs (platform=android, from lib/diagnostics/testing/samples,
 * built through the real recorder) or the web's step lists (platform=web, through stepsRecord).
 * Share goes to a stand-in that only remembers what it was given. Sign in first with
 * /dev/preview?reset=1&as=asha&next=<this page>, so the Settings frame has a family.
 */
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTheme } from 'next-themes';
import RefreshLogsPage from '@/app/settings/refresh-logs/page';
import { LogSharerContext, RefreshLogSourceContext } from '@/components/settings/refresh-log-source';
import type { LogSharer } from '@/lib/diagnostics/share';
import { deviceLogSource, stepsRecord, type RefreshLogSource } from '@/lib/diagnostics/source';
import { sampleStore } from '@/lib/diagnostics/testing/samples';
import type { LogRecord } from '@/lib/diagnostics/record';

const DAY = 24 * 60 * 60 * 1000;
const L_HDFC = '7d1c3a52-0f6e-4c1a-9b8e-2a4f5c6d7e8f';
const L_PNB = '5e6f7a8b-1c2d-4e3f-8a9b-0c1d2e3f4a5b';

/** Two unfinished runs as the web reads them from refresh_runs and refresh_steps. */
function webRecords(now: number): LogRecord[] {
  const iso = (ms: number) => new Date(ms).toISOString();
  const logins = [
    { id: L_HDFC, provider: 'hdfc', label: 'HDFC savings', memberId: 'm', loginMode: 'auto' as const },
    { id: L_PNB, provider: 'pnb', label: 'PNB joint', memberId: 'm', loginMode: 'auto' as const },
  ];
  const run = (id: string, at: number, status: 'partial' | 'cancelled') => ({
    id,
    recordDate: iso(at).slice(0, 10),
    mode: 'full' as const,
    parentRunId: null,
    status,
    startedAt: iso(at),
    finishedAt: iso(at + 400_000),
  });
  const step = (id: string, runId: string, order: number, loginId: string, kind: 'login' | 'read', status: 'done' | 'failed' | 'skipped', errorCode: string | null, at: number) => ({
    id,
    runId,
    loginId,
    kind,
    status,
    errorCode,
    stepOrder: order,
    retryOf: null,
    startedAt: status === 'skipped' ? null : iso(at),
    finishedAt: iso(at + 60_000),
  });
  const a = 'a1b2c3d4-0000-4000-8000-00000000000a';
  const b = 'a1b2c3d4-0000-4000-8000-00000000000b';
  const t1 = now - 3 * 60 * 60 * 1000;
  const t2 = now - 3 * DAY;
  const out = [
    stepsRecord(run(a, t1, 'partial'), [
      step('s1', a, 0, L_HDFC, 'login', 'done', null, t1),
      step('s2', a, 1, L_HDFC, 'read', 'done', null, t1),
      step('s3', a, 2, L_HDFC, 'read', 'failed', 'page_not_loaded', t1),
      step('s4', a, 3, L_PNB, 'login', 'failed', 'otp_timeout', t1),
      step('s5', a, 4, L_PNB, 'read', 'skipped', 'login_failed', t1),
      step('s6', a, 5, L_PNB, 'read', 'skipped', 'login_failed', t1),
    ], logins),
    stepsRecord(run(b, t2, 'cancelled'), [
      step('s7', b, 0, L_PNB, 'login', 'failed', 'cancelled', t2),
      step('s8', b, 1, L_PNB, 'read', 'skipped', 'cancelled', t2),
      step('s9', b, 2, L_PNB, 'read', 'skipped', 'cancelled', t2),
    ], logins),
  ];
  return out.filter((r): r is LogRecord => r !== null);
}

/** Share and copy go nowhere: the preview only shows what would be shared. */
const previewSharer: LogSharer = {
  native: true,
  webShare: false,
  download: false,
  share: async () => 'done',
  copy: async () => true,
  downloadText: () => true,
};

export default function RefreshLogsPreviewPage() {
  if (process.env.NODE_ENV !== 'development') return null;
  return (
    <Suspense fallback={null}>
      <Preview />
    </Suspense>
  );
}

function Preview() {
  const params = useSearchParams();
  const platform = params.get('platform') === 'web' ? 'web' : 'android';
  const none = params.get('logs') === 'none';
  const openDialog = params.get('dialog') === 'open';
  const theme = params.get('theme');
  const { setTheme } = useTheme();
  useEffect(() => {
    if (theme === 'light' || theme === 'dark') setTheme(theme);
  }, [theme, setTheme]);

  const [now] = useState(() => Date.now());
  const source = useMemo<RefreshLogSource>(() => {
    if (none) return { kind: platform === 'web' ? 'database' : 'device', list: async () => [] };
    if (platform === 'web') return { kind: 'database', list: async () => webRecords(now) };
    return deviceLogSource(sampleStore(now).store);
  }, [platform, none, now]);

  // Opens the first log's preview, as a tap on its Share would.
  useEffect(() => {
    if (!openDialog || none) return;
    let tries = 0;
    const timer = setInterval(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-testid^="refresh-log-"] button');
      if (button || ++tries > 50) {
        clearInterval(timer);
        button?.click();
      }
    }, 100);
    return () => clearInterval(timer);
  }, [openDialog, none, platform]);

  return (
    <RefreshLogSourceContext.Provider value={source}>
      <LogSharerContext.Provider value={previewSharer}>
        <RefreshLogsPage />
      </LogSharerContext.Provider>
    </RefreshLogSourceContext.Provider>
  );
}

/**
 * Each refresh preview scene stops on its own frame, under Strict Mode as in `next dev`.
 * A scene that runs past its frame gives a screenshot of the wrong state, so the frame's
 * text is checked here. Made-up example-bank fixtures only.
 */
import * as fs from 'fs';
import * as path from 'path';
import { StrictMode } from 'react';
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FakePage } from '@/lib/refresh/testing/fake-host';

let query = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(query),
  useRouter: () => ({ push() {}, replace() {} }),
  usePathname: () => '/dev/refresh-preview',
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ setTheme() {}, resolvedTheme: 'light' }) }));

import { RefreshPreviewRoute } from '@/app/dev/refresh-preview/refresh-preview.dev';
import { SCENES, type Scene } from '@/app/dev/refresh-preview/scene-names';

function examplePages(): Record<string, FakePage> {
  const dir = path.join(process.cwd(), 'lib/refresh/__fixtures__/example');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8')) as { fixtures: { file: string; url: string; title?: string }[] };
  const pages: Record<string, FakePage> = {};
  for (const f of manifest.fixtures) pages[f.url] = { html: fs.readFileSync(path.resolve(dir, f.file), 'utf8'), title: f.title ?? '' };
  return pages;
}

/** Text that only the scene's frame shows, and text that would mean it ran past it. */
const FRAMES: Record<Scene, { has: string[]; not?: string[] }> = {
  starting: { has: ['Needs you: OTP', '0 of 6 steps · login 1 of 2'] },
  progress: { has: ['Click "Accounts"', '1 of 6 steps · login 1 of 2'] },
  steps: { has: ['Click "Accounts"', 'Balances Running', 'The page below gets smaller while this is open.'] },
  'login-locked': { has: ['Typing the login', 'The page is locked for a moment while the app types the login.'] },
  captcha: { has: ['HDFC savings', 'Needs you: CAPTCHA', 'Try 1 of 3'] },
  otp: { has: ['HDFC savings', 'Needs you: OTP'], not: ['Needs you: CAPTCHA'] },
  'otp-wrong': { has: ['Log in Failed', 'The site did not accept the OTP.', 'PNB savingsWaiting'], not: ['Refresh finished', 'Needs you'] },
  login: { has: ['Needs you: log in on the page'] },
  timeout: { has: ['PNB savings', 'Needs you: OTP', '3 of 6 steps · login 2 of 2'] },
  security: { has: ['showed a security prompt'] },
  offer: { has: ["Today's last refresh partly failed", 'Retry failed only'] },
  summary: { has: ['Refresh finished', '3 done · 1 failed · 2 skipped'] },
  web: { has: ['Refresh runs in the Android app'] },
  'no-logins': { has: ['You have no logins the app can read yet.'] },
  'blocked-offer': { has: ['Not run, so the password was not entered again.'] },
  'blocked-summary': { has: ['PNB savings is skipped'] },
  unlock: { has: ['Unlock the vault'] },
  'unlocked-progress': { has: ['Click "Deposits"', '3 of 6 steps · login 1 of 2'] },
  'vault-locked': { has: ['The vault locked during this refresh.'] },
  maintenance: { has: ['The site is down for maintenance'] },
  'late-login': { has: ['Refresh finished', '6 done · 0 failed · 0 skipped'], not: ['The page looked different'] },
};

describe('refresh preview scenes', () => {
  const pages = examplePages();
  beforeAll(() => {
    // jsdom lacks these. The preview scrolls one row into view and the dialog measures itself.
    Element.prototype.scrollIntoView ??= function () {};
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });
  afterEach(() => {
    cleanup();
    delete document.body.dataset.previewReady;
  });

  it('covers every scene', () => {
    expect(Object.keys(FRAMES).sort()).toEqual([...SCENES].sort());
  });

  it.each([...SCENES])('%s stops on its frame', async (scene) => {
    query = `state=${scene}`;
    render(
      <StrictMode>
        <RefreshPreviewRoute pages={pages} />
      </StrictMode>,
    );
    await waitFor(() => expect(document.body.dataset.previewReady).toBe(scene), { timeout: 30_000, interval: 100 });
    // Give a driver that should have stopped a moment to run on, if it were going to.
    await new Promise((r) => setTimeout(r, 300));
    const text = (document.body.textContent ?? '').replace(/\s+/g, ' ');
    const { has, not = [] } = FRAMES[scene];
    for (const s of has) expect(text).toContain(s.replace(/\s+/g, ' '));
    for (const s of not) expect(text).not.toContain(s);
  }, 40_000);
});

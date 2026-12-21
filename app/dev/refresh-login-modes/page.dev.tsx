/**
 * DEV-ONLY PREVIEW: /dev/refresh-login-modes (under `npm run dev:preview`); pick EPFO or Zerodha on the page.
 *
 * "Fill my login, I tap Login" for a provider whose login the app hands over after the fill, end
 * to end in a browser: the login saved in this preview with its mode, the vault's own unlock
 * prompt, the vault decrypting the saved fields, the fill, and the person finishing on the page.
 * The provider page is the provider's own adapter over its HAND-WRITTEN fixtures (made-up values,
 * lib/refresh/__fixtures__): nothing is fetched and no provider site is loaded. Routed only under
 * `next dev` (page.dev.tsx); a build and its static export never contain it.
 */
import * as fs from 'fs';
import * as path from 'path';
import { notFound } from 'next/navigation';
import type { FakePage } from '@/lib/refresh/testing/fake-host';
import { RefreshLoginModes } from './refresh-login-modes.dev';
import { SHAPE_URLS, type ShapeId } from './urls';

const FIX = path.join(process.cwd(), 'lib/refresh/__fixtures__');

/** The fixture each stand-in URL shows (as in the engine's scenarios). Paths are fixed here, never taken from the request. */
const FILES: Record<ShapeId, Record<string, string>> = {
  epfo: {
    [SHAPE_URLS.epfo.login]: 'epfo/synthetic/passbook-login.html',
    [SHAPE_URLS.epfo.home]: 'epfo/desktop/home.html',
    [SHAPE_URLS.epfo.loggedOut]: 'epfo/synthetic/passbook-logged-out.html',
  },
  zerodha: {
    [SHAPE_URLS.zerodha.login]: 'zerodha/mobile/login.html',
    [SHAPE_URLS.zerodha.dashboard]: 'zerodha/mobile/dashboard-disclosure.html',
    'kite:dashboard': 'zerodha/mobile/dashboard.html',
    'kite:dashboard-menu': 'zerodha/mobile/dashboard-menu.html',
    [SHAPE_URLS.zerodha.equity]: 'zerodha/mobile/holdings-equity.html',
    [SHAPE_URLS.zerodha.all]: 'zerodha/mobile/holdings-all.html',
    'kite:all-menu': 'zerodha/mobile/holdings-all-menu.html',
    [SHAPE_URLS.zerodha.loggedOut]: 'zerodha/mobile/logged-out.html',
  },
};

function pagesFor(shape: ShapeId): Record<string, FakePage> {
  const pages: Record<string, FakePage> = {};
  for (const [url, rel] of Object.entries(FILES[shape])) {
    const file = path.resolve(FIX, rel);
    if (!file.startsWith(FIX + path.sep)) continue;
    pages[url] = { html: fs.readFileSync(file, 'utf8'), title: shape === 'epfo' ? 'EPFO | Member Passbook' : 'Kite' };
  }
  return pages;
}

export default function RefreshLoginModesPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <RefreshLoginModes pages={{ epfo: pagesFor('epfo'), zerodha: pagesFor('zerodha') }} />;
}

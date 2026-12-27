/**
 * DEV-ONLY PREVIEW: /dev/refresh-login-modes (under `npm run dev:preview`); pick a provider and a login
 * mode on the page.
 *
 * "Fill my login, I tap Login" and "Fully automatic" end to end in a browser: the login saved in this preview with its mode, the vault's own unlock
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
    [SHAPE_URLS.epfo.unknown]: 'epfo/desktop/unknown.html',
    'epfo:otp': 'epfo/synthetic/passbook-login-otp.html',
  },
  kfintech: {
    [SHAPE_URLS.kfintech.login]: 'kfintech/mobile/login.html',
    'kfin:login-refused': 'kfintech/mobile/login-refused.html',
    [SHAPE_URLS.kfintech.otp]: 'kfintech/mobile/otp-sent.html',
    'kfin:otp': 'kfintech/mobile/otp.html',
    [SHAPE_URLS.kfintech.dashboard]: 'kfintech/mobile/dashboard.html',
    'kfin:menu': 'kfintech/mobile/dashboard-menu.html',
    [SHAPE_URLS.kfintech.loggedOut]: 'kfintech/mobile/login.html',
    [SHAPE_URLS.kfintech.unknown]: 'kfintech/mobile/unknown.html',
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
    'kite:twofa': 'zerodha/mobile/twofa.html',
  },
  tata_aia: {
    [SHAPE_URLS.tata_aia.login]: 'tata-aia/mobile/login.html',
    'tata:otp': 'tata-aia/mobile/otp.html',
    'tata:refused': 'tata-aia/mobile/login-error.html',
    [SHAPE_URLS.tata_aia.dashboard]: 'tata-aia/mobile/dashboard.html',
    'tata:menu': 'tata-aia/mobile/menu-open.html',
    'tata:logout': 'tata-aia/mobile/logout-confirm.html',
    [SHAPE_URLS.tata_aia.loggedOut]: 'tata-aia/mobile/logged-out.html',
  },
  groww: {
    [SHAPE_URLS.groww.landing]: 'groww/mobile/landing.html',
    [SHAPE_URLS.groww.login]: 'groww/mobile/login.html',
    'groww:email': 'groww/mobile/login-email.html',
    'groww:password': 'groww/mobile/login-password.html',
    [SHAPE_URLS.groww.otp]: 'groww/mobile/otp.html',
    [SHAPE_URLS.groww.pin]: 'groww/mobile/pin.html',
    [SHAPE_URLS.groww.explore]: 'groww/mobile/explore.html',
    [SHAPE_URLS.groww.stocks]: 'groww/mobile/stocks.html',
    'groww:stocks-current': 'groww/mobile/stocks.html',
    [SHAPE_URLS.groww.funds]: 'groww/mobile/funds-day-change.html',
    'groww:funds-current': 'groww/mobile/funds.html',
  },
  icici: {
    [SHAPE_URLS.icici.start]: 'icici/synthetic/login.html',
    [SHAPE_URLS.icici.login]: 'icici/synthetic/login.html',
    'icici:puzzle': 'icici/desktop/login-puzzle.html',
    'icici:login-again': 'icici/desktop/login-again.html',
    'icici:busy-after-puzzle': 'icici/desktop/login-busy-after-puzzle.html',
    [SHAPE_URLS.icici.overview]: 'icici/synthetic/landing.html',
    [SHAPE_URLS.icici.shown]: 'icici/desktop/overview.html',
    [SHAPE_URLS.icici.menu]: 'icici/synthetic/mobile-phone-menu-open.html',
    [SHAPE_URLS.icici.menuDeposits]: 'icici/desktop/menu-deposits.html',
    [SHAPE_URLS.icici.deposits]: 'icici/desktop/deposits.html',
    [SHAPE_URLS.icici.depositsMenu]: 'icici/synthetic/mobile-phone-menu-open-deposits.html',
    [SHAPE_URLS.icici.feedback]: 'icici/synthetic/mobile-logout-feedback.html',
    [SHAPE_URLS.icici.loggedOut]: 'icici/synthetic/logged-out.html',
    [SHAPE_URLS.icici.unknown]: 'icici/synthetic/logged-out.html',
  },
};

const TITLES: Record<ShapeId, string> = { epfo: 'EPFO | Member Passbook', kfintech: 'NPS KFintech', zerodha: 'Kite', tata_aia: 'Tata AIA Life Insurance', groww: 'Groww', icici: 'ICICI Bank- Net Banking' };

function pagesFor(shape: ShapeId): Record<string, FakePage> {
  const pages: Record<string, FakePage> = {};
  for (const [url, rel] of Object.entries(FILES[shape])) {
    const file = path.resolve(FIX, rel);
    if (!file.startsWith(FIX + path.sep)) continue;
    pages[url] = { html: fs.readFileSync(file, 'utf8'), title: TITLES[shape] };
  }
  return pages;
}

export default function RefreshLoginModesPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <RefreshLoginModes pages={{ epfo: pagesFor('epfo'), kfintech: pagesFor('kfintech'), zerodha: pagesFor('zerodha'), tata_aia: pagesFor('tata_aia'), groww: pagesFor('groww'), icici: pagesFor('icici') }} />;
}

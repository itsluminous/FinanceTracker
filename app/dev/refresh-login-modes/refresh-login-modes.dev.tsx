'use client';

/**
 * Dev preview only (imported by page.dev.tsx, which `next build` never sees). Refresh over the dev
 * preview's fake Supabase, as AppRefresh wires it in the Android app, for one provider in the login
 * mode picked on the page: the login, its saved mode, the vault, its unlock prompt and the resolver
 * that decrypts each saved field are the app's own, and so are the provider's adapter and the
 * Refresh dialog that asks each CAPTCHA and OTP. The provider page is the engine's fake host over
 * that provider's hand-written fixtures, and its answers (a page drawn after a tap) are scripted
 * here. Every value is made up.
 * - Fill my login, I tap Login: "Finish on the page (as you)" stands in for what the person does on
 *   the page, none of which the app types or taps.
 * - Fully automatic: the app types every saved field and taps each sign-in button itself, and asks
 *   the CAPTCHA and OTP in the app. "Site answer" picks how the stand-in site answers Login: it
 *   accepts, it refuses, it shows a page the reader does not know, or (ICICI) it draws its picture
 *   puzzle, which "Solve the puzzle (as you)" stands in for.
 */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useSession } from '@/components/auth-handler';
import { RefreshDialog } from '@/components/refresh/refresh-dialog';
import { useVaultUnlockGate } from '@/components/refresh/vault-unlock-gate';
import { useReportRefreshBusy } from '@/lib/app-lock/refresh-activity';
import { BACKEND_KIND } from '@/lib/db/browser-client';
import { Button } from '@/components/ui/button';
import { useVaultOptional, VaultProvider } from '@/components/vault/vault-provider';
import { currentUser, verifyAccountPassword } from '@/lib/db/client';
import type { Db } from '@/lib/db/types';
import { useRefreshController } from '@/hooks/use-refresh-controller';
import { createProviderLogin } from '@/lib/db/provider-logins';
import { listRefreshLogins, ownMemberId } from '@/lib/db/refresh';
import { toSecretRow } from '@/lib/vault';
import { MemoryRefreshStore, MemoryResultSink, systemClock, type LoginTarget, type ProviderAdapter } from '@/lib/refresh';
import { epfoAdapter, EPFO_SEL } from '@/lib/refresh/adapters/epfo';
import { kfintechAdapter, KFINTECH_SEL } from '@/lib/refresh/adapters/kfintech';
import { zerodhaAdapter, ZERODHA_SEL } from '@/lib/refresh/adapters/zerodha';
import { tataAiaAdapter, TATA_AIA_SEL } from '@/lib/refresh/adapters/tata-aia';
import { growwAdapter, GROWW_SEL } from '@/lib/refresh/adapters/groww';
import { iciciAdapter, ICICI_SEL } from '@/lib/refresh/adapters/icici';
import { FakeHost, type FakePage, type Transition } from '@/lib/refresh/testing/fake-host';
import type { BankPageProps, RefreshDeps, RefreshPlatform } from '@/lib/refresh-ui/deps';
import { vaultUnlocker } from '@/lib/refresh-ui/vault-resolver';
import { defaultLoginMode, offeredLoginModes, providerById, type LoginMode, type ProviderEntry } from '@/lib/providers/registry';
import { rt } from '@/lib/refresh-ui/i18n';
import { appPolicyStore } from '@/lib/refresh-ui/app-policy-store';
import { SHAPE_URLS, type ShapeId } from './urls';

/** How the stand-in site answers the app's Login tap (fully automatic only). */
type SiteAnswer = 'accepts' | 'refuses' | 'unknown' | 'puzzle';
type Rules = Record<string, Record<string, Transition>>;

interface Shape {
  adapter: ProviderAdapter;
  /** What the person does on the page in "Fill my login, I tap Login", in words (no values). */
  personDoes: string;
  /** The login page's URL: "Finish on the page" shows only there. */
  login: string;
  /** What the person's own steps on the page end in (the fake host's userNavigate and userClick). */
  finish: (host: FakeHost) => void;
  /** The site's answers to taps, by how it answers Login. */
  clicks: (answer: SiteAnswer) => Rules;
  /** The site's answers to the app's typing (a button enabled once a field holds a value). */
  fills?: Rules;
  /** The answers a site can give: shapes that offer only one give no choice. */
  answers: readonly SiteAnswer[];
  /** The selectors the app may fill, to mark them filled in the frame. */
  fields: string[];
  /** Steps that stay the person's in fully automatic, shown as a button on that page (no values). `content`: only while the page shows that page key. */
  steps?: Array<{ url: string; content?: string; label: string; act: (host: FakeHost) => void }>;
  /** Addresses the stand-in site sends on to another (ICICI's root to its login page). */
  redirects?: Record<string, string>;
  /** Page variants drawn from the fixtures (a button enabled), by page key. */
  variants?: (pages: Record<string, FakePage>) => Record<string, FakePage>;
}

const DISCLOSURE_OK = 'dialog.risk-disclosure-modal-modal button.button-blue';
const EPFO_BOX = (i: number) => `${EPFO_SEL.otpBoxes}:nth-of-type(${i + 1})`;
const TATA_BOX = (i: number) => `${TATA_AIA_SEL.otpBox}:nth-of-type(${i + 1})`;
const BOXES = (box: (i: number) => string) => Array.from({ length: 6 }, (_, i) => box(i));
const KEY_DONE = (step: string) => `${step} div.otpInput88Numpad div[id="numpad98Iddone"]`;
const variant = (page: FakePage | undefined, edit: (html: string) => string): FakePage => ({ html: edit(page?.html ?? ''), title: page?.title });

const SHAPES: Record<ShapeId, Shape> = {
  epfo: {
    adapter: epfoAdapter,
    personDoes: 'type the CAPTCHA, tap Sign In, then type the OTP in its six boxes',
    login: SHAPE_URLS.epfo.login,
    finish: (host) => host.userNavigate(SHAPE_URLS.epfo.home),
    clicks: (answer) => ({
      [SHAPE_URLS.epfo.home]: { [EPFO_SEL.logout]: { goto: SHAPE_URLS.epfo.loggedOut } },
      [SHAPE_URLS.epfo.login]: {
        [EPFO_SEL.loginSubmit]: answer === 'accepts' ? { morph: 'epfo:otp' } : answer === 'refuses' ? { goto: SHAPE_URLS.epfo.loggedOut } : { goto: SHAPE_URLS.epfo.unknown },
        [EPFO_SEL.otpVerify]: { goto: SHAPE_URLS.epfo.home },
      },
    }),
    // EPFO opens the boxes one by one as each is typed, then Verify once all six hold a digit.
    fills: { [SHAPE_URLS.epfo.login]: { [EPFO_BOX(0)]: { morph: 'epfo:otp-open' }, [EPFO_BOX(5)]: { morph: 'epfo:otp-ready' } } },
    answers: ['accepts', 'refuses', 'unknown'],
    fields: [EPFO_SEL.username, EPFO_SEL.password, EPFO_SEL.captchaInput, ...BOXES(EPFO_BOX)],
    variants: (p) => ({
      'epfo:otp-open': variant(p['epfo:otp'], (h) => h.replace(/ disabled=""/g, '')),
      'epfo:otp-ready': variant(p['epfo:otp'], (h) => h.replace(/ disabled=""/g, '').replace(' disabled="disabled"', '')),
    }),
  },
  kfintech: {
    adapter: kfintechAdapter,
    personDoes: 'type the CAPTCHA, tap Login, tap OK on the notice that the OTP was sent, then type the OTP and tap Verify OTP',
    login: SHAPE_URLS.kfintech.login,
    finish: (host) => host.userNavigate(SHAPE_URLS.kfintech.dashboard),
    clicks: (answer) => {
      const u = SHAPE_URLS.kfintech;
      return {
        [u.login]: { [KFINTECH_SEL.loginSubmit]: answer === 'accepts' ? { goto: u.otp } : answer === 'refuses' ? { morph: 'kfin:login-refused' } : { goto: u.unknown } },
        // The OTP page opens with KFintech's notice that the OTP was sent: the app taps its OK only.
        [u.otp]: { [KFINTECH_SEL.alertOk]: { morph: 'kfin:otp' }, [KFINTECH_SEL.otpVerify]: { goto: u.dashboard } },
        [u.dashboard]: { [KFINTECH_SEL.profileButton]: { morph: 'kfin:menu' }, [KFINTECH_SEL.logout]: { goto: u.loggedOut } },
      };
    },
    answers: ['accepts', 'refuses', 'unknown'],
    fields: [KFINTECH_SEL.username, KFINTECH_SEL.password, KFINTECH_SEL.captchaInput, KFINTECH_SEL.otpInput],
  },
  zerodha: {
    adapter: zerodhaAdapter,
    personDoes: 'tap Login, type the app code, then close the Disclosures notice',
    login: SHAPE_URLS.zerodha.login,
    finish: (host) => {
      host.userNavigate(SHAPE_URLS.zerodha.dashboard);
      setTimeout(() => host.userClick(DISCLOSURE_OK), 1500);
    },
    clicks: () => {
      const u = SHAPE_URLS.zerodha;
      return {
        [u.login]: { [ZERODHA_SEL.loginSubmit]: { morph: 'kite:twofa' }, [ZERODHA_SEL.twofaSubmit]: { goto: u.dashboard } },
        [u.dashboard]: {
          [ZERODHA_SEL.menuButton]: { morph: 'kite:dashboard-menu' },
          [ZERODHA_SEL.menuHoldings]: { goto: u.equity },
          [DISCLOSURE_OK]: { morph: 'kite:dashboard' },
          [ZERODHA_SEL.menuLogout]: { goto: u.loggedOut },
        },
        [u.equity]: { [ZERODHA_SEL.allTab]: { goto: u.all }, [ZERODHA_SEL.menuButton]: { morph: 'kite:all-menu' }, [ZERODHA_SEL.menuLogout]: { goto: u.loggedOut } },
        [u.all]: { [ZERODHA_SEL.menuButton]: { morph: 'kite:all-menu' }, [ZERODHA_SEL.menuLogout]: { goto: u.loggedOut } },
      };
    },
    answers: ['accepts'],
    fields: [ZERODHA_SEL.username, ZERODHA_SEL.password, ZERODHA_SEL.twofaInput],
    // Kite's notice after login: the app never taps "I understand".
    steps: [{ url: SHAPE_URLS.zerodha.dashboard, label: 'Close the Disclosures notice (as you)', act: (host) => host.userClick(DISCLOSURE_OK) }],
  },
  tata_aia: {
    adapter: tataAiaAdapter,
    personDoes: 'tap Login With OTP, then type the OTP in its six boxes',
    login: SHAPE_URLS.tata_aia.login,
    finish: (host) => host.userNavigate(SHAPE_URLS.tata_aia.dashboard),
    clicks: (answer) => ({
      [SHAPE_URLS.tata_aia.login]: {
        [TATA_AIA_SEL.loginSubmit]: answer === 'accepts' ? { morph: 'tata:otp' } : answer === 'refuses' ? { morph: 'tata:refused' } : { goto: SHAPE_URLS.tata_aia.loggedOut },
        [TATA_AIA_SEL.otpVerify]: { goto: SHAPE_URLS.tata_aia.dashboard },
      },
      [SHAPE_URLS.tata_aia.dashboard]: {
        [TATA_AIA_SEL.menu]: { morph: 'tata:menu' },
        [TATA_AIA_SEL.logout]: { morph: 'tata:logout' },
        [TATA_AIA_SEL.logoutYes]: { goto: SHAPE_URLS.tata_aia.loggedOut },
      },
    }),
    // Verify OTP is enabled once all six boxes hold a digit.
    fills: { [SHAPE_URLS.tata_aia.login]: { [TATA_BOX(5)]: { morph: 'tata:otp-ready' } } },
    answers: ['accepts', 'refuses'],
    fields: [TATA_AIA_SEL.username, TATA_AIA_SEL.dateOfBirth, ...BOXES(TATA_BOX)],
    variants: (p) => ({ 'tata:otp-ready': variant(p['tata:otp'], (h) => h.replace(' disabled=""', '')) }),
  },
  groww: {
    adapter: growwAdapter,
    personDoes: 'tap Log in, Use other email ID, NEXT and SUBMIT, type the OTP on the keypad, then tap the done key after the PIN',
    login: SHAPE_URLS.groww.login,
    finish: (host) => host.userNavigate(SHAPE_URLS.groww.explore),
    clicks: () => {
      const u = SHAPE_URLS.groww;
      return {
        [u.landing]: { [GROWW_SEL.landingLogin]: { goto: u.login } },
        [u.login]: {
          [GROWW_SEL.otherEmail]: { morph: 'groww:email' },
          // NEXT, then SUBMIT: one button class, told apart by the field the step holds.
          [GROWW_SEL.loginButton]: { decide: (f) => (f.has(GROWW_SEL.password) ? { goto: u.otp } : f.has(GROWW_SEL.email) ? { morph: 'groww:password' } : null) },
        },
        [u.otp]: { [KEY_DONE(GROWW_SEL.otp)]: { goto: u.pin } },
        [u.pin]: { [KEY_DONE(GROWW_SEL.pin)]: { goto: u.explore } },
        [u.explore]: { [GROWW_SEL.dashboardTab]: { goto: u.stocks }, [GROWW_SEL.barFunds]: { goto: u.funds } },
        [u.stocks]: { [GROWW_SEL.stockSwitch]: { morph: 'groww:stocks-current' }, [GROWW_SEL.barFunds]: { goto: u.funds } },
        [u.funds]: { [GROWW_SEL.fundSwitch]: { morph: 'groww:funds-current' }, [GROWW_SEL.barStocks]: { goto: u.stocks } },
      };
    },
    answers: ['accepts'],
    fields: [GROWW_SEL.email, GROWW_SEL.password],
  },
  icici: {
    adapter: iciciAdapter,
    personDoes: 'tap Login, solve the picture puzzle if one shows, and type any OTP',
    login: SHAPE_URLS.icici.login,
    finish: (host) => host.userNavigate(SHAPE_URLS.icici.overview),
    redirects: { [SHAPE_URLS.icici.start]: SHAPE_URLS.icici.login },
    clicks: (answer) => {
      const u = SHAPE_URLS.icici;
      return {
        // ICICI checks the login for a few seconds, then shows the overview (seen 2026-12-27). Or its
        // reCAPTCHA draws the picture puzzle, or the stand-in shows a page the reader does not know.
        [u.login]: {
          [ICICI_SEL.loginSubmit]:
            answer === 'puzzle' ? { morph: 'icici:puzzle' } : answer === 'unknown' ? { goto: u.unknown, afterMs: 2500 } : answer === 'refuses' ? { morph: 'icici:login-again' } : { goto: u.overview, afterMs: 3000 },
        },
        [u.overview]: { [ICICI_SEL.eye]: { goto: u.shown } },
        [u.shown]: { [ICICI_SEL.menu]: { goto: u.menu } },
        [u.menu]: { [ICICI_SEL.menuDeposits]: { goto: u.menuDeposits }, [ICICI_SEL.menuLogout]: { goto: u.feedback } },
        [u.menuDeposits]: { [ICICI_SEL.menuFixedDeposits]: { goto: u.deposits } },
        [u.deposits]: { [ICICI_SEL.menu]: { goto: u.depositsMenu } },
        [u.depositsMenu]: { [ICICI_SEL.menuLogout]: { goto: u.feedback } },
        [u.feedback]: { [ICICI_SEL.feedbackSkip]: { goto: u.loggedOut } },
      };
    },
    answers: ['accepts', 'puzzle', 'refuses', 'unknown'],
    fields: [ICICI_SEL.username, ICICI_SEL.password],
    // The picture puzzle is the person's: solved, ICICI finishes the login by itself.
    steps: [
      {
        url: SHAPE_URLS.icici.login,
        content: 'icici:puzzle',
        label: 'Solve the puzzle (as you)',
        act: (host) => {
          host.pageMorph('icici:busy-after-puzzle');
          host.pageNavigates(SHAPE_URLS.icici.overview, 2500);
        },
      },
    ],
  },
};

/** Made up. Never a real login. */
const MADE_UP = {
  passphrase: 'made up preview passphrase 41',
  signIn: 'preview-pass',
  username: 'MADE-UP-USER-0000',
  password: 'MADE-UP-PASS-0000',
  login_password: 'MADE-UP-LOGIN-0000',
  date_of_birth: '01/01/2000',
};

const PageCtx = createContext<{ host: FakeHost | null; pages: Record<string, FakePage>; shape: Shape | null; mode: LoginMode }>({ host: null, pages: {}, shape: null, mode: 'autofill' });

// With the frame's sandbox (no allow-scripts), nothing in the stand-in loads: no script, image,
// frame, font or request reaches any site.
const FRAME_STYLE = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
body{font:14px/1.5 Arial,Helvetica,sans-serif;margin:0;padding:16px;background:#fff;color:#1f2937}
input{padding:6px;border:1px solid #9ca3af;border-radius:4px}
input[data-filled]{border:2px solid #15803d;background:#f0fdf4}
button,input[type=submit]{padding:6px 14px;background:#1e3a5f;color:#fff;border:0;border-radius:4px}
img{max-width:120px}
iframe{display:block;width:100%;max-width:360px;height:240px;border:3px dashed #b45309;background:#fffbeb}
</style>`;

/** The login modes by the names Settings shows (accounts.loginMode.*). */
const MODE_NAME: Record<LoginMode, string> = { user_types: rt('accounts.loginMode.user_types'), autofill: rt('accounts.loginMode.autofill'), auto: rt('accounts.loginMode.auto') };

/** The page's HTML with each field the app filled marked as filled, showing dots, never its value. */

function marked(html: string, filled: string[]): string {
  if (filled.length === 0) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const sel of filled) {
    const el = doc.querySelector(sel);
    if (el) {
      el.setAttribute('data-filled', '');
      el.setAttribute('value', '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022');
    }
  }
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}

/** The stand-in provider page in a sandboxed frame (no scripts: never add allow-scripts). */
function StandInPage({ origin }: BankPageProps) {
  const { host, pages, shape, mode } = useContext(PageCtx);
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 300);
    return () => clearInterval(id);
  }, []);
  const url = host?.currentUrl ?? '';
  const filled = (shape?.fields ?? []).filter((sel) => (host?.fieldValue(sel) ?? '').length > 0);
  // The page as the host shows it now: its URL's page, or the page it changed to in place.
  const key = host?.contentKey ?? url;
  // No frame of a fixture loads anything (the puzzle's Google frame among them): its src is dropped.
  const html = marked(
    (pages[key]?.html ?? '<p>Loading...</p>')
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/\shref=/gi, ' data-href=')
      .replace(/(<iframe\b[^>]*?)\ssrc=/gi, '$1 data-src='),
    filled,
  );
  // Filling: the person's part shows only once the app has filled what it saved (the app taps nothing).
  const saved = shape ? shape.fields.filter((sel) => !!pages[key] && new DOMParser().parseFromString(pages[key].html, 'text/html').querySelector(sel)) : [];
  const canFinish = !!shape && mode !== 'auto' && url === shape.login && saved.length > 0 && saved.every((sel) => filled.includes(sel));
  // Fully automatic: a step that stays the person's (a notice to answer) shows on its page.
  const step = mode === 'auto' ? shape?.steps?.find((x) => x.url === url && (!x.content || x.content === host?.contentKey)) : undefined;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b bg-muted px-2 py-1">
        <span className="truncate font-mono text-xs text-muted-foreground">{origin ?? url.replace(/^(https:\/\/[^/]+).*/, '$1')} (made-up page)</span>
        {canFinish ? (
          <Button size="sm" variant="outline" onClick={() => host && shape?.finish(host)}>
            Finish on the page (as you)
          </Button>
        ) : null}
        {step ? (
          <Button size="sm" variant="outline" onClick={() => host && step.act(host)}>
            {step.label}
          </Button>
        ) : null}
      </div>
      <iframe title="Stand-in provider page (made-up fixture)" sandbox="allow-same-origin" srcDoc={FRAME_STYLE + html} className="w-full flex-1 bg-white" style={{ pointerEvents: 'none' }} />
    </div>
  );
}

function withAppPolicies(store: MemoryRefreshStore, db: Db): MemoryRefreshStore {
  const policies = appPolicyStore(db);
  store.getLoginPolicy = (id) => policies.getLoginPolicy(id);
  store.setLoginPolicy = (p) => policies.setLoginPolicy(p);
  return store;
}

export function RefreshLoginModes({ pages }: { pages: Record<ShapeId, Record<string, FakePage>> }) {
  if (BACKEND_KIND !== 'preview') {
    return (
      <main className="mx-auto max-w-xl p-8">
        <p role="alert">Start the app with npm run dev:preview to use this page. It runs only against made-up families.</p>
      </main>
    );
  }
  return <Picker pages={pages} />;
}

/** One row of pressed-state buttons: a choice of the dev page, not of the app. */
function Choice<T extends string>({ label, options, value, onChange, name }: { label: string; options: readonly T[]; value: T; onChange: (v: T) => void; name: (v: T) => string }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
      <span className="text-xs text-muted-foreground">{label}:</span>
      {options.map((o) => (
        <Button key={o} size="sm" variant={o === value ? 'default' : 'outline'} aria-pressed={o === value} onClick={() => onChange(o)}>
          {name(o)}
        </Button>
      ))}
    </div>
  );
}

const ANSWER_NAME: Record<SiteAnswer, string> = { accepts: 'Accepts the login', refuses: 'Refuses the login', unknown: 'Shows a page the app does not know', puzzle: 'Shows a picture puzzle' };

/** The provider, login mode and site answer to try. Changing any remounts the run, from the login page. */
function Picker({ pages }: { pages: Record<ShapeId, Record<string, FakePage>> }) {
  const [shapeId, setShapeId] = useState<ShapeId>('zerodha');
  const entry = providerById(shapeId) as ProviderEntry;
  const modes: LoginMode[] = offeredLoginModes(entry).filter((m) => m !== 'user_types');
  const [picked, setMode] = useState<LoginMode>('auto');
  const mode = modes.includes(picked) ? picked : defaultLoginMode(entry);
  const [answer, setAnswer] = useState<SiteAnswer>('accepts');
  const shape = SHAPES[shapeId];
  const siteAnswer = shape.answers.includes(answer) ? answer : 'accepts';
  return (
    <>
      <div className="space-y-2 px-6 pt-6">
        <Choice label="Provider" options={Object.keys(SHAPES) as ShapeId[]} value={shapeId} onChange={setShapeId} name={(id) => (providerById(id) as ProviderEntry).displayName} />
        <Choice label="Login mode" options={modes} value={mode} onChange={setMode} name={(m) => MODE_NAME[m]} />
        {mode === 'auto' && shape.answers.length > 1 ? <Choice label="Site answer" options={shape.answers} value={siteAnswer} onChange={setAnswer} name={(a) => ANSWER_NAME[a]} /> : null}
      </div>
      <PreviewOnly key={`${shapeId}-${mode}-${siteAnswer}`} shapeId={shapeId} pages={pages[shapeId]} mode={mode} answer={siteAnswer} />
    </>
  );
}

function PreviewOnly({ shapeId, pages, mode, answer }: { shapeId: ShapeId; pages: Record<string, FakePage>; mode: LoginMode; answer: SiteAnswer }) {
  const { db } = useSession();
  const [user, setUser] = useState<{ id: string; email: string | null } | null | undefined>(undefined);
  useEffect(() => {
    if (db) void currentUser(db).then(setUser);
  }, [db]);
  if (!db || user === undefined) return <p className="p-6 text-sm">Loading...</p>;
  if (!user) return <p className="p-6 text-sm">Sign in to the dev preview first (/dev/preview).</p>;
  const email = user.email;
  return (
    <VaultProvider db={db} userId={user.id} verifyPassword={async (pw) => (email ? verifyAccountPassword(email, pw) : false)}>
      <WithVault db={db} user={user} shapeId={shapeId} pages={pages} mode={mode} answer={answer} />
    </VaultProvider>
  );
}

function WithVault({ db, user, shapeId, pages: base, mode, answer }: { db: Db; user: { id: string }; shapeId: ShapeId; pages: Record<string, FakePage>; mode: LoginMode; answer: SiteAnswer }) {
  const vault = useVaultOptional();
  const gate = useVaultUnlockGate(vault);
  const shape = SHAPES[shapeId];
  const pages = useMemo(() => ({ ...base, ...(shape.variants?.(base) ?? {}) }), [base, shape]);
  const entry = providerById(shapeId) as ProviderEntry;
  const [host, setHost] = useState<FakeHost | null>(null);
  const [open, setOpen] = useState(false);
  const deps = useMemo<RefreshDeps>(() => {
    const platform: RefreshPlatform = {
      device: 'Dev preview (stand-in provider page)',
      adapters: [shape.adapter],
      createHost: (secrets) => {
        // The run's own resolver: the app's vault, decrypting each saved field at the fill.
        const h = new FakeHost({ pages, clicks: shape.clicks(answer), fills: shape.fills, redirects: shape.redirects ?? {}, secrets, clock: systemClock });
        setHost(h);
        return h;
      },
      BankPage: StandInPage,
    };
    return {
      platform,
      store: withAppPolicies(new MemoryRefreshStore(), db),
      sink: new MemoryResultSink(),
      loadLogins: async (): Promise<LoginTarget[]> => {
        const own = await ownMemberId(db, user.id);
        const rows = await listRefreshLogins(db, user.id);
        // Only the newest login of this provider and mode, so a mode tried before does not run too.
        return rows
          .filter((l) => l.provider === shapeId && l.memberId === own && l.loginMode === mode)
          .slice(-1)
          .map((l) => ({ id: l.id, provider: l.provider, label: l.label, loginMode: l.loginMode, memberId: l.memberId }));
      },
      getUnlockedVault: vaultUnlocker(db, gate.unlock),
      clock: systemClock,
      engineOptions: { settleMs: 1500, betweenLoginsMs: 500 },
      refreshLogs: null,
    };
  }, [db, user, pages, gate.unlock, shape, shapeId, mode, answer]);
  /** Stands in for the person's own typing in the vault setup and in Settings' encrypt-then-save of one login. */
  const seed = async () => {
    if (!vault) return;
    if (vault.status === 'absent') await vault.setup(MADE_UP.passphrase, MADE_UP.passphrase, MADE_UP.signIn, false);
    if (vault.status === 'locked') await vault.unlock(MADE_UP.passphrase, false);
    const opened = vault.getVault();
    const member = await ownMemberId(db, user.id);
    if (!opened || !member) return;
    const id = crypto.randomUUID();
    const secrets = [];
    for (const f of entry.secretFields) secrets.push(toSecretRow(id, f.field, await opened.encryptField(id, f.field, MADE_UP[f.field])));
    // The mode picked above, as Settings saves it for a login.
    await createProviderLogin(db, { id, memberId: member, provider: shapeId, label: `${entry.displayName} (made up)`, loginMode: mode, secrets });
    vault.lock();
  };
  return (
    <>
      <div className="flex flex-wrap gap-2 px-6 pt-4">
        <Button variant="outline" size="sm" onClick={() => void seed()}>
          Dev only: seed a made-up {entry.displayName} login
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setTimeout(() => void vault?.unlock(MADE_UP.passphrase, false).catch(() => undefined), 8000);
            setOpen(true);
          }}
          disabled={vault?.status !== 'locked'}
        >
          Dev only: Refresh, and unlock 8 s later
        </Button>
        <span className="self-center text-xs text-muted-foreground">Vault: {vault?.status ?? 'none'}</span>
      </div>
      <Inner deps={deps} host={host} pages={pages} shape={shape} entry={entry} mode={mode} open={open} setOpen={setOpen} gate={gate.dialog} />
    </>
  );
}

function Inner({ deps, host, pages, shape, entry, mode, open, setOpen, gate }: { deps: RefreshDeps; host: FakeHost | null; pages: Record<string, FakePage>; shape: Shape; entry: ProviderEntry; mode: LoginMode; open: boolean; setOpen: (o: boolean) => void; gate: React.ReactNode }) {
  const controller = useRefreshController(deps);
  useReportRefreshBusy(controller.state.phase === 'running');
  const saved = entry.secretFields.map((f) => rt(f.label)).join(', ');
  return (
    <PageCtx.Provider value={{ host, pages, shape, mode }}>
      <main className="space-y-4 p-6">
        <h1 className="text-xl font-semibold">
          {MODE_NAME[mode]}: {entry.displayName} (dev preview)
        </h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          Offered: {offeredLoginModes(entry).map((m) => MODE_NAME[m]).join(', ')}. Saved in the vault: {saved}.{' '}
          {mode === 'auto'
            ? 'The app types every saved field and taps each sign-in button. It asks each CAPTCHA and OTP in the Refresh window. You type it there and tap Submit. A picture puzzle (ICICI) is solved on the page.'
            : `The app fills the saved fields on the page and taps nothing. Then, on the page, you ${shape.personDoes}.`}{' '}
          The page is a made-up stand-in.
        </p>
        <Button onClick={() => setOpen(true)}>Refresh</Button>
      </main>
      <RefreshDialog open={open} onOpenChange={setOpen} controller={controller} platform={deps.platform} clock={deps.clock} onAddByHand={() => setOpen(false)} />
      {gate}
    </PageCtx.Provider>
  );
}

'use client';

/**
 * Dev preview only (imported by page.dev.tsx, which `next build` never sees). Refresh over the dev
 * preview's fake Supabase, as AppRefresh wires it in the Android app, for one provider whose login
 * the app hands over after the fill: the login, its saved mode, the vault, its unlock prompt and the
 * resolver that decrypts each saved field are the app's own, and so is the provider's adapter. The
 * provider page is the engine's fake host over that provider's hand-written fixtures. Every value
 * is made up. "Finish on the page (as you)" stands in for what the person does there: the CAPTCHA,
 * the OTP, the date of birth and the site's own Login, none of which the app types or taps.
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
import { zerodhaAdapter, ZERODHA_SEL } from '@/lib/refresh/adapters/zerodha';
import { FakeHost, type FakePage, type Transition } from '@/lib/refresh/testing/fake-host';
import type { BankPageProps, RefreshDeps, RefreshPlatform } from '@/lib/refresh-ui/deps';
import { vaultUnlocker } from '@/lib/refresh-ui/vault-resolver';
import { defaultLoginMode, offeredLoginModes, providerById, type LoginMode, type ProviderEntry } from '@/lib/providers/registry';
import { rt } from '@/lib/refresh-ui/i18n';
import { appPolicyStore } from '@/lib/refresh-ui/app-policy-store';
import { SHAPE_URLS, type ShapeId } from './urls';

interface Shape {
  adapter: ProviderAdapter;
  /** What the person does on the page, in words (no values). */
  personDoes: string;
  /** The login page's URL: "Finish on the page" shows only there. */
  login: string;
  /** What the person's own steps on the page end in (the fake host's userNavigate and userClick). */
  finish: (host: FakeHost) => void;
  clicks: Record<string, Record<string, Transition>>;
  /** The selectors the app may fill, to mark them filled in the frame. */
  fields: string[];
}

const DISCLOSURE_OK = 'dialog.risk-disclosure-modal-modal button.button-blue';

const SHAPES: Record<ShapeId, Shape> = {
  epfo: {
    adapter: epfoAdapter,
    personDoes: 'type the CAPTCHA, tap Sign In, then type the OTP in its six boxes',
    login: SHAPE_URLS.epfo.login,
    finish: (host) => host.userNavigate(SHAPE_URLS.epfo.home),
    clicks: { [SHAPE_URLS.epfo.home]: { [EPFO_SEL.logout]: { goto: SHAPE_URLS.epfo.loggedOut } } },
    fields: [EPFO_SEL.username, EPFO_SEL.password],
  },
  zerodha: {
    adapter: zerodhaAdapter,
    personDoes: 'tap Login, type the app code, then close the Disclosures notice',
    login: SHAPE_URLS.zerodha.login,
    finish: (host) => {
      host.userNavigate(SHAPE_URLS.zerodha.dashboard);
      setTimeout(() => host.userClick(DISCLOSURE_OK), 1500);
    },
    clicks: (() => {
      const u = SHAPE_URLS.zerodha;
      return {
        [u.dashboard]: {
          [ZERODHA_SEL.menuButton]: { morph: 'kite:dashboard-menu' },
          [ZERODHA_SEL.menuHoldings]: { goto: u.equity },
          [DISCLOSURE_OK]: { morph: 'kite:dashboard' },
          [ZERODHA_SEL.menuLogout]: { goto: u.loggedOut },
        },
        [u.equity]: { [ZERODHA_SEL.allTab]: { goto: u.all }, [ZERODHA_SEL.menuButton]: { morph: 'kite:all-menu' }, [ZERODHA_SEL.menuLogout]: { goto: u.loggedOut } },
        [u.all]: { [ZERODHA_SEL.menuButton]: { morph: 'kite:all-menu' }, [ZERODHA_SEL.menuLogout]: { goto: u.loggedOut } },
      };
    })(),
    fields: [ZERODHA_SEL.username, ZERODHA_SEL.password],
  },
};

/** Made up. Never a real login. */
const MADE_UP = { passphrase: 'made up preview passphrase 41', signIn: 'preview-pass', username: 'MADE-UP-USER-0000', password: 'MADE-UP-PASS-0000' };

const PageCtx = createContext<{ host: FakeHost | null; pages: Record<string, FakePage>; shape: Shape | null }>({ host: null, pages: {}, shape: null });

const FRAME_STYLE = `<style>
body{font:14px/1.5 Arial,Helvetica,sans-serif;margin:0;padding:16px;background:#fff;color:#1f2937}
input{padding:6px;border:1px solid #9ca3af;border-radius:4px}
input[data-filled]{border:2px solid #15803d;background:#f0fdf4}
button,input[type=submit]{padding:6px 14px;background:#1e3a5f;color:#fff;border:0;border-radius:4px}
img{max-width:120px}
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
  const { host, pages, shape } = useContext(PageCtx);
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 300);
    return () => clearInterval(id);
  }, []);
  const url = host?.currentUrl ?? '';
  const filled = (shape?.fields ?? []).filter((sel) => (host?.fieldValue(sel) ?? '').length > 0);
  const html = marked((pages[url]?.html ?? '<p>Loading...</p>').replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/\shref=/gi, ' data-href='), filled);
  // The person's part shows only once the app has filled what it saved: the app taps nothing.
  const canFinish = !!shape && url === shape.login && filled.length === shape.fields.length;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b bg-muted px-2 py-1">
        <span className="truncate font-mono text-xs text-muted-foreground">{origin ?? url.replace(/^(https:\/\/[^/]+).*/, '$1')} (made-up page)</span>
        {canFinish ? (
          <Button size="sm" variant="outline" onClick={() => host && shape?.finish(host)}>
            Finish on the page (as you)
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

/** The provider to try. Changing it remounts the run, so each provider starts from its own login page. */
function Picker({ pages }: { pages: Record<ShapeId, Record<string, FakePage>> }) {
  const [shapeId, setShapeId] = useState<ShapeId>('zerodha');
  return (
    <>
      <div className="flex flex-wrap gap-2 px-6 pt-6" role="group" aria-label="Provider">
        {(Object.keys(SHAPES) as ShapeId[]).map((id) => (
          <Button key={id} size="sm" variant={id === shapeId ? 'default' : 'outline'} aria-pressed={id === shapeId} onClick={() => setShapeId(id)}>
            {(providerById(id) as ProviderEntry).displayName}
          </Button>
        ))}
      </div>
      <PreviewOnly key={shapeId} shapeId={shapeId} pages={pages[shapeId]} />
    </>
  );
}

function PreviewOnly({ shapeId, pages }: { shapeId: ShapeId; pages: Record<string, FakePage> }) {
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
      <WithVault db={db} user={user} shapeId={shapeId} pages={pages} />
    </VaultProvider>
  );
}

function WithVault({ db, user, shapeId, pages }: { db: Db; user: { id: string }; shapeId: ShapeId; pages: Record<string, FakePage> }) {
  const vault = useVaultOptional();
  const gate = useVaultUnlockGate(vault);
  const shape = SHAPES[shapeId];
  const entry = providerById(shapeId) as ProviderEntry;
  const [host, setHost] = useState<FakeHost | null>(null);
  const [open, setOpen] = useState(false);
  const deps = useMemo<RefreshDeps>(() => {
    const platform: RefreshPlatform = {
      device: 'Dev preview (stand-in provider page)',
      adapters: [shape.adapter],
      createHost: (secrets) => {
        // The run's own resolver: the app's vault, decrypting each saved field at the fill.
        const h = new FakeHost({ pages, clicks: shape.clicks, redirects: {}, secrets, clock: systemClock });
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
        return rows
          .filter((l) => l.provider === shapeId && l.memberId === own)
          .map((l) => ({ id: l.id, provider: l.provider, label: l.label, loginMode: l.loginMode, memberId: l.memberId }));
      },
      getUnlockedVault: vaultUnlocker(db, gate.unlock),
      clock: systemClock,
      engineOptions: { settleMs: 1500, betweenLoginsMs: 500 },
      refreshLogs: null,
    };
  }, [db, user, pages, gate.unlock, shape, shapeId]);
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
    // The mode Settings gives a new login of this provider.
    await createProviderLogin(db, { id, memberId: member, provider: shapeId, label: `${entry.displayName} (made up)`, loginMode: defaultLoginMode(entry), secrets });
    vault.lock();
  };
  return (
    <>
      <div className="flex flex-wrap gap-2 px-6 pt-4">
        <Button variant="outline" size="sm" onClick={() => void seed()}>
          Dev only: set up a made-up vault and {entry.displayName} login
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
          Dev only: Refresh, and unlock with the made-up passphrase 8 s later
        </Button>
        <span className="self-center text-xs text-muted-foreground">Vault: {vault?.status ?? 'none'}</span>
      </div>
      <Inner deps={deps} host={host} pages={pages} shape={shape} entry={entry} open={open} setOpen={setOpen} gate={gate.dialog} />
    </>
  );
}

function Inner({ deps, host, pages, shape, entry, open, setOpen, gate }: { deps: RefreshDeps; host: FakeHost | null; pages: Record<string, FakePage>; shape: Shape; entry: ProviderEntry; open: boolean; setOpen: (o: boolean) => void; gate: React.ReactNode }) {
  const controller = useRefreshController(deps);
  useReportRefreshBusy(controller.state.phase === 'running');
  return (
    <PageCtx.Provider value={{ host, pages, shape }}>
      <main className="space-y-4 p-6">
        <h1 className="text-xl font-semibold">Fill my login, I tap Login: {entry.displayName} (dev preview)</h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          Offered: {offeredLoginModes(entry).map((m) => MODE_NAME[m]).join(', ')}. The app fills the saved {entry.secretFields.map((f) => f.field).join(' and ')} on the page and taps nothing. Then, on the page, you {shape.personDoes}. The page is a made-up stand-in.
        </p>
        <Button onClick={() => setOpen(true)}>Refresh</Button>
      </main>
      <RefreshDialog open={open} onOpenChange={setOpen} controller={controller} platform={deps.platform} clock={deps.clock} onAddByHand={() => setOpen(false)} />
      {gate}
    </PageCtx.Provider>
  );
}

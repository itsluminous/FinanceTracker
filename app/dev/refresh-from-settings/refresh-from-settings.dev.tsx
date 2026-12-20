'use client';

/**
 * Dev preview only (imported by page.dev.tsx, which `next build` never sees). Refresh over the
 * dev preview's fake Supabase, as AppRefresh wires it in the Android app, except for the bank:
 * the logins, their saved mode, the vault, its unlock prompt and the resolver that decrypts each
 * saved field are the app's own; the bank page is the engine's fake host over the SYNTHETIC
 * example-bank pages, standing in for HDFC. Every value is made up.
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
import { exampleAdapter } from '@/lib/refresh/adapters/example';
import type { FakeHost, FakePage } from '@/lib/refresh/testing/fake-host';
import type { BankPageProps, RefreshDeps, RefreshPlatform } from '@/lib/refresh-ui/deps';
import { vaultUnlocker } from '@/lib/refresh-ui/vault-resolver';
import { defaultLoginMode, providerById } from '@/lib/providers/registry';
import { appPolicyStore } from '@/lib/refresh-ui/app-policy-store';
import { previewHost } from '../refresh-preview/scenes';

/** Made up. The stand-in bank page accepts exactly these (the engine's SENTINEL test values). */
const MADE_UP = { passphrase: 'made up preview passphrase 41', signIn: 'preview-pass', username: 'SENTINEL-USER-7f3a', password: 'SENTINEL-PASS-9c1e' };

/** The example bank's pages and rules under HDFC's provider id: the stand-in bank page. */
const STAND_IN: ProviderAdapter = { ...exampleAdapter, provider: 'hdfc', displayName: 'HDFC Bank (stand-in page)' };

const PageCtx = createContext<{ host: FakeHost | null; pages: Record<string, FakePage> }>({ host: null, pages: {} });

const FRAME_STYLE = `<style>
body{font:14px/1.5 Arial,Helvetica,sans-serif;margin:0;padding:16px;background:#fff;color:#1f2937}
nav{display:flex;gap:12px;padding:8px 12px;margin:-16px -16px 16px;background:#1e3a5f}
nav a{color:#fff;text-decoration:none}
h1,h2{font-size:18px;margin:0 0 12px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #d1d5db;padding:6px 8px;text-align:left}
input{display:block;margin:4px 0 10px;padding:6px;border:1px solid #9ca3af;border-radius:4px;width:220px}
input[data-filled]{border:2px solid #15803d;background:#f0fdf4}
button{padding:6px 14px;background:#1e3a5f;color:#fff;border:0;border-radius:4px}
</style>`;

/**
 * The stand-in bank page in a sandboxed frame (no scripts: never add allow-scripts). A field the
 * app filled shows as filled, with dots, never its value. "Tap Login" stands in for the person's
 * own tap on the bank's Login button, which is theirs in "Fill my login, I tap Login".
 */
function StandInBankPage({ origin }: BankPageProps) {
  const { host, pages } = useContext(PageCtx);
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 300);
    return () => clearInterval(id);
  }, []);
  const url = host?.currentUrl ?? '';
  let html = (pages[url]?.html ?? '<p>Loading...</p>').replace(/\shref=/gi, ' data-href=');
  const filled = (sel: string) => (host?.fieldValue(sel) ?? '').length > 0;
  for (const [sel, id] of [['#user', 'user'], ['#pass', 'pass']] as const) {
    if (filled(sel)) html = html.replace(new RegExp(`<input id="${id}"`), `<input id="${id}" data-filled value="&#8226;&#8226;&#8226;&#8226;&#8226;&#8226;&#8226;&#8226;"`);
  }
  const onLogin = /\/login(\?|$)/.test(url);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b bg-muted px-2 py-1">
        <span className="truncate font-mono text-xs text-muted-foreground">{origin ?? url.replace(/^(https:\/\/[^/]+).*/, '$1')} (made-up page)</span>
        {onLogin ? (
          <Button size="sm" variant="outline" onClick={() => host?.userClick('#login-btn')} disabled={!filled('#user') || !filled('#pass')}>
            Tap Login (as you)
          </Button>
        ) : null}
      </div>
      <iframe title="Stand-in bank page (made-up fixture)" sandbox="allow-same-origin" srcDoc={FRAME_STYLE + html} className="w-full flex-1 bg-white" style={{ pointerEvents: 'none' }} />
    </div>
  );
}

/** Runs and steps in memory, the caps from the app's policy store (the fake's provider_logins rows). */
function withAppPolicies(store: MemoryRefreshStore, db: Db): MemoryRefreshStore {
  const policies = appPolicyStore(db);
  store.getLoginPolicy = (id) => policies.getLoginPolicy(id);
  store.setLoginPolicy = (p) => policies.setLoginPolicy(p);
  return store;
}

/**
 * Dev routes are public pages, so the app's own providers give them no user and no vault. This
 * reads the dev preview's signed-in user and mounts the app's VaultProvider for them, as
 * SecureProviders does on every other page.
 */
export function RefreshFromSettings({ pages }: { pages: Record<string, FakePage> }) {
  // Under plain npm run dev the session is the real Supabase project: this page lists and
  // decrypts made-up logins only, so it refuses to run there.
  if (BACKEND_KIND !== 'preview') {
    return (
      <main className="mx-auto max-w-xl p-8">
        <p role="alert">Start the app with npm run dev:preview to use this page. It runs only against made-up families.</p>
      </main>
    );
  }
  return <PreviewOnly pages={pages} />;
}

function PreviewOnly({ pages }: { pages: Record<string, FakePage> }) {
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
      <WithVault db={db} user={user} pages={pages} />
    </VaultProvider>
  );
}

function WithVault({ db, user, pages }: { db: Db; user: { id: string }; pages: Record<string, FakePage> }) {
  const vault = useVaultOptional();
  const gate = useVaultUnlockGate(vault);
  const [host, setHost] = useState<FakeHost | null>(null);
  const [open, setOpen] = useState(false);
  const deps = useMemo<RefreshDeps>(() => {
    const platform: RefreshPlatform = {
      device: 'Dev preview (stand-in bank page)',
      adapters: [STAND_IN],
      createHost: (secrets) => {
        // The run's own resolver: the app's vault, decrypting the saved field at the fill.
        const h = previewHost(systemClock, pages, [], { captcha: false, otp: false }, secrets);
        setHost(h);
        return h;
      },
      BankPage: StandInBankPage,
    };
    return {
      platform,
      // Runs and steps in memory; the caps from the fake's provider_logins rows, as Settings reads them,
      // so a login paused in Settings is paused here too and a cap set here shows there.
      store: withAppPolicies(new MemoryRefreshStore(), db),
      sink: new MemoryResultSink(),
      loadLogins: async (): Promise<LoginTarget[]> => {
        const own = await ownMemberId(db, user.id);
        const rows = await listRefreshLogins(db, user.id);
        return rows
          .filter((l) => l.provider === 'hdfc' && l.memberId === own)
          .map((l) => ({ id: l.id, provider: l.provider, label: l.label, loginMode: l.loginMode, memberId: l.memberId }));
      },
      getUnlockedVault: vaultUnlocker(db, gate.unlock),
      clock: systemClock,
      engineOptions: { settleMs: 1500, betweenLoginsMs: 500 },
      refreshLogs: null,
    };
  }, [db, user, pages, gate.unlock]);
  /**
   * The agent's browser may not type into a password field, so these stand in for the person's
   * typing: the vault's own setup and unlock, and Settings' own encrypt-then-save of one login.
   */
  const seed = async () => {
    if (!vault) return;
    if (vault.status === 'absent') await vault.setup(MADE_UP.passphrase, MADE_UP.passphrase, MADE_UP.signIn, false);
    if (vault.status === 'locked') await vault.unlock(MADE_UP.passphrase, false);
    const open = vault.getVault();
    const member = await ownMemberId(db, user.id);
    if (!open || !member) return;
    const id = crypto.randomUUID();
    const secrets = [
      toSecretRow(id, 'username', await open.encryptField(id, 'username', MADE_UP.username)),
      toSecretRow(id, 'password', await open.encryptField(id, 'password', MADE_UP.password)),
    ];
    // The mode Settings gives a new HDFC login.
    await createProviderLogin(db, { id, memberId: member, provider: 'hdfc', label: 'Savings (made up)', loginMode: defaultLoginMode(providerById('hdfc')!), secrets });
    vault.lock();
  };
  return (
    <>
      <div className="flex flex-wrap gap-2 px-6 pt-6">
        <Button variant="outline" size="sm" onClick={() => void seed()}>
          Dev only: set up a made-up vault and HDFC login
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            // The unlock prompt is modal: a button beside it cannot be pressed, so the made-up
            // passphrase goes in on a timer, the way the prompt's own Unlock would put it in.
            setTimeout(() => void vault?.unlock(MADE_UP.passphrase, false).catch(() => undefined), 8000);
            setOpen(true);
          }}
          disabled={vault?.status !== 'locked'}
        >
          Dev only: Refresh, and unlock with the made-up passphrase 8 s later
        </Button>
        <span className="self-center text-xs text-muted-foreground">Vault: {vault?.status ?? 'none'}</span>
      </div>
      <Inner deps={deps} host={host} pages={pages} open={open} setOpen={setOpen} gate={gate.dialog} />
    </>
  );
}

function Inner({ deps, host, pages, open, setOpen, gate }: { deps: RefreshDeps; host: FakeHost | null; pages: Record<string, FakePage>; open: boolean; setOpen: (o: boolean) => void; gate: React.ReactNode }) {
  const controller = useRefreshController(deps);
  // As the app's own launcher does: a run in progress keeps the vault's idle lock waiting.
  useReportRefreshBusy(controller.state.phase === 'running');
  return (
    <PageCtx.Provider value={{ host, pages }}>
      <main className="space-y-4 p-6">
        <h1 className="text-xl font-semibold">Refresh from Settings (dev preview)</h1>
        <p className="max-w-prose text-sm text-muted-foreground">
          Refreshes the HDFC logins saved in Settings, Accounts of this preview, with their saved login mode and the vault. The bank page is a made-up stand-in.
        </p>
        <Button onClick={() => setOpen(true)}>Refresh balances</Button>
      </main>
      <RefreshDialog open={open} onOpenChange={setOpen} controller={controller} platform={deps.platform} clock={deps.clock} onAddByHand={() => setOpen(false)} />
      {gate}
    </PageCtx.Provider>
  );
}

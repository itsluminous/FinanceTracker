'use client';

/**
 * Dev preview of the refresh in every state, for screenshots. Reached only through page.dev.tsx,
 * which exists only under `next dev`. It drives the real engine over the fake host and an
 * in-memory store on a fake clock: nothing here talks to Supabase, a provider or the network.
 * Every value is made up. Ported from BankrollTracker's src/app/dev/refresh-preview.
 */
import { createContext, Suspense, useContext, useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTheme } from 'next-themes';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { MenuBody } from '@/components/header-menu';
import { RefreshDialog } from '@/components/refresh/refresh-dialog';
import { useVaultUnlockGate } from '@/components/refresh/vault-unlock-gate';
import { VaultProvider, useVault } from '@/components/vault/vault-provider';
import { useRefreshController, type RefreshController } from '@/hooks/use-refresh-controller';
import { insertVaultKey } from '@/lib/db/vault-keys';
import type { Db } from '@/lib/db/types';
import { FakeSupabase, memoryStorage } from '@/lib/dev-preview/fake-supabase';
import { previewSeed } from '@/lib/dev-preview/preview-data';
import { FakeClock, MemoryRefreshStore, MemoryResultSink, SecretUnavailableError, type SecretRef, type SecretResolver } from '@/lib/refresh';
import { exampleAdapter } from '@/lib/refresh/adapters/example';
import type { FakeHost, FakePage } from '@/lib/refresh/testing/fake-host';
import type { BankPageProps, RefreshDeps, RefreshPlatform, RunSecrets } from '@/lib/refresh-ui/deps';
import { vaultUnlocker } from '@/lib/refresh-ui/vault-resolver';
import { createVault, toVaultKeysRow } from '@/lib/vault';
import { SCENES, type Scene } from './scene-names';
import { PREVIEW_CODES, PREVIEW_CREDS, PREVIEW_LOCKING_BANK, PREVIEW_MAINTENANCE_BANK, previewHost, previewLogins, seedPartialRun, tick, type PreviewScenario } from './scenes';

interface PageView {
  host: FakeHost | null;
  pages: Record<string, FakePage>;
  version: number;
}
const PageCtx = createContext<PageView>({ host: null, pages: {}, version: 0 });

const FRAME_STYLE = `<style>
body{font:14px/1.5 Arial,Helvetica,sans-serif;margin:0;padding:16px;background:#fff;color:#1f2937}
nav{display:flex;gap:12px;padding:8px 12px;margin:-16px -16px 16px;background:#1e3a5f}
nav a{color:#fff;text-decoration:none}
h1,h2{font-size:18px;margin:0 0 12px}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #d1d5db;padding:6px 8px;text-align:left}
input{display:block;margin:4px 0 10px;padding:6px;border:1px solid #9ca3af;border-radius:4px;width:220px}
button{padding:6px 14px;background:#1e3a5f;color:#fff;border:0;border-radius:4px}
.modal,[role=dialog]{border:2px solid #b91c1c;padding:12px;margin-top:12px;background:#fef2f2}
</style>`;

/**
 * The fixture page the fake host shows, in a sandboxed frame: scripts, forms, popups and
 * navigation are all blocked, and links are inert. allow-same-origin is set only because an
 * opaque-origin frame painted blank in screenshots. Without allow-scripts the fixture HTML cannot
 * run code. Never add allow-scripts here: with allow-same-origin a frame that runs script can lift
 * its own sandbox.
 */
function PreviewProviderPage({ interactive, origin }: BankPageProps) {
  const { host, pages, version } = useContext(PageCtx);
  const url = host?.currentUrl ?? '';
  const html = (pages[url]?.html ?? '<p>Loading...</p>').replace(/\shref=/gi, ' data-href=');
  return (
    <div className="flex h-full flex-col" data-version={version}>
      <div className="truncate border-b bg-muted px-2 py-1 font-mono text-xs text-muted-foreground">{origin ?? url.replace(/^(https:\/\/[^/]+).*/, '$1')}</div>
      <iframe
        title="Provider page (made-up fixture)"
        sandbox="allow-same-origin"
        srcDoc={FRAME_STYLE + html}
        className="w-full flex-1 bg-white"
        style={{ pointerEvents: interactive ? 'auto' : 'none' }}
      />
    </div>
  );
}

const stubVault: RunSecrets = { isLocked: () => false, resolve: async (ref) => PREVIEW_CREDS[ref.field] };

const PREVIEW_USER = '00000000-0000-4000-8000-000000000001';
const PREVIEW_PASSPHRASE = 'preview vault passphrase seven';
const VAULT_SCENES: readonly Scene[] = ['unlock', 'unlocked-progress', 'vault-locked'];

interface PreviewVault {
  db: Db;
  vault: MutableRefObject<ReturnType<typeof useVault> | null>;
  getUnlockedVault: RefreshDeps['getUnlockedVault'];
  /** One shared unlock: StrictMode runs the drive effect twice, and a second unlock would lock the first. */
  unlocking?: Promise<unknown>;
}

/**
 * Vault scenes ask through the production unlocker and its real prompt. The preview logins are
 * not provider_logins rows, so the host fills the made-up values, but only while the run's vault
 * is unlocked, as the real resolver does.
 */
function lockAware(run: SecretResolver & { isLocked?: () => boolean }, lockBefore?: (ref: SecretRef) => void): SecretResolver {
  return {
    async resolve(ref) {
      lockBefore?.(ref);
      if (run.isLocked?.()) throw new SecretUnavailableError('vault_locked');
      return PREVIEW_CREDS[ref.field];
    },
  };
}

function makeDeps(scene: Scene, clock: FakeClock, store: MemoryRefreshStore, sink: MemoryResultSink, pages: Record<string, FakePage>, onHost: (h: FakeHost) => void, pv: PreviewVault | null): RefreshDeps {
  const locking = scene === 'blocked-offer' || scene === 'blocked-summary';
  const logins = previewLogins(locking, scene === 'maintenance');
  if (scene === 'login') logins[0] = { ...logins[0], loginMode: 'user_types' };
  const sc: PreviewScenario =
    scene === 'security'
      ? { captcha: false, otp: false, landing: '/app/welcome' }
      : ['timeout', 'progress', 'steps', 'login-locked', 'unlocked-progress', 'vault-locked', 'starting'].includes(scene)
        ? { captcha: false }
        : locking
          ? { wrongPasswordFor: ['login-pnb'] }
          : scene === 'maintenance'
            ? { maintenance: true }
            : scene === 'late-login'
              ? { captcha: false, otp: false, lateLogin: true }
              : {};
  const platform: RefreshPlatform = {
    device: 'Preview',
    adapters: [exampleAdapter, PREVIEW_LOCKING_BANK, PREVIEW_MAINTENANCE_BANK],
    createHost: (secrets) => {
      // vault-locked: the vault locks just as the second login is about to be filled, so the
      // screenshot shows that fill refused while the first login keeps reading.
      const lockBefore = scene === 'vault-locked' && pv ? (ref: SecretRef) => ref.loginId !== logins[0].id && pv.vault.current?.lock() : undefined;
      const h = previewHost(clock, pages, logins, sc, pv ? lockAware(secrets as RunSecrets, lockBefore) : undefined);
      if (scene === 'login-locked') {
        // A site slow to answer the Log in tap, so the locked moment holds for the screenshot.
        const click = h.click.bind(h);
        h.click = async (selector, guard, signal) => {
          if (selector === '#login-btn') await clock.sleep(600_000, signal);
          return click(selector, guard, signal);
        };
      }
      if (scene === 'progress' || scene === 'steps') {
        // The first accounts page reads slowly, so the frame holds on it for the screenshot.
        let held = false;
        const snapshot = h.snapshot.bind(h);
        h.snapshot = async (signal) => {
          if (!held && h.currentUrl.endsWith('/app/accounts')) {
            held = true;
            await clock.sleep(600_000, signal);
          }
          return snapshot(signal);
        };
      }
      onHost(h);
      return h;
    },
    BankPage: PreviewProviderPage,
  };
  return {
    platform: scene === 'web' ? null : platform,
    store,
    sink,
    loadLogins: async () => (scene === 'no-logins' ? [] : logins),
    getUnlockedVault: pv ? pv.getUnlockedVault : async () => stubVault,
    clock,
    refreshLogs: null,
  };
}

const viewOf = (c: RefreshController) => (c.state.phase === 'running' || c.state.phase === 'finished' ? c.state.view : null);

function setInput(id: string, value: string) {
  const input = document.getElementById(id) as HTMLInputElement | null;
  if (!input) return;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

class DriveStopped extends Error {}

/** Drives a scene to its frame: answers what the scene answers, and stops when it is reached. */
async function drive(scene: Scene, clock: FakeClock, ctl: () => RefreshController, rerender: () => void, pv: PreviewVault | null, alive: () => boolean) {
  const c = () => ctl();
  const until = async (done: () => boolean, onStep?: () => void) => {
    for (let i = 0; i < 20_000; i++) {
      // Strict Mode mounts the preview twice in dev. The first mount's driver stops here, or it
      // would keep moving the shared clock and answering prompts after the frame is reached.
      if (!alive()) throw new DriveStopped();
      // Check before answering too, so a prompt that is itself the frame (the second OTP try)
      // is not answered away.
      if (done()) return;
      onStep?.();
      rerender();
      // Let React commit the rerender, so a check that reads the DOM (the provider frame) sees
      // this step's page and not the last one.
      await new Promise((r) => setTimeout(r, 0));
      if (done()) return;
      if (!(await tick(clock))) await new Promise((r) => setTimeout(r, 20));
    }
  };
  const answer = (loginIds: string[], kinds: Array<'otp' | 'captcha'>, wrongFirst = false) => {
    let wrong = wrongFirst;
    return () => {
      const p = viewOf(c())?.prompt;
      if (p && p.inApp && loginIds.includes(p.loginId) && kinds.includes(p.kind as 'otp' | 'captcha')) {
        const code = p.kind === 'otp' ? (wrong ? '111111' : PREVIEW_CODES.otp) : PREVIEW_CODES.captcha;
        if (p.kind === 'otp') wrong = false;
        c().answer(p.stepId, code);
      }
    };
  };
  const wait = async (ms: number) => {
    const end = clock.now() + ms;
    await until(() => clock.now() >= end);
  };

  if (scene === 'vault-locked') {
    pv!.unlocking ??= pv!.vault.current!.unlock(PREVIEW_PASSPHRASE, true);
    await pv!.unlocking;
  }
  // The dialog loads the logins and the retry offer, then starts at once unless there is an offer.
  await until(() => c().state.phase !== 'loading' && c().state.phase !== 'idle');
  if (scene === 'offer' || scene === 'web' || scene === 'no-logins') return;
  if (scene === 'blocked-offer') {
    document.querySelector('[data-testid^="block-"]')?.scrollIntoView({ block: 'center' });
    return;
  }

  const rows = () => viewOf(c())?.rows ?? [];
  const promptShown = () => !!document.querySelector('[data-testid="refresh-vault-unlock"] input[type="password"]');
  switch (scene) {
    case 'starting':
      await until(() => !!viewOf(c()));
      return;
    case 'unlock':
      await until(promptShown);
      return;
    case 'unlocked-progress': {
      await until(promptShown);
      const field = document.querySelector('[data-testid="refresh-vault-unlock"] input[type="password"]') as HTMLInputElement | null;
      if (field) setInput(field.id, PREVIEW_PASSPHRASE);
      await new Promise((r) => setTimeout(r, 50));
      (document.querySelector('[data-testid="refresh-vault-unlock"] button[type="submit"]') as HTMLButtonElement | null)?.click();
      await until(() => rows()[0]?.steps.some((st) => st.kind === 'login' && st.status === 'done') === true, answer(['login-hdfc'], ['otp', 'captcha']));
      return;
    }
    case 'vault-locked':
      await until(() => !!document.querySelector('[data-testid="vault-locked-run"]') && rows()[1]?.failure === 'vault_locked', answer(['login-hdfc'], ['otp', 'captcha']));
      return;
    case 'progress':
    case 'steps':
      await until(() => document.querySelector('iframe')?.getAttribute('srcdoc')?.includes('accounts-table') === true, answer(['login-hdfc'], ['otp']));
      // Open the drawer only if it is shut: under Strict Mode the scene is driven twice, and a
      // second click would shut it again.
      if (scene === 'steps') (document.querySelector('[aria-controls="refresh-steps"][aria-expanded="false"]') as HTMLButtonElement | null)?.click();
      return;
    case 'login-locked':
      await until(() => viewOf(c())?.pageLocked === true);
      return;
    case 'captcha':
      await until(() => viewOf(c())?.prompt?.kind === 'captcha');
      await wait(28_000);
      return;
    case 'otp':
      await until(() => viewOf(c())?.prompt?.kind === 'otp', answer(['login-hdfc'], ['captcha']));
      await wait(28_000);
      setInput(`code-${viewOf(c())?.prompt?.stepId ?? ''}`, '482');
      return;
    case 'otp-wrong': {
      // A wrong OTP ends that login (the app never sends an OTP twice). The drawer shows why.
      await until(() => rows()[0]?.failure === 'otp_wrong', answer(['login-hdfc'], ['captcha', 'otp'], true));
      (document.querySelector('[aria-controls="refresh-steps"][aria-expanded="false"]') as HTMLButtonElement | null)?.click();
      return;
    }
    case 'login':
      await until(() => viewOf(c())?.prompt?.kind === 'login');
      await wait(15_000);
      return;
    case 'timeout':
      await until(() => rows()[0]?.timedOut === true && rows()[1]?.status !== 'waiting');
      return;
    case 'security':
    case 'summary':
      await until(() => c().state.phase === 'finished', answer(['login-pnb'], ['otp', 'captcha']));
      return;
    case 'maintenance':
      await until(() => c().state.phase === 'finished', answer(['login-hdfc'], ['otp', 'captcha']));
      return;
    case 'late-login':
      await until(() => c().state.phase === 'finished');
      return;
    case 'blocked-summary':
      await until(() => c().state.phase === 'finished', answer(['login-hdfc'], ['otp', 'captcha']));
      rerender();
      await new Promise((r) => setTimeout(r, 50));
      document.querySelector('[data-testid^="block-"]')?.scrollIntoView({ block: 'center' });
  }
}

/** Reads ?state= and ?theme= and mounts the scene. */
export function RefreshPreviewRoute({ pages }: { pages: Record<string, FakePage> }) {
  return (
    <Suspense fallback={null}>
      <Route pages={pages} />
    </Suspense>
  );
}

function Route({ pages }: { pages: Record<string, FakePage> }) {
  const params = useSearchParams();
  const raw = params.get('state');
  const scene: Scene = raw && (SCENES as readonly string[]).includes(raw) ? (raw as Scene) : 'starting';
  const theme = params.get('theme');
  const { setTheme } = useTheme();
  useEffect(() => {
    if (theme === 'light' || theme === 'dark') setTheme(theme);
  }, [theme, setTheme]);
  return <RefreshPreview key={scene} pages={pages} scene={scene} />;
}

type PreviewProps = { pages: Record<string, FakePage>; scene: Scene };

function RefreshPreview(props: PreviewProps) {
  return VAULT_SCENES.includes(props.scene) ? <WithPreviewVault {...props} /> : <RefreshPreviewInner {...props} pv={null} gate={null} />;
}

/** Seeds a made-up vault key (locked) in an in-memory fake and mounts the real VaultProvider over it. */
function WithPreviewVault(props: PreviewProps) {
  const [db, setDb] = useState<Db | null>(null);
  useEffect(() => {
    let live = true;
    void createVault(PREVIEW_USER, PREVIEW_PASSPHRASE).then(async ({ record, vault }) => {
      vault.lock();
      const seed = { ...previewSeed(), sessionUserId: PREVIEW_USER };
      const fake = new FakeSupabase(memoryStorage(seed), () => seed);
      const client = fake as unknown as Db;
      await insertVaultKey(client, toVaultKeysRow(record));
      if (live) setDb(client);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!db) return null;
  return (
    <VaultProvider db={db} userId={PREVIEW_USER}>
      <VaultBridge {...props} db={db} />
    </VaultProvider>
  );
}

function VaultBridge(props: PreviewProps & { db: Db }) {
  const vault = useVault();
  const ref = useRef<ReturnType<typeof useVault> | null>(null);
  useEffect(() => {
    ref.current = vault;
  }, [vault]);
  const gate = useVaultUnlockGate(vault);
  const pv = useMemo<PreviewVault>(() => ({ db: props.db, vault: ref, getUnlockedVault: vaultUnlocker(props.db, gate.unlock) }), [props.db, gate.unlock]);
  if (vault.status === 'loading' || vault.status === 'signed_out') return null;
  return <RefreshPreviewInner pages={props.pages} scene={props.scene} pv={pv} gate={gate.dialog} />;
}

function RefreshPreviewInner({ pages, scene, pv, gate }: PreviewProps & { pv: PreviewVault | null; gate: ReactNode }) {
  const clock = useMemo(() => new FakeClock(), []);
  const store = useMemo(() => new MemoryRefreshStore(), []);
  const sink = useMemo(() => new MemoryResultSink(), []);
  const [host, setHost] = useState<FakeHost | null>(null);
  const [version, setVersion] = useState(0);
  const seededScenes: readonly Scene[] = ['offer', 'web', 'blocked-offer'];
  const [seeded, setSeeded] = useState(!seededScenes.includes(scene));
  const deps = useMemo(() => makeDeps(scene, clock, store, sink, pages, setHost, pv), [scene, clock, store, sink, pages, pv]);
  const controller = useRefreshController(deps);
  const ctlRef = useRef(controller);
  useEffect(() => {
    ctlRef.current = controller;
  }, [controller]);
  const [open, setOpen] = useState(true);

  // offer, web and blocked-offer need a partly failed run already stored for today.
  useEffect(() => {
    if (seeded) return;
    let live = true;
    seedPartialRun(clock, store, pages, scene === 'blocked-offer').then(() => live && setSeeded(true));
    return () => {
      live = false;
    };
  }, [seeded, scene, clock, store, pages]);

  useEffect(() => {
    if (!seeded) return;
    let live = true;
    drive(scene, clock, () => ctlRef.current, () => live && setVersion((v) => v + 1), pv, () => live).then(
      () => {
        if (live) document.body.dataset.previewReady = scene;
      },
      (e: unknown) => {
        if (!(e instanceof DriveStopped)) throw e;
      },
    );
    return () => {
      live = false;
    };
  }, [seeded, scene, clock, pv]);

  return (
    <PageCtx.Provider value={{ host, pages, version }}>
      <div className="flex min-h-screen w-full flex-col bg-background">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between gap-4 border-b bg-background/80 px-4 backdrop-blur-sm md:px-6">
          <h1 className="text-xl font-semibold text-foreground">Refresh preview</h1>
          <MenuBody dayWise={false} badge={controller.badge} openRefresh={() => setOpen(true)} />
        </header>
        <main className="p-4 md:p-8">
          <Card>
            <CardHeader>
              <CardTitle>Scene: {scene}</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">Made-up example-bank pages on the engine&apos;s fake host and a fake clock. Dev only.</CardContent>
          </Card>
        </main>
        <RefreshDialog open={open && seeded} onOpenChange={setOpen} controller={controller} platform={deps.platform} clock={clock} onAddByHand={() => setOpen(false)} />
        {gate}
      </div>
    </PageCtx.Provider>
  );
}

/**
 * Registry parity. lib/providers/registry.ts is the only list of providers: the adapters the app
 * runs (lib/refresh/adapters/index.ts), the Android platform's adapter list and the refresh log's
 * allowlist are derived from it. These tests fail when any of them drifts from the registry.
 */
import { readdirSync, readFileSync } from 'fs';
import * as path from 'path';
import { PROVIDERS, providerById } from '@/lib/providers/registry';
import { PROVIDER_HOSTS, PROVIDER_IDS, STEP_KINDS, TARGETS, VIEWS } from '@/lib/diagnostics/allowlist';
import { ADAPTER_CODE, refreshAdapters } from '../adapters';
import { TARGET_KINDS, TARGET_HOLDING_KINDS } from '../types';
import { groupsDeclarationOk, sectionsDeclarationOk } from '../engine';

const ROOT = path.resolve(__dirname, '..', '..', '..');
const ported = PROVIDERS.filter((p) => p.reader === 'ported');

describe('adapters and the registry', () => {
  it('every ported provider has an adapter, and every adapter is a ported provider, in registry order', () => {
    expect(refreshAdapters().map((a) => a.provider)).toEqual(ported.map((p) => p.id));
    expect(Object.keys(ADAPTER_CODE).sort()).toEqual(ported.map((p) => p.id).sort());
    for (const [id, adapter] of Object.entries(ADAPTER_CODE)) expect(adapter.provider).toBe(id);
  });

  it.each(ported.map((p) => [p.id]))('%s: origins, login page, maintenance pages and limits are the registry\'s', (id) => {
    const entry = providerById(id)!;
    const adapter = ADAPTER_CODE[id];
    expect(adapter.origins).toEqual(entry.origins);
    expect(adapter.loginUrl).toBe(entry.loginUrl);
    expect(adapter.maintenancePages ?? []).toEqual(entry.maintenancePages);
    expect(adapter.maxLoginMode).toBe(entry.maxLoginMode);
    expect(adapter.loginAttemptLimit).toBe(entry.loginAttemptLimit);
    expect(adapter.maxCaptchaAttempts ?? entry.maxCaptchaAttempts).toBe(entry.maxCaptchaAttempts);
    expect(adapter.displayName).toBe(entry.displayName);
  });

  it.each(ported.map((p) => [p.id]))('%s: every origin is an exact https origin, and no maintenance page is one of them', (id) => {
    const entry = providerById(id)!;
    for (const o of entry.origins) expect(new URL(o).origin).toBe(o);
    for (const o of entry.origins) expect(o.startsWith('https://')).toBe(true);
    // Maintenance pages are matched, never loaded, so none may be inside the scope.
    for (const m of entry.maintenancePages) expect(entry.origins).not.toContain(new URL(m).origin);
    expect(new URL(entry.loginUrl!).origin).toBe(entry.loginUrl && entry.origins.find((o) => entry.loginUrl!.startsWith(`${o}/`)));
  });

  it.each(ported.map((p) => [p.id]))('%s: its targets are known and save only categories the provider yields', (id) => {
    const adapter = ADAPTER_CODE[id];
    expect(adapter.targets.length).toBeGreaterThan(0);
    for (const t of adapter.targets) {
      expect(TARGET_KINDS).toContain(t);
      expect(TARGET_HOLDING_KINDS[t].length).toBeGreaterThan(0);
    }
  });

  it.each(ported.map((p) => [p.id]))('%s: any target split over pages is declared as the engine reads it', (id) => {
    const adapter = ADAPTER_CODE[id];
    for (const t of TARGET_KINDS) expect(sectionsDeclarationOk(adapter, t)).toBe(true);
    for (const t of TARGET_KINDS) expect(groupsDeclarationOk(adapter, t)).toBe(true);
    for (const t of Object.keys(adapter.sections ?? {})) expect(adapter.targets).toContain(t);
    for (const t of Object.keys(adapter.groupReaders ?? {})) expect(adapter.targets).toContain(t);
  });

  it('the declaration check refuses what the engine would refuse at run time', () => {
    const a = { targets: ['holdings'] as const, sections: { holdings: ['stocks', 'funds'] } };
    expect(sectionsDeclarationOk(a, 'holdings')).toBe(true);
    expect(sectionsDeclarationOk({ ...a, targets: ['balances'] }, 'holdings')).toBe(false);
    expect(sectionsDeclarationOk({ ...a, sections: { holdings: ['Stocks'] } }, 'holdings')).toBe(false);
    expect(sectionsDeclarationOk({ ...a, sections: { holdings: [] } }, 'holdings')).toBe(false);
    expect(sectionsDeclarationOk({ ...a, pagers: { holdings: { position: () => null, next: () => null } } }, 'holdings')).toBe(false);
    // A group reader: alone or with sections, never with a pager or a detail reader.
    const groups = { holdings: { list: () => null } };
    expect(groupsDeclarationOk({ targets: ['holdings'], groupReaders: groups }, 'holdings')).toBe(true);
    expect(sectionsDeclarationOk({ ...a, groupReaders: groups }, 'holdings')).toBe(true);
    expect(groupsDeclarationOk({ targets: ['balances'], groupReaders: groups }, 'holdings')).toBe(false);
    expect(groupsDeclarationOk({ targets: ['holdings'], groupReaders: { holdings: {} as never } }, 'holdings')).toBe(false);
    expect(groupsDeclarationOk({ targets: ['holdings'], groupReaders: groups, pagers: { holdings: { position: () => null, next: () => null } } }, 'holdings')).toBe(false);
    expect(sectionsDeclarationOk({ ...a, groupReaders: groups, detailReaders: { holdings: {} as never } }, 'holdings')).toBe(false);
  });

  it('the Android platform takes its adapters from the registry, not a list of its own', () => {
    const src = readFileSync(path.join(ROOT, 'lib/refresh-ui/android-platform.tsx'), 'utf8');
    expect(src).toMatch(/export const ANDROID_ADAPTERS: readonly ProviderAdapter\[\] = refreshAdapters\(\);/);
    expect(src).not.toMatch(/adapters\/(hdfc|pnb)'/);
  });

  it('no app file outside the adapters folder imports a provider adapter by name (tests and fakes may)', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (!['node_modules', '__fixtures__'].includes(e.name)) walk(rel);
        } else if (/\.(ts|tsx)$/.test(e.name) && /adapters\/(hdfc|pnb)'/.test(readFileSync(path.join(ROOT, rel), 'utf8'))) {
          offenders.push(rel);
        }
      }
    };
    for (const d of ['app', 'components', 'hooks', 'lib']) walk(d);
    const allowed = (f: string) => f.startsWith('lib/refresh/adapters/') || /(^|\/)(__tests__|testing)\//.test(f);
    expect(offenders.filter((f) => !allowed(f))).toEqual([]);
  });
});

describe('the refresh log allowlist and the registry', () => {
  it('names exactly the registry providers and the hosts of their origins', () => {
    expect(PROVIDER_IDS).toEqual(PROVIDERS.map((p) => p.id));
    expect(PROVIDER_HOSTS).toEqual(PROVIDERS.flatMap((p) => p.origins.map((o) => new URL(o).host)));
  });

  it('has the engine\'s step kinds and targets, and no account-era kind', () => {
    expect([...STEP_KINDS]).toEqual(['login', 'read']);
    expect([...TARGETS]).toEqual([...TARGET_KINDS]);
    expect(VIEWS).not.toContain('fd_detail' as never);
  });

  it('holds no list of providers of its own', () => {
    const src = readFileSync(path.join(ROOT, 'lib/diagnostics/allowlist.ts'), 'utf8');
    expect(src).not.toMatch(/adapters\/(hdfc|pnb)'/);
    expect(src).toMatch(/PROVIDERS\.map\(\(p\) => p\.id\)/);
  });
});

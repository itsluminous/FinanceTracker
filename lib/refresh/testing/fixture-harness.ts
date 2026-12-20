/**
 * Runs a provider adapter against its saved pages (ported from BankrollTracker).
 *
 * Layout: lib/refresh/__fixtures__/<provider>/expected.json plus one HTML
 * file per page. Each entry names the URL the page was saved from, the view
 * and layout the adapter must classify, and (for pages a read uses) the
 * holdings extractHoldings must return per target. Every committed page is
 * hand-written with made-up values (by make-synthetic.py where a provider has
 * one, by hand in example/, hdfc/ and pnb/desktop, pnb/mobile); real pages
 * never enter git, and are checked only by the *-capture.local tests from a
 * folder outside the repo. No test ever loads a live provider page.
 *
 * Use from a test file:
 *   describeAdapterFixtures(pnbAdapter, path.join(__dirname, '../__fixtures__/pnb'));
 */
import * as fs from 'fs';
import * as path from 'path';
import type { ProviderAdapter, ParsedPage } from '../adapter';
import type { HoldingRead, Layout, PageNotice, TargetKind, View } from '../types';
import type { FakePage } from './fake-host';

export interface FixtureEntry {
  file: string;
  url: string;
  view: View;
  layout: Layout;
  notice?: PageNotice;
  title?: string;
  /** What extractHoldings must return on this page, per target. */
  holdings?: Partial<Record<TargetKind, HoldingRead[]>>;
  /** The record date passed with the read, for a reader whose value depends on the day. */
  recordDate?: string;
}

export interface LoadedFixture extends FixtureEntry {
  html: string;
}

export interface FixtureSet {
  provider: string;
  dir: string;
  fixtures: LoadedFixture[];
}

export function loadFixtureSet(dir: string): FixtureSet {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8')) as {
    provider: string;
    fixtures: FixtureEntry[];
  };
  const root = path.resolve(dir);
  const fixtures = manifest.fixtures.map((f) => {
    const file = path.resolve(root, f.file);
    if (!file.startsWith(root + path.sep)) throw new Error(`fixture outside its folder: ${f.file}`);
    return { ...f, html: fs.readFileSync(file, 'utf8') };
  });
  return { provider: manifest.provider, dir: root, fixtures };
}

export function parsePage(url: string, html: string, title = ''): ParsedPage {
  return { url, title, doc: new DOMParser().parseFromString(html, 'text/html') };
}

/** The views an adapter declares for one layout. */
export function viewsFor(adapter: ProviderAdapter, layout: Layout): readonly View[] {
  return adapter.viewsByLayout?.[layout] ?? adapter.views;
}

/**
 * Every (view, layout) the adapter declares must have at least one saved page,
 * and every adapter must declare 'unknown' and 'security_prompt' in each layout.
 */
export function missingFixtures(adapter: ProviderAdapter, set: FixtureSet): string[] {
  const missing: string[] = [];
  for (const layout of adapter.layouts) {
    const views = viewsFor(adapter, layout);
    for (const must of ['unknown', 'security_prompt'] as const) {
      if (!views.includes(must)) missing.push(`views for ${layout} must include "${must}"`);
    }
    for (const view of views) {
      if (!set.fixtures.some((f) => f.view === view && f.layout === layout)) missing.push(`${view}/${layout}`);
    }
  }
  return missing;
}

/** Saved pages whose expected (view, layout) the adapter does not declare. */
export function undeclaredFixtures(adapter: ProviderAdapter, set: FixtureSet): string[] {
  return set.fixtures
    .filter((f) => !adapter.layouts.includes(f.layout) || !viewsFor(adapter, f.layout).includes(f.view))
    .map((f) => `${f.file}: ${f.view}/${f.layout}`);
}

/** Mismatches between what the adapter reads from a page and what the manifest says. Empty means pass. */
export function checkFixture(adapter: ProviderAdapter, f: LoadedFixture): string[] {
  const problems: string[] = [];
  const page = parsePage(f.url, f.html, f.title);
  const c = adapter.classify(page);
  if (c.view !== f.view) problems.push(`view: got ${c.view}, want ${f.view}`);
  if (c.layout !== f.layout) problems.push(`layout: got ${c.layout}, want ${f.layout}`);
  if ((c.notice ?? null) !== (f.notice ?? null)) problems.push(`notice: got ${c.notice ?? 'none'}, want ${f.notice ?? 'none'}`);
  if (!adapter.origins.includes(new URL(f.url).origin)) problems.push(`origin ${new URL(f.url).origin} not in adapter.origins`);
  for (const [target, want] of Object.entries(f.holdings ?? {}) as [TargetKind, HoldingRead[]][]) {
    const got = adapter.extractHoldings(page, f.recordDate ? { kind: target, recordDate: f.recordDate } : { kind: target });
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      problems.push(`${target}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    }
  }
  return problems;
}

/** Pages keyed by URL, for FakeHost. */
export function fixturePages(set: FixtureSet): Record<string, FakePage> {
  const pages: Record<string, FakePage> = {};
  for (const f of set.fixtures) pages[f.url] = { html: f.html, title: f.title };
  return pages;
}

/** Defines the standard test suite for an adapter: coverage plus one test per saved page. */
export function describeAdapterFixtures(adapter: ProviderAdapter, dir: string): void {
  const set = loadFixtureSet(dir);
  describe(`${adapter.provider} adapter on saved pages`, () => {
    it('manifest is for this provider', () => {
      expect(set.provider).toBe(adapter.provider);
    });
    it('has a saved page for every declared (view, layout)', () => {
      expect(missingFixtures(adapter, set)).toEqual([]);
    });
    it('declares every (view, layout) its saved pages show', () => {
      expect(undeclaredFixtures(adapter, set)).toEqual([]);
    });
    for (const f of set.fixtures) {
      it(`${f.file} reads as ${f.view}/${f.layout}${f.notice ? ` (${f.notice})` : ''}`, () => {
        expect(checkFixture(adapter, f)).toEqual([]);
      });
    }
  });
}

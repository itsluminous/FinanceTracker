/**
 * Engine: a list shown a few rows per page, read page by page (HDFC's FDs: 5 per page):
 * ProviderAdapter.pagers. The provider is a made-up one defined here; nothing contacts a real site.
 *
 * HDFC's FD list failed as layout_changed one second after "Next page" in every emulator run of
 * 2026-12-26, though the finished page 2 passed every check (emulator inspection run). Two causes
 * are pinned here: a next page drawn in place in stages (the list gone, then the new range over the
 * old rows, then the new rows), and refs numbered per page, so an FD on page 2 that matures on the
 * same day as one on page 1 got page 1's ref.
 */
import type { ProviderAdapter, ParsedPage } from '../adapter';
import { hdfcAdapter } from '../adapters/hdfc';
import type { FakeClock } from '../clock';
import type { Classification, LoginTarget } from '../types';
import { depositHoldings } from '../holdings';
import { adapterRig } from '../testing/adapter-rig';
import { FakeHost, fixedSecrets } from '../testing/fake-host';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { SENTINEL } from '../testing/scenario';

blockNetwork();

const B = 'https://paged.example';
const page = (body: string) => `<!doctype html><html><body>${body}</body></html>`;

interface Fd { amt: number; mat: string }

const rowsOf = (p: ParsedPage) =>
  Array.from(p.doc.querySelectorAll('#list li.fd')).map((li) => ({ amountRupees: Number(li.getAttribute('data-amt')), maturityDate: li.getAttribute('data-mat') ?? '' }));
const positionOf = (p: ParsedPage) => {
  const m = /^Showing (\d+) - (\d+) of (\d+)$/.exec((p.doc.querySelector('#pos')?.textContent ?? '').trim());
  return m ? { from: Number(m[1]), to: Number(m[2]), total: Number(m[3]) } : null;
};

function pagedAdapter(o: { wholeList: boolean }): ProviderAdapter {
  return {
    provider: 'paged',
    pathWords: [],
    actionLabels: [],
    displayName: 'Paged Bank',
    origins: [B],
    loginUrl: `${B}/login`,
    layouts: ['desktop'],
    views: ['login', 'home', 'fds', 'security_prompt', 'unknown'],
    maxLoginMode: 'auto',
    targets: ['deposits'],
    blockers: [],
    classify(p: ParsedPage): Classification {
      const d = p.doc;
      const view = d.querySelector('#login-form') ? 'login' : d.querySelector('#fd-page') ? 'fds' : d.querySelector('nav#main') ? 'home' : 'unknown';
      return { view, layout: 'desktop' };
    },
    urlState: (url) => (new URL(url).pathname.startsWith('/app/') ? 'post_login' : 'pre_login'),
    next(goal, p, c) {
      if (c.view === 'login') return { type: 'needs_user', kind: 'login' };
      if (c.view === 'unknown') return { type: 'blocked', reason: 'unknown_page' };
      if (goal.kind === 'login') return { type: 'ready' };
      if (c.view === 'home') return { type: 'click', selector: 'a#fds', label: 'Fixed Deposits' };
      // As HDFC's adapter: ready when the rows match the range; no list yet is waited on; a list
      // whose rows do not match its range is not a page to read.
      const pos = positionOf(p);
      if (!p.doc.querySelector('#list')) return { type: 'waitFor', condition: { kind: 'selector', selector: '#list' }, timeoutMs: 10_000, label: 'Fixed Deposits' };
      if (pos && rowsOf(p).length === pos.to - pos.from + 1) return { type: 'ready' };
      return { type: 'blocked', reason: 'unknown_page' };
    },
    recoverUrl: () => null,
    loginForm: () => ({ username: '#user', password: '#pass', submit: '#go' }),
    otpForm: () => null,
    captchaForm: () => null,
    extractHoldings: (p) => depositHoldings(rowsOf(p)),
    pagers: {
      deposits: {
        position: (p) => positionOf(p),
        next: (p) => (p.doc.querySelector('a#nextp') ? { type: 'click', selector: 'a#nextp', label: 'Next page' } : null),
        ...(o.wholeList ? { holdings: (pages: readonly ParsedPage[]) => depositHoldings(pages.flatMap(rowsOf)) } : {}),
      },
    },
  };
}

const listHtml = (fds: Fd[], from: number, total: number, next: boolean, pos = `Showing ${from} - ${from + fds.length - 1} of ${total}`) =>
  page(
    `<div id="fd-page"><ul id="list">${fds.map((f) => `<li class="fd" data-amt="${f.amt}" data-mat="${f.mat}">FD</li>`).join('')}</ul>` +
      `<p id="pos">${pos}</p>${next ? '<a id="nextp">Next</a>' : ''}</div>`,
  );

interface Opts {
  page1: Fd[];
  page2: Fd[];
  /** The stages page 2 is drawn in, in place (same document), each after `stageMs`. The last is page 2. */
  stages?: Array<'no_list' | 'new_range_old_rows' | 'new_range_first_row'>;
  stageMs?: number;
  /** Page 2 never draws its own rows: the new range stays over page 1's rows. */
  neverRedraws?: boolean;
}

function pagedHost(clock: FakeClock, o: Opts): FakeHost {
  const total = o.page1.length + o.page2.length;
  const p2 = listHtml(o.page2, o.page1.length + 1, total, false);
  const stage: Record<string, string> = {
    no_list: page('<div id="fd-page"><p>Loading</p></div>'),
    new_range_old_rows: listHtml(o.page1, o.page1.length + 1, total, false, `Showing ${o.page1.length + 1} - ${total} of ${total}`),
    new_range_first_row: listHtml(o.page2.slice(0, 1), o.page1.length + 1, total, false, `Showing ${o.page1.length + 1} - ${total} of ${total}`),
  };
  const pages: Record<string, { html: string }> = {
    [`${B}/login`]: { html: page('<form id="login-form"><input id="user"><input id="pass"><button id="go">Go</button></form>') },
    [`${B}/app/home`]: { html: page('<nav id="main"><a id="fds">Fixed Deposits</a></nav>') },
    [`${B}/app/fds`]: { html: listHtml(o.page1, 1, total, true) },
    'fds:p2': { html: p2 },
    'fds:no_list': { html: stage.no_list },
    'fds:new_range_old_rows': { html: stage.new_range_old_rows },
    'fds:new_range_first_row': { html: stage.new_range_first_row },
  };
  const stages = o.neverRedraws ? ['new_range_old_rows' as const] : (o.stages ?? []);
  const h: FakeHost = new FakeHost({
    clock,
    pages,
    clicks: {
      [`${B}/login`]: { '#go': { goto: `${B}/app/home` } },
      [`${B}/app/home`]: { 'a#fds': { goto: `${B}/app/fds` } },
      [`${B}/app/fds`]: {
        'a#nextp': {
          decide: () => {
            if (stages.length === 0) return { morph: 'fds:p2' };
            const ms = o.stageMs ?? 3000;
            stages.slice(1).forEach((s, i) => void clock.sleep(ms * (i + 1)).then(() => h.pageMorph(`fds:${s}`)));
            if (!o.neverRedraws) void clock.sleep(ms * stages.length).then(() => h.pageMorph('fds:p2'));
            return { morph: `fds:${stages[0]}` };
          },
        },
      },
    },
    secrets: fixedSecrets({ 'p-1': { username: SENTINEL.username, password: SENTINEL.password } }),
  });
  return h;
}

const login = (): LoginTarget => ({ id: 'p-1', provider: 'paged', label: 'Paged', loginMode: 'auto', memberId: 'member-1' });
const run = (o: Opts, wholeList = true) => adapterRig({ adapter: pagedAdapter({ wholeList }), host: (c) => pagedHost(c, o), logins: [login()] });
const deposits = (r: ReturnType<typeof run>) => r.sink.saves.find((x) => x.target === 'deposits')?.holdings;

const P1: Fd[] = [
  { amt: 10000, mat: '2027-03-15' },
  { amt: 20000, mat: '2027-06-01' },
];
const P2: Fd[] = [{ amt: 30000, mat: '2027-09-30' }];

describe('RefreshEngine: a list read page by page (HDFC FDs, emulator runs of 2026-12-26)', () => {
  it('a next page drawn in one go is read and saved with the first page', async () => {
    const r = run({ page1: P1, page2: P2 });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:deposits=done']);
    expect(deposits(r)).toHaveLength(3);
  });

  it('a next page drawn in place in stages (the list gone, then the new range over the old rows, then its rows) is waited on and read', async () => {
    const r = run({ page1: P1, page2: P2, stages: ['no_list', 'new_range_old_rows'] });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:deposits=done']);
    expect(deposits(r)).toEqual(depositHoldings([...P1, ...P2].map((f) => ({ amountRupees: f.amt, maturityDate: f.mat }))));
  });

  it('a next page whose rows are still being drawn (one of its two) is waited on, not read as it is', async () => {
    const p2: Fd[] = [{ amt: 30000, mat: '2027-09-30' }, { amt: 40000, mat: '2027-10-30' }];
    const r = run({ page1: P1, page2: p2, stages: ['new_range_first_row'] });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:deposits=done']);
    expect(deposits(r)).toHaveLength(4);
  });

  it('a next page that keeps showing the first page\'s rows under the new range is never saved: layout_changed', async () => {
    const r = run({ page1: P1, page2: [{ amt: 30000, mat: '2027-09-30' }, { amt: 40000, mat: '2027-10-30' }], neverRedraws: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:deposits=failed(layout_changed)']);
    expect(deposits(r)).toBeUndefined();
  });

  it('an FD on page 2 that matures on the same day as one on page 1 gets its own ref, as in a list on one page', async () => {
    const p2: Fd[] = [{ amt: 30000, mat: '2027-03-15' }];
    const r = run({ page1: P1, page2: p2 });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:deposits=done']);
    const refs = (deposits(r) as Array<{ ref: string }>).map((h) => h.ref);
    expect(refs).toEqual(depositHoldings([...P1, ...p2].map((f) => ({ amountRupees: f.amt, maturityDate: f.mat }))).map((h) => h.ref));
    expect(new Set(refs).size).toBe(3);
  });

  it('a whole-list builder that returns fewer holdings than the list total is layout_changed', async () => {
    const a = pagedAdapter({ wholeList: true });
    (a.pagers as { deposits: { holdings: unknown } }).deposits.holdings = (pages: readonly ParsedPage[]) => depositHoldings(pages.flatMap(rowsOf)).slice(1);
    const r = adapterRig({ adapter: a, host: (c) => pagedHost(c, { page1: P1, page2: P2 }), logins: [login()] });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:deposits=failed(layout_changed)']);
  });
});

// HDFC's own pager. Hand-written pages from the adapter's selectors only (made-up values): one FD
// per page, both maturing on the same day.

const hdfcFdPage = (amount: string, from: number) => {
  const html =
    '<!doctype html><html><body><bb-retail-layout><div class="bb-layout"><bb-fixed-deposit-wrapper>' +
    '<bb-deposit-list-widget><div class="bb-product-kind__title">Fixed Deposits (2)</div>' +
    `<div><bb-common-mask-account-number></bb-common-mask-account-number><span>\u20b9</span><span>${amount}</span><span>.</span><span>00</span><span>Matures on 15 Mar 2027</span></div>` +
    `</bb-deposit-list-widget><div class="mt-4"><div class="bb-subtitle">Showing ${from} - ${from} of 2 Deposits</div></div>` +
    '<bb-pagination-ui><ngb-pagination><ul><li class="page-item"><a class="page-link" aria-label="Next">Next</a></li></ul></ngb-pagination></bb-pagination-ui>' +
    '</bb-fixed-deposit-wrapper></div></bb-retail-layout></body></html>';
  return { url: 'https://now.hdfc.bank.in/retail-app/deposits/fixed-deposits', title: '', doc: new DOMParser().parseFromString(html, 'text/html') } as ParsedPage;
};

describe('HDFC: FD refs across pages', () => {
  it('two FDs on two pages that mature on the same day get two refs, as on one page', () => {
    const pages = [hdfcFdPage('10,000', 1), hdfcFdPage('20,000', 2)];
    const pager = hdfcAdapter.pagers?.deposits;
    expect(pages.map((p) => pager?.position(p))).toEqual([{ from: 1, to: 1, total: 2 }, { from: 2, to: 2, total: 2 }]);
    // Page by page, both FDs got the same ref.
    const perPage = pages.flatMap((p) => hdfcAdapter.extractHoldings(p, { kind: 'deposits' }).map((h) => h.ref));
    expect(perPage).toEqual(['fd-20270315', 'fd-20270315']);
    const whole = pager?.holdings?.(pages, { kind: 'deposits' }) ?? [];
    expect(whole.map((h) => [h.ref, h.valuePaise])).toEqual([['fd-20270315', 1000000], ['fd-20270315-2', 2000000]]);
  });
});

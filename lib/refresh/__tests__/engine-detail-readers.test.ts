/**
 * Engine: a list whose holdings need one detail page each (PNB's deposits, whose maturity date is
 * only on the deposit's own page): ProviderAdapter.detailReaders. The provider is a made-up one
 * defined here. Nothing contacts a real site.
 */
import type { ProviderAdapter, ParsedPage } from '../adapter';
import type { FakeClock } from '../clock';
import type { Classification, LoginTarget } from '../types';
import { accountHolding, depositHoldings, rupeesToPaise } from '../holdings';
import { adapterRig } from '../testing/adapter-rig';
import { FakeHost, fixedSecrets, type Transition } from '../testing/fake-host';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { SENTINEL } from '../testing/scenario';

blockNetwork();

const B = 'https://detail.example';
const page = (body: string) => `<!doctype html><html><body>${body}</body></html>`;
const num = (s: string | null | undefined) => {
  const c = (s ?? '').replace(/[^0-9.]/g, '');
  return /\d/.test(c) ? Number(c) : NaN;
};

const detailAdapter: ProviderAdapter = {
  provider: 'detail',
  pathWords: [],
  actionLabels: [],
  displayName: 'Detail Bank',
  origins: [B],
  loginUrl: `${B}/login`,
  layouts: ['desktop'],
  views: ['login', 'home', 'accounts', 'detail', 'security_prompt', 'unknown'],
  maxLoginMode: 'auto',
  targets: ['balances', 'deposits'],
  blockers: [],
  classify(p: ParsedPage): Classification {
    const d = p.doc;
    const view = d.querySelector('#login-form')
      ? 'login'
      : d.querySelector('#fd-detail')
        ? 'detail'
        : d.querySelector('table#sum')
          ? 'accounts'
          : d.querySelector('nav#main')
            ? 'home'
            : 'unknown';
    return { view, layout: 'desktop' };
  },
  urlState: (url) => (new URL(url).pathname.startsWith('/app/') ? 'post_login' : 'pre_login'),
  next(goal, _p, c) {
    if (c.view === 'login') return { type: 'needs_user', kind: 'login' };
    if (c.view === 'unknown') return { type: 'blocked', reason: 'unknown_page' };
    if (goal.kind === 'login') return { type: 'ready' };
    if (c.view === 'accounts') return { type: 'ready' };
    if (c.view === 'detail') return { type: 'click', selector: '#back', label: 'Back' };
    return { type: 'click', selector: 'a#summary', label: 'Summary' };
  },
  recoverUrl: () => `${B}/app/home`,
  loginForm: () => ({ username: '#user', password: '#pass', submit: '#go' }),
  otpForm: () => null,
  captchaForm: () => null,
  extractHoldings: (p, target) =>
    target.kind === 'balances'
      ? Array.from(p.doc.querySelectorAll('tr.acct')).map((r) =>
          accountHolding(r.getAttribute('data-no') ?? '', r.getAttribute('data-kind') === 'current' ? 'current' : 'savings', num(r.querySelector('.bal')?.textContent)),
        )
      : [],
  detailReaders: {
    deposits: {
      list: (p) =>
        Array.from(p.doc.querySelectorAll('tr.fd')).map((r) => ({
          ref: r.getAttribute('data-ref') ?? '',
          valuePaise: rupeesToPaise(num(r.querySelector('.amt')?.textContent)),
          ...(r.getAttribute('data-no') ? { last4: r.getAttribute('data-no') as string } : {}),
        })),
      open: (p, ref) => (/^\d+$/.test(ref) && p.doc.querySelector(`#fd-${ref}`) ? { type: 'click', selector: `#fd-${ref}`, label: 'Open deposit' } : null),
      read: (p) => {
        const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((p.doc.querySelector('#mat')?.textContent ?? '').trim());
        const no = p.doc.querySelector('#no')?.textContent ?? '';
        return { maturityDate: m ? `${m[3]}-${m[2]}-${m[1]}` : '', valuePaise: rupeesToPaise(num(p.doc.querySelector('#amt')?.textContent)), ...(no ? { last4: no } : {}) };
      },
      holdings: (rows) => depositHoldings(rows.map(({ row, detail }) => ({ amountRupees: row.valuePaise / 100, maturityDate: detail.maturityDate, ...(row.last4 ? { last4: row.last4 } : {}) }))),
    },
  },
};

interface Opts {
  fds?: Array<{ amt: string; mat: string; no?: string }>;
  /** The detail page loads by XHR: the click keeps the page this long, then it changes. */
  detailAfterMs?: number;
  /** The home page's Summary link does nothing. */
  deadSummaryLink?: boolean;
  /** Replace one detail page's HTML. */
  detail?: Record<number, string>;
  /** After the first Back, the summary lists the FDs in reverse order. */
  reorderAfterBack?: boolean;
}

const DEFAULT_FDS: Array<{ amt: string; mat: string; no?: string }> = [
  { amt: '50,000.00', mat: '15/03/2027' },
  { amt: '1,00,000.00', mat: '01/12/2027' },
];

/** Row keys are positions, as PNB's ACCOUNT_NAME_ARRAY[i] ids are, so a reorder changes what a key points at. */
function summaryHtml(fds: Array<{ amt: string; mat: string; no?: string }>, order: number[]) {
  const rows = order
    .map((i, pos) => `<tr class="fd" data-ref="${pos}"${fds[i].no ? ` data-no="${fds[i].no}"` : ''}><td class="amt">${fds[i].amt}</td><td><a id="fd-${pos}">open</a></td></tr>`)
    .join('');
  return page(
    '<table id="sum">' +
      '<tr class="acct" data-no="1111" data-kind="savings"><td class="bal">1,000.50</td></tr>' +
      '<tr class="acct" data-no="2222" data-kind="current"><td class="bal">2,000.25</td></tr>' +
      `${rows}</table>`,
  );
}

function detailHost(clock: FakeClock, o: Opts = {}): FakeHost {
  const fds = o.fds ?? DEFAULT_FDS;
  const order = fds.map((_, i) => i);
  const after = o.reorderAfterBack ? [...order].reverse() : order;
  const pages: Record<string, { html: string }> = {
    [`${B}/login`]: { html: page('<form id="login-form"><input id="user"><input id="pass"><button id="go">Go</button></form>') },
    [`${B}/app/home`]: { html: page('<nav id="main"><a id="summary">Summary</a></nav>') },
    [`${B}/app/summary`]: { html: summaryHtml(fds, order) },
    [`${B}/app/summary?b=1`]: { html: summaryHtml(fds, after) },
  };
  const clicks: Record<string, Record<string, Transition>> = {
    [`${B}/login`]: { '#go': { goto: `${B}/app/home` } },
    [`${B}/app/home`]: o.deadSummaryLink ? {} : { 'a#summary': { goto: `${B}/app/summary` } },
  };
  fds.forEach((fd, i) => {
    pages[`${B}/app/fd/${i}`] = {
      html:
        o.detail?.[i] ??
        page(`<div id="fd-detail">${fd.no ? `<span id="no">${fd.no}</span>` : ''}<span id="amt">${fd.amt}</span><span id="mat">${fd.mat}</span><a id="back">Back</a></div>`),
    };
    clicks[`${B}/app/fd/${i}`] = { '#back': { goto: `${B}/app/summary?b=1` } };
  });
  for (const [s, ord] of [['/app/summary', order], ['/app/summary?b=1', after]] as const) {
    ord.forEach((fdIndex, pos) => ((clicks[`${B}${s}`] ??= {})[`#fd-${pos}`] = { goto: `${B}/app/fd/${fdIndex}`, afterMs: o.detailAfterMs }));
  }
  return new FakeHost({ clock, pages, clicks, secrets: fixedSecrets({ 'd-1': { username: SENTINEL.username, password: SENTINEL.password } }) });
}

const login = (): LoginTarget => ({ id: 'd-1', provider: 'detail', label: 'Detail', loginMode: 'auto', memberId: 'member-1' });

const run = (o: Opts = {}, adapter: ProviderAdapter = detailAdapter, logins = [login()]) =>
  adapterRig({ adapter, host: (c) => detailHost(c, o), logins });

const BALANCES = [
  { ref: '1111', kind: 'savings', label: 'Savings', valuePaise: 100050 },
  { ref: '2222', kind: 'current', label: 'Current', valuePaise: 200025 },
];
const saved = (runId: string, target: 'balances' | 'deposits', holdings: unknown[]) => ({ runId, recordDate: '2026-12-05', loginId: 'd-1', memberId: 'member-1', provider: 'detail', target, holdings });
const deposits = (r: ReturnType<typeof run>) => r.sink.saves.find((x) => x.target === 'deposits')?.holdings;

describe('RefreshEngine: one detail page per FD', () => {
  it('opens each FD in turn, reads its maturity date, goes back between them, and saves ISO dates', async () => {
    const r = run();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    // The last detail page is left as it is: nothing more is read after it.
    expect(r.host.clicks()).toEqual(['#go', 'a#summary', '#fd-0', '#back', '#fd-1']);
    expect(r.sink.saves).toEqual([
      saved(summary.runId, 'balances', BALANCES),
      saved(summary.runId, 'deposits', [
        { ref: 'fd-20270315', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 5000000, maturityDate: '2027-03-15' },
        { ref: 'fd-20271201', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 10000000, maturityDate: '2027-12-01' },
      ]),
    ]);
  });

  it('an account with no FD rows saves an empty FD list without opening anything', async () => {
    const r = run({ fds: [] });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(deposits(r)).toEqual([]);
    expect(r.host.clicks()).toEqual(['#go', 'a#summary']);
  });

  it('a page that is not an FD detail page after the click is layout_changed, and the balance is still saved', async () => {
    const r = run({ detail: { 1: page('<p>Something else</p>') } });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([saved(summary.runId, 'balances', BALANCES)]);
  });

  it('a detail page without a readable maturity date is layout_changed', async () => {
    const r = run({ detail: { 0: page('<div id="fd-detail"><span id="amt">50,000.00</span><a id="back">Back</a></div>') } });
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ target: 'deposits', status: 'failed', errorCode: 'layout_changed' });
  });

  it('a detail page whose amount differs from the summary row (wrong row opened) is layout_changed', async () => {
    const r = run({ detail: { 0: page('<div id="fd-detail"><span id="amt">99,999.00</span><span id="mat">15/03/2027</span><a id="back">Back</a></div>') } });
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'failed', errorCode: 'layout_changed' });
  });

  it('a summary whose rows moved between visits is layout_changed', async () => {
    const r = run({ reorderAfterBack: true, fds: [{ amt: '50,000.00', mat: '15/03/2027' }, { amt: '70,000.00', mat: '01/12/2027' }] });
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'failed', errorCode: 'layout_changed' });
  });

  it('more FD rows than the cap is layout_changed, before any detail page is opened', async () => {
    const many = Array.from({ length: 51 }, () => ({ amt: '1,000.00', mat: '01/01/2030' }));
    const r = run({ fds: many });
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'failed', errorCode: 'layout_changed' });
    expect(r.host.clicks().some((s) => s.startsWith('#fd-'))).toBe(false);
  });

  it('a detail click that lands on the login page is session_lost', async () => {
    const r = run({ detail: { 0: page('<form id="login-form"><input id="user"><input id="pass"><button id="go">Go</button></form>') } });
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'failed', errorCode: 'session_lost' });
  });

  it('an adapter without a detail reader for the target keeps the one-page read', async () => {
    const onePage: ProviderAdapter = {
      ...detailAdapter,
      detailReaders: undefined,
      extractHoldings: (p, t) => (t.kind === 'deposits' ? depositHoldings([{ amountRupees: 7000, maturityDate: '2030-01-01' }]) : detailAdapter.extractHoldings(p, t)),
    };
    const r = run({}, onePage);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(deposits(r)).toEqual([{ ref: 'fd-20300101', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 700000, maturityDate: '2030-01-01' }]);
    expect(r.host.clicks().some((x) => x.startsWith('#fd-'))).toBe(false);
  });

  it('a reader that returns another number of holdings than rows is layout_changed', async () => {
    const short: ProviderAdapter = {
      ...detailAdapter,
      detailReaders: { deposits: { ...detailAdapter.detailReaders!.deposits!, holdings: (rows) => detailAdapter.detailReaders!.deposits!.holdings(rows).slice(1) } },
    };
    const r = run({}, short);
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'failed', errorCode: 'layout_changed' });
    expect(deposits(r)).toBeUndefined();
  });
});

describe('RefreshEngine: review round 1 (code-review.md)', () => {
  it('R4: two equal-amount FDs that swap places between visits are caught by their deposit numbers', async () => {
    const r = run({
      reorderAfterBack: true,
      fds: [
        { amt: '50,000.00', mat: '15/03/2027', no: '9001' },
        { amt: '50,000.00', mat: '01/12/2027', no: '9002' },
      ],
    });
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ target: 'deposits', status: 'failed', errorCode: 'layout_changed' });
  });

  it('R4: a detail page showing another deposit number than the row is layout_changed', async () => {
    const r = run({
      fds: [{ amt: '50,000.00', mat: '15/03/2027', no: '9001' }],
      // Same amount as the row, so only the deposit number can fail it.
      detail: { 0: page('<div id="fd-detail"><span id="no">9999</span><span id="amt">50,000.00</span><span id="mat">15/03/2027</span><a id="back">Back</a></div>') },
    });
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'failed', errorCode: 'layout_changed' });
  });

  it('R4: matching deposit numbers read normally', async () => {
    const r = run({
      fds: [
        { amt: '50,000.00', mat: '15/03/2027', no: '9001' },
        { amt: '50,000.00', mat: '01/12/2027', no: '9002' },
      ],
    });
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'done' });
    expect(deposits(r)).toEqual([
      { ref: 'fd-9001', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 5000000, maturityDate: '2027-03-15' },
      { ref: 'fd-9002', kind: 'fixed_deposit', label: 'Fixed deposit', valuePaise: 5000000, maturityDate: '2027-12-01' },
    ]);
  });

  it('R4: two rows with one key are layout_changed before anything is opened', async () => {
    const dup: ProviderAdapter = {
      ...detailAdapter,
      detailReaders: { deposits: { ...detailAdapter.detailReaders!.deposits!, list: (p, t) => detailAdapter.detailReaders!.deposits!.list(p, t).map((x) => ({ ...x, ref: '0' })) } },
    };
    const r = run({}, dup);
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'failed', errorCode: 'layout_changed' });
    expect(r.host.clicks().some((s) => s.startsWith('#fd-'))).toBe(false);
  });

  it('a detail page that loads by XHR is given the response time before it is judged', async () => {
    const r = run({ detailAfterMs: 4000 });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:balances=done', 'read:deposits=done']);
    expect(deposits(r)).toHaveLength(2);
  });

  it('R7: a click that changes nothing is not repeated: one click per step, then layout_changed', async () => {
    const r = run({ deadSummaryLink: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual([
      'login=done',
      'read:balances=failed(layout_changed)',
      'read:deposits=failed(layout_changed)',
    ]);
    expect(r.host.clicks().filter((s) => s === 'a#summary')).toHaveLength(2);
  });
});

describe('RefreshEngine: review round 2 (code-review.md)', () => {
  it('S1: a detail page the adapter is blocked on (a dialog) fails the step before anything is read from it', async () => {
    const wary: ProviderAdapter = {
      ...detailAdapter,
      next: (g, p, c) => (c.view === 'detail' && p.doc.querySelector('#dlg') ? { type: 'blocked', reason: 'unknown_page' } : detailAdapter.next(g, p, c)),
    };
    let reads = 0;
    const inner = wary.detailReaders!.deposits!;
    const counting: ProviderAdapter = { ...wary, detailReaders: { deposits: { ...inner, read: (p) => (reads++, inner.read(p)) } } };
    const r = run(
      {
        fds: [{ amt: '50,000.00', mat: '15/03/2027' }],
        detail: { 0: page('<div id="fd-detail"><div id="dlg"></div><span id="amt">50,000.00</span><span id="mat">15/03/2027</span><a id="back">Back</a></div>') },
      },
      counting,
    );
    const summary = await r.run();
    expect(summary.steps[2]).toMatchObject({ status: 'failed', errorCode: 'layout_changed' });
    expect(reads).toBe(0);
    expect(deposits(r)).toBeUndefined();
  });
});

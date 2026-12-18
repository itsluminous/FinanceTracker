/**
 * Engine: a target whose holdings sit on more than one page (Groww's stocks and its mutual funds):
 * ProviderAdapter.sections. The provider is a made-up one defined here. Nothing contacts a real site.
 */
import type { ProviderAdapter, ParsedPage } from '../adapter';
import type { FakeClock } from '../clock';
import type { Classification, HoldingRead, LoginTarget } from '../types';
import { adapterRig } from '../testing/adapter-rig';
import { FakeHost, fixedSecrets } from '../testing/fake-host';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { SENTINEL } from '../testing/scenario';

blockNetwork();

const B = 'https://sections.example';
const page = (body: string) => `<!doctype html><html><body><nav id="main"><a id="to-stocks">Stocks</a><a id="to-funds">Funds</a></nav>${body}</body></html>`;

const UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'demat_share', label: 'Share', valuePaise: NaN };

/** Each list page names its part; a row is ref, kind and value in paise. "bad" rows make the part unreadable. */
function rowsOf(p: ParsedPage, part: string): HoldingRead[] {
  const list = p.doc.querySelector(`ul#${part}`);
  if (!list) return [UNREADABLE];
  const out: HoldingRead[] = [];
  for (const li of Array.from(list.querySelectorAll('li'))) {
    const kind = li.getAttribute('data-kind');
    if (kind !== 'demat_share' && kind !== 'fund_equity') return [UNREADABLE];
    out.push({ ref: li.getAttribute('data-ref') ?? '', kind, label: kind === 'demat_share' ? 'Share' : 'Equity fund', valuePaise: Number(li.getAttribute('data-paise')) });
  }
  return out;
}

const base: ProviderAdapter = {
  provider: 'sections',
  pathWords: [],
  actionLabels: [],
  displayName: 'Sections Broker',
  origins: [B],
  loginUrl: `${B}/login`,
  layouts: ['desktop'],
  views: ['login', 'home', 'accounts', 'security_prompt', 'unknown'],
  maxLoginMode: 'auto',
  targets: ['holdings'],
  blockers: [],
  sections: { holdings: ['stocks', 'funds'] },
  classify(p: ParsedPage): Classification {
    const d = p.doc;
    const view = d.querySelector('#login-form') ? 'login' : d.querySelector('ul.list') ? 'accounts' : d.querySelector('nav#main') ? 'home' : 'unknown';
    return { view, layout: 'desktop' };
  },
  urlState: (url) => (new URL(url).pathname.startsWith('/app/') ? 'post_login' : 'pre_login'),
  next(goal, p, c) {
    if (c.view === 'login') return { type: 'needs_user', kind: 'login' };
    if (c.view === 'unknown') return { type: 'blocked', reason: 'unknown_page' };
    if (goal.kind === 'login') return { type: 'ready' };
    const part = goal.target.section;
    if (part !== 'stocks' && part !== 'funds') return { type: 'blocked', reason: 'unknown_page' };
    if (p.doc.querySelector(`ul#${part}`)) return { type: 'ready' };
    return { type: 'click', selector: `a#to-${part}`, label: part === 'stocks' ? 'Stocks' : 'Funds' };
  },
  recoverUrl: () => null,
  loginForm: () => ({ username: '#user', password: '#pass', submit: '#go' }),
  otpForm: () => null,
  captchaForm: () => null,
  extractHoldings: (p, target) => (target.section === 'stocks' || target.section === 'funds' ? rowsOf(p, target.section) : [UNREADABLE]),
};

const li = (ref: string, kind: string, paise: number) => `<li data-ref="${ref}" data-kind="${kind}" data-paise="${paise}"></li>`;
const STOCKS = li('s-1', 'demat_share', 1000) + li('s-2', 'demat_share', 2500);
const FUNDS = li('f-1', 'fund_equity', 4000);

interface Opts {
  stocks?: string;
  funds?: string;
}

function host(clock: FakeClock, o: Opts = {}): FakeHost {
  const stocks = page(`<ul class="list" id="stocks">${o.stocks ?? STOCKS}</ul>`);
  const funds = page(`<ul class="list" id="funds">${o.funds ?? FUNDS}</ul>`);
  const nav = { 'a#to-stocks': { goto: `${B}/app/stocks` }, 'a#to-funds': { goto: `${B}/app/funds` } };
  return new FakeHost({
    clock,
    pages: {
      [`${B}/login`]: { html: '<!doctype html><html><body><form id="login-form"><input id="user"><input id="pass"><button id="go">Go</button></form></body></html>' },
      [`${B}/app/home`]: { html: page('') },
      [`${B}/app/stocks`]: { html: stocks },
      [`${B}/app/funds`]: { html: funds },
    },
    clicks: { [`${B}/login`]: { '#go': { goto: `${B}/app/home` } }, [`${B}/app/home`]: nav, [`${B}/app/stocks`]: nav, [`${B}/app/funds`]: nav },
    secrets: fixedSecrets({ 's-1': { username: SENTINEL.username, password: SENTINEL.password } }),
  });
}

const login = (): LoginTarget => ({ id: 's-1', provider: 'sections', label: 'Sections', loginMode: 'auto', memberId: 'member-1' });
const run = (o: Opts = {}, adapter: ProviderAdapter = base) => adapterRig({ adapter, host: (c) => host(c, o), logins: [login()] });

describe('RefreshEngine: a target split over pages (sections)', () => {
  it('reaches each part in order, reads it, and saves every part together as one read', async () => {
    const r = run();
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.host.clicks()).toEqual(['#go', 'a#to-stocks', 'a#to-funds']);
    expect(r.sink.saves).toHaveLength(1);
    expect(r.sink.saves[0].holdings.map((h) => h.ref)).toEqual(['s-1', 's-2', 'f-1']);
  });

  it('a part that cannot be read refuses the whole read: nothing is saved, not even the parts read before it', async () => {
    const r = run({ funds: li('f-1', 'gold_etf', 4000) });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
  });

  it('the first part unreadable stops before the second is opened', async () => {
    const r = run({ stocks: li('s-1', 'other', 1) });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.host.clicks()).toEqual(['#go', 'a#to-stocks']);
    expect(r.sink.saves).toEqual([]);
  });

  it('an empty part the adapter reads as empty saves the other parts', async () => {
    const r = run({ funds: '' });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves[0].holdings.map((h) => h.ref)).toEqual(['s-1', 's-2']);
  });

  it('the same holding in two parts is refused as a repeated holding', async () => {
    const r = run({ funds: li('s-1', 'demat_share', 1000) });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
  });

  const bad: [string, Partial<ProviderAdapter>][] = [
    ['no parts', { sections: { holdings: [] } }],
    ['a repeated part', { sections: { holdings: ['stocks', 'stocks'] } }],
    ['a part name that is not a plain word', { sections: { holdings: ['Stocks page'] } }],
    ['too many parts', { sections: { holdings: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] } }],
    ['a pager for the same target', { pagers: { holdings: { position: () => null, next: () => null } } }],
    ['a detail reader for the same target', { detailReaders: { holdings: { list: () => [], open: () => null, read: () => ({ maturityDate: '' }), holdings: () => [] } } }],
  ];
  for (const [name, change] of bad) {
    it(`${name} is refused before anything is tapped on a logged-in page`, async () => {
      const r = run({}, { ...base, ...change });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.host.clicks()).toEqual(['#go']);
      expect(r.sink.saves).toEqual([]);
    });
  }
});

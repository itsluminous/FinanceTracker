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
const PARTS = ['stocks', 'funds', 'gold'];
const page = (body: string, links: readonly string[] = PARTS) =>
  `<!doctype html><html><body><nav id="main">${links.map((l) => `<a id="to-${l}">${l}</a>`).join('')}</nav>${body}</body></html>`;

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
    if (!part || !PARTS.includes(part)) return { type: 'blocked', reason: 'unknown_page' };
    if (p.doc.querySelector(`ul#${part}`)) return { type: 'ready' };
    return p.doc.querySelector(`a#to-${part}`) ? { type: 'click', selector: `a#to-${part}`, label: 'Part' } : { type: 'blocked', reason: 'unknown_page' };
  },
  recoverUrl: () => null,
  loginForm: () => ({ username: '#user', password: '#pass', submit: '#go' }),
  otpForm: () => null,
  captchaForm: () => null,
  extractHoldings: (p, target) => (target.section && PARTS.includes(target.section) ? rowsOf(p, target.section) : [UNREADABLE]),
};

const li = (ref: string, kind: string, paise: number) => `<li data-ref="${ref}" data-kind="${kind}" data-paise="${paise}"></li>`;
const STOCKS = li('s-1', 'demat_share', 1000) + li('s-2', 'demat_share', 2500);
const FUNDS = li('f-1', 'fund_equity', 4000);

interface Opts {
  stocks?: string;
  funds?: string;
  gold?: string;
  /** The funds link is missing from every page: the second part cannot be reached. */
  noFundsLink?: boolean;
  /** The funds link lands on the sign-in page: the session ended between the parts. */
  fundsToLogin?: boolean;
}

function host(clock: FakeClock, o: Opts = {}): FakeHost {
  const links = o.noFundsLink ? PARTS.filter((x) => x !== 'funds') : PARTS;
  const body: Record<string, string> = { stocks: o.stocks ?? STOCKS, funds: o.funds ?? FUNDS, gold: o.gold ?? '' };
  const nav: Record<string, { goto: string }> = {};
  for (const l of links) nav[`a#to-${l}`] = { goto: l === 'funds' && o.fundsToLogin ? `${B}/login` : `${B}/app/${l}` };
  const pages: Record<string, { html: string }> = {
    [`${B}/login`]: { html: '<!doctype html><html><body><form id="login-form"><input id="user"><input id="pass"><button id="go">Go</button></form></body></html>' },
    [`${B}/app/home`]: { html: page('', links) },
  };
  const clicks: Record<string, Record<string, { goto: string }>> = { [`${B}/login`]: { '#go': { goto: `${B}/app/home` } }, [`${B}/app/home`]: nav };
  for (const part of PARTS) {
    pages[`${B}/app/${part}`] = { html: page(`<ul class="list" id="${part}">${body[part]}</ul>`, links) };
    clicks[`${B}/app/${part}`] = nav;
  }
  return new FakeHost({ clock, pages, clicks, secrets: fixedSecrets({ 's-1': { username: SENTINEL.username, password: SENTINEL.password } }) });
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
    expect(r.host.clicks()).toEqual(['#go', 'a#to-stocks', 'a#to-funds']);
    expect(r.sink.saves).toEqual([]);
  });

  it('the first part unreadable stops before the second is opened', async () => {
    const r = run({ stocks: li('s-1', 'other', 1) });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.host.clicks()).toEqual(['#go', 'a#to-stocks']);
    expect(r.sink.saves).toEqual([]);
  });

  it('an empty part is saved as part of the read with the other parts (the sink then closes that part\'s earlier positions)', async () => {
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

  it('a part that cannot be reached after another was read saves nothing', async () => {
    const r = run({ noFundsLink: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.host.clicks()).toEqual(['#go', 'a#to-stocks']);
    expect(r.sink.saves).toEqual([]);
  });

  it('a session that ends between two parts saves nothing', async () => {
    const r = run({ fundsToLogin: true });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(session_lost)']);
    expect(r.host.clicks()).toEqual(['#go', 'a#to-stocks', 'a#to-funds']);
    expect(r.sink.saves).toEqual([]);
  });

  const rows = (prefix: string, kind: string, n: number) => Array.from({ length: n }, (_, i) => li(`${prefix}-${i}`, kind, 100 + i)).join('');

  it('a part of more than 50 holdings is refused as one list would be', async () => {
    const r = run({ stocks: rows('s', 'demat_share', 51) });
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
  });

  it('parts of up to 50 each save together up to 100 holdings, and more in all is refused', async () => {
    const three: ProviderAdapter = { ...base, sections: { holdings: ['stocks', 'funds', 'gold'] } };
    const ok = run({ stocks: rows('s', 'demat_share', 50), funds: rows('f', 'fund_equity', 50) }, three);
    expect(stepCodes(await ok.run())).toEqual(['login=done', 'read:holdings=done']);
    expect(ok.sink.saves[0].holdings).toHaveLength(100);
    const over = run({ stocks: rows('s', 'demat_share', 50), funds: rows('f', 'fund_equity', 50), gold: rows('g', 'fund_equity', 1) }, three);
    expect(stepCodes(await over.run())).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(over.sink.saves).toEqual([]);
  });

  const bad: [string, Partial<ProviderAdapter>][] = [
    ['no parts', { sections: { holdings: [] } }],
    ['a repeated part', { sections: { holdings: ['stocks', 'stocks'] } }],
    ['a part name that is not a plain word', { sections: { holdings: ['Stocks page'] } }],
    ['a part name that is not text', { sections: { holdings: [7 as unknown as string] } }],
    ['parts that are not a list', { sections: { holdings: 'stocks' as unknown as string[] } }],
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

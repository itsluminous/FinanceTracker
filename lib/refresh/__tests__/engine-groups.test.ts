/**
 * Engine: a list of groups, each read on its own page (MF Central's fund houses):
 * ProviderAdapter.groupReaders. The provider is a made-up one defined here, with no sections, so
 * the engine's own checks are what refuse. Nothing contacts a real site. Made-up values only.
 */
import type { ProviderAdapter, ParsedPage } from '../adapter';
import type { FakeClock } from '../clock';
import type { Classification, LoginTarget } from '../types';
import { kindLabel } from '../holdings';
import { adapterRig } from '../testing/adapter-rig';
import { FakeHost, fixedSecrets, type Transition } from '../testing/fake-host';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import { SENTINEL } from '../testing/scenario';

blockNetwork();

const B = 'https://groups.example';
const page = (body: string) => `<!doctype html><html><body>${body}</body></html>`;

const groupAdapter: ProviderAdapter = {
  provider: 'groups',
  pathWords: [],
  actionLabels: [],
  displayName: 'Group House',
  origins: [B],
  loginUrl: `${B}/login`,
  layouts: ['desktop'],
  views: ['login', 'home', 'accounts', 'detail', 'security_prompt', 'unknown'],
  maxLoginMode: 'auto',
  targets: ['holdings'],
  blockers: [],
  classify(p: ParsedPage): Classification {
    const d = p.doc;
    const view = d.querySelector('#login-form') ? 'login' : d.querySelector('#group') ? 'detail' : d.querySelector('table#list') ? 'accounts' : d.querySelector('nav#main') ? 'home' : 'unknown';
    return { view, layout: 'desktop' };
  },
  urlState: (url) => (new URL(url).pathname.startsWith('/app/') ? 'post_login' : 'pre_login'),
  next(goal, p, c) {
    if (c.view === 'login') return { type: 'needs_user', kind: 'login' };
    if (c.view === 'unknown') return { type: 'blocked', reason: 'unknown_page' };
    if (goal.kind === 'login') return { type: 'ready' };
    const group = goal.kind === 'read' ? goal.target.group : undefined;
    if (c.view === 'home') return { type: 'click', selector: 'a#list', label: 'List' };
    if (c.view === 'detail') return p.doc.querySelector('#group')?.getAttribute('data-ref') === group ? { type: 'ready' } : { type: 'click', selector: '#back', label: 'Back' };
    if (group === undefined) return { type: 'ready' };
    return p.doc.querySelectorAll(`a[data-open="${group}"]`).length === 1 ? { type: 'click', selector: `a[data-open="${group}"]`, label: 'Open a group' } : { type: 'blocked', reason: 'unknown_page' };
  },
  recoverUrl: () => `${B}/app/home`,
  loginForm: () => ({ username: '#user', password: '#pass', submit: '#go' }),
  otpForm: () => null,
  captchaForm: () => null,
  extractHoldings: (p) =>
    Array.from(p.doc.querySelectorAll('#group tr.h')).map((r) => ({
      ref: r.getAttribute('data-ref') ?? '',
      kind: 'fund_equity' as const,
      label: kindLabel('fund_equity'),
      valuePaise: Number(r.getAttribute('data-amt')),
    })),
  groupReaders: {
    holdings: {
      list: (p) => Array.from(p.doc.querySelectorAll('table#list tr.g')).map((r) => ({ ref: r.getAttribute('data-ref') ?? '', valuePaise: Number(r.getAttribute('data-amt')) })),
    },
  },
};

interface Group {
  ref: string;
  /** What the list shows for the group, in paise. Defaults to the sum of its holdings. */
  shown?: number;
  holdings: Array<{ ref: string; amt: number }>;
  /** The group's link opens the page of the group at this position instead of its own. */
  opens?: number;
}

/** Each group's page is keyed by its position, so a list with two rows of one ref still builds. */
function groupHost(clock: FakeClock, groups: Group[]): FakeHost {
  const rows = groups
    .map((g, i) => `<tr class="g" data-ref="${g.ref}" data-amt="${g.shown ?? g.holdings.reduce((t, h) => t + h.amt, 0)}"><td><a id="g-${i}" data-open="${g.ref}">open</a></td></tr>`)
    .join('');
  const pages: Record<string, { html: string }> = {
    [`${B}/login`]: { html: page('<form id="login-form"><input id="user"><input id="pass"><button id="go">Go</button></form>') },
    [`${B}/app/home`]: { html: page('<nav id="main"><a id="list">List</a></nav>') },
    [`${B}/app/list`]: { html: page(`<table id="list">${rows}</table>`) },
  };
  const listClicks: Record<string, Transition> = {};
  const clicks: Record<string, Record<string, Transition>> = {
    [`${B}/login`]: { '#go': { goto: `${B}/app/home` } },
    [`${B}/app/home`]: { 'a#list': { goto: `${B}/app/list` } },
    [`${B}/app/list`]: listClicks,
  };
  groups.forEach((g, i) => {
    const held = g.holdings.map((h) => `<tr class="h" data-ref="${h.ref}" data-amt="${h.amt}"></tr>`).join('');
    pages[`${B}/app/g/${i}`] = { html: page(`<div id="group" data-ref="${g.ref}"><table>${held}</table><a id="back">Back</a></div>`) };
    clicks[`${B}/app/g/${i}`] = { '#back': { goto: `${B}/app/list` } };
    listClicks[`a[data-open="${g.ref}"]`] ??= { goto: `${B}/app/g/${g.opens ?? i}` };
  });
  return new FakeHost({ clock, pages, clicks, secrets: fixedSecrets({ 'g-1': { username: SENTINEL.username, password: SENTINEL.password } }) });
}

const login = (): LoginTarget => ({ id: 'g-1', provider: 'groups', label: 'Groups', loginMode: 'auto', memberId: 'member-1' });
const run = (groups: Group[]) => adapterRig({ adapter: groupAdapter, host: (c) => groupHost(c, groups), logins: [login()] });

const TWO: Group[] = [
  { ref: 'ga', holdings: [{ ref: 'a1', amt: 100_00 }, { ref: 'a2', amt: 250_50 }] },
  { ref: 'gb', holdings: [{ ref: 'b1', amt: 75_25 }] },
];
const many = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ ref: `${prefix}${i}`, amt: 1_00 }));

describe('RefreshEngine: one page per group', () => {
  it('opens each group in turn, goes back between them, and saves every holding as one read', async () => {
    const r = run(TWO);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
    expect(r.host.clicks()).toEqual(['#go', 'a#list', 'a[data-open="ga"]', '#back', 'a[data-open="gb"]']);
    expect(r.sink.saves).toHaveLength(1);
    expect(r.sink.saves[0].holdings.map((h) => h.ref)).toEqual(['a1', 'a2', 'b1']);
  });

  it('accepts a group off by exactly a paisa per holding', async () => {
    const r = run([{ ...TWO[0], shown: 350_50 + 2 }, TWO[1]]);
    expect(stepCodes(await r.run())).toEqual(['login=done', 'read:holdings=done']);
  });

  it('accepts a group shown at 0 that holds nothing, and saves the others', async () => {
    const r = run([TWO[0], { ref: 'gz', shown: 0, holdings: [] }, TWO[1]]);
    expect(stepCodes(await r.run())).toEqual(['login=done', 'read:holdings=done']);
    expect(r.sink.saves[0].holdings.map((h) => h.ref)).toEqual(['a1', 'a2', 'b1']);
  });

  const refused: [string, Group[], number][] = [
    ['an empty list', [], 0],
    ['more than 50 groups', many(51, 'g').map((h) => ({ ref: h.ref, holdings: [{ ref: `x${h.ref}`, amt: 1_00 }] })), 0],
    ['a group key that is not a short plain key', [{ ref: 'g a', holdings: [{ ref: 'a1', amt: 1_00 }] }], 0],
    ['a group key longer than 16 characters', [{ ref: 'g'.repeat(17), holdings: [{ ref: 'a1', amt: 1_00 }] }], 0],
    ['a group value below 0', [{ ref: 'ga', shown: -1, holdings: [{ ref: 'a1', amt: 1_00 }] }], 0],
    ['a group value that is not whole paise', [{ ref: 'ga', shown: 1.5, holdings: [{ ref: 'a1', amt: 1_00 }] }], 0],
    ['two groups with one key', [TWO[0], { ...TWO[1], ref: 'ga' }], 0],
    ['a group off by more than a paisa per holding', [{ ...TWO[0], shown: 350_50 + 3 }, TWO[1]], 1],
    ['more than 50 holdings over the groups', [{ ref: 'ga', holdings: many(26, 'a') }, { ref: 'gb', holdings: many(26, 'b') }], 2],
    ['a group link that opens another group\'s page', [TWO[0], { ...TWO[1], opens: 0 }], 3],
    ['one holding in two groups', [TWO[0], { ref: 'gb', holdings: [{ ref: 'a1', amt: 100_00 }] }], 2],
    ['a group shown above 0 that holds nothing', [TWO[0], { ref: 'gz', shown: 1, holdings: [] }], 2],
  ];
  it.each(refused)('refuses the whole read on %s, and opens no group after the refusal', async (_why, groups, opened) => {
    const r = run(groups);
    const summary = await r.run();
    expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
    expect(r.sink.saves).toEqual([]);
    expect(r.host.clicks().filter((c) => c.startsWith('a[data-open='))).toHaveLength(opened);
  });
});

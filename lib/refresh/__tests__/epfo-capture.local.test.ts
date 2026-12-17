/**
 * EPFO's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from EPFO_CAPTURE_DIR, laid out as real/<file>.html and
 * real.json, for example:
 *
 *   EPFO_CAPTURE_DIR=~/repo/pf-fixtures-capture/epfo npx vitest run lib/refresh/__tests__/epfo-capture.local.test.ts
 *
 * Unset, everything here is skipped. It checks on the real pages what the committed tests checked on
 * them while they were in git: each page through the fixture harness, and each engine test that ran
 * on a real page. Failures name the file and the check only, never page text, and nothing here
 * writes a file.
 */
import * as fs from 'fs';
import * as path from 'path';
import { epfoAdapter, readMemberBalances } from '../adapters/epfo';
import { adapterRig, fills } from '../testing/adapter-rig';
import { EPFO, epfoHost, epfoLogin, epfoPages, epfoPerson, SEL, type EpfoPages, type EpfoScenario } from '../testing/epfo-scenario';
import { checkFixture, parsePage, type FixtureEntry } from '../testing/fixture-harness';
import { describeLocalCapture, htmlFiles } from '../testing/local-capture';
import { blockNetwork } from '../testing/network-guard';
import { stepCodes } from '../testing/rig';
import type { HoldingRead } from '../types';

blockNetwork();

const SITE = 'https://passbook.epfindia.gov.in/MemberPassBook';
/** What the reader returns when it refuses a page (the amount is NaN, null in JSON). */
const UNREADABLE: HoldingRead[] = [{ ref: 'mid-unreadable', kind: 'epf_account', label: 'EPF account', valuePaise: NaN }];

/** Each real page as expected.json listed it while the pages were in git. */
const PAGES: FixtureEntry[] = [
  { file: 'real/passbook-login.html', url: `${SITE}/login`, view: 'login', layout: 'desktop', title: 'EPFO | Member Passbook' },
  { file: 'real/passbook-login-otp.html', url: `${SITE}/login?fx=otp`, view: 'otp', layout: 'desktop', title: 'EPFO | Member Passbook' },
  { file: 'real/passbook-home.html', url: `${SITE}/home?token=SCRUBBED`, view: 'accounts', layout: 'desktop', title: 'EPFO | Member Passbook | Home', holdings: { holdings: UNREADABLE } },
  { file: 'real/mobile-passbook-home.html', url: `${SITE}/home?token=SCRUBBED&fx=mobile`, view: 'accounts', layout: 'desktop', title: 'EPFO | Member Passbook | Home', holdings: { holdings: UNREADABLE } },
  { file: 'real/passbook-view-member1.html', url: `${SITE}/passbook?token=SCRUBBED`, view: 'home', layout: 'desktop', title: 'EPFO | Member Passbook | Passbook', holdings: { holdings: UNREADABLE } },
  { file: 'real/mobile-passbook-view-member1.html', url: `${SITE}/passbook?token=SCRUBBED&fx=mobile`, view: 'home', layout: 'desktop', title: 'EPFO | Member Passbook | Passbook' },
  { file: 'real/passbook-service-history.html', url: `${SITE}/service-history?token=SCRUBBED`, view: 'home', layout: 'desktop', title: 'EPFO | Member Passbook | Service History' },
  { file: 'real/passbook-logged-out.html', url: `${SITE}/login?fx=logged-out`, view: 'login', layout: 'desktop', title: 'EPFO | Member Passbook' },
  { file: 'real/passbook-back-after-logout.html', url: `${SITE}/login?error=SCRUBBED`, view: 'login', layout: 'desktop', title: 'EPFO | Member Passbook' },
];

/** What the committed home (desktop/home.html, made-up values) reads as. */
const HOLDINGS = [
  { ref: 'mid-1234', kind: 'epf_account', label: 'EPF account', valuePaise: 45231000 },
  { ref: 'mid-5678', kind: 'epf_account', label: 'EPF account', valuePaise: 10500000 },
  { ref: 'mid-9012', kind: 'epf_account', label: 'EPF account', valuePaise: 0 },
  { ref: 'mid-3456', kind: 'epf_account', label: 'EPF account', valuePaise: 0 },
  { ref: 'mid-7890', kind: 'epf_account', label: 'EPF account', valuePaise: 0 },
  { ref: 'mid-2345', kind: 'epf_account', label: 'EPF account', valuePaise: 0 },
];

/** Digits 1 to 9 in page text: a scrubbed page shows every number as zeros. */
function textHasDigits(html: string): boolean {
  const doc = new DOMParser().parseFromString(html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ''), 'text/html');
  return /[1-9]/.test(doc.body?.textContent ?? '');
}

describeLocalCapture('EPFO_CAPTURE_DIR', 'EPFO real pages (local capture)', (dir) => {
  const html = (file: string) => fs.readFileSync(path.join(dir, file), 'utf8');
  const page = (file: string) => {
    const f = PAGES.find((x) => x.file === file)!;
    return parsePage(f.url, html(f.file), f.title);
  };
  // The capture's scrubber masked the Home nav link's data-name ("home"); put it back, in memory
  // only, so the header's Home link is there to click.
  const passbook = () => html('real/passbook-view-member1.html').replace('data-name="SCRUBBED"', 'data-name="home"');

  /** The real pages a session shows. The home is the real one (every balance 0) or a committed made-up one. */
  const realPages = (sc: EpfoScenario & { realHome?: boolean }): EpfoPages => ({
    login: html('real/passbook-login.html'),
    home: sc.realHome ? html('real/passbook-home.html') : epfoPages(sc).home,
    passbook: passbook(),
    loggedOut: html('real/passbook-logged-out.html'),
    expired: html('real/passbook-back-after-logout.html'),
  });
  const rig = (sc: EpfoScenario & { realHome?: boolean } = {}, person = true) => {
    const r = adapterRig({ adapter: epfoAdapter, host: (c) => epfoHost(c, sc, realPages(sc)), logins: [epfoLogin()] });
    if (person) epfoPerson(r.clock, r.host, sc);
    return r;
  };

  it('holds every page this test knows, and no other', () => {
    const known = PAGES.map((p) => p.file).sort();
    expect(htmlFiles(dir)).toEqual(known);
    const listed = (JSON.parse(fs.readFileSync(path.join(dir, 'real.json'), 'utf8')) as { pages: { file: string }[] }).pages.map((p) => p.file);
    expect(listed.sort()).toEqual(known);
  });

  for (const f of PAGES) {
    it(`${f.file} shows no digit 1 to 9 in its text`, () => {
      expect(textHasDigits(html(f.file))).toBe(false);
    });

    it(`${f.file} reads as ${f.view}/${f.layout}`, () => {
      // Only the name of each check that failed: the harness's own messages quote what was read.
      expect(checkFixture(epfoAdapter, { ...f, html: html(f.file) }).map((problem) => problem.split(/[ :]/)[0])).toEqual([]);
    });
  }

  describe('through the engine (user_types)', () => {
    it('the person signs in on the real login page; the app fills nothing, reads the home and logs out', async () => {
      const r = rig();
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
      expect(r.sink.saves).toEqual([
        { runId: summary.runId, recordDate: '2026-12-05', loginId: 'epfo-1', memberId: 'member-1', provider: 'epfo', target: 'holdings', holdings: HOLDINGS },
      ]);
      expect(fills(r.host)).toEqual([]);
      expect(r.prompter.requests).toEqual([]);
      expect(r.host.clicks()).toEqual([SEL.logout]);
      const firstSnap = r.host.log.find((a) => a.op === 'snapshot') as { url: string };
      expect(firstSnap.url).toBe(EPFO.home);
      expect(r.host.log.filter((a) => a.op === 'navigate').map((a) => (a as { url: string }).url)).toEqual([EPFO.login]);
    });

    it('a sign-in that lands on the real passbook page: the app clicks the header\'s Home once, then reads', async () => {
      const r = rig({ landing: 'passbook' });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=done']);
      expect(r.sink.saves[0].holdings).toEqual(HOLDINGS);
      expect(r.host.clicks()).toEqual([SEL.homeLink, SEL.logout]);
    });

    it('the person never signs in: login_timeout; nothing filled, clicked or read', async () => {
      const r = rig({}, false);
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=failed(login_timeout)', 'read:holdings=skipped(login_failed)']);
      expect(fills(r.host)).toEqual([]);
      expect(r.host.clicks()).toEqual([]);
      expect(r.host.log.some((a) => a.op === 'snapshot')).toBe(false);
    });

    it('a session still open (the login page goes straight to home): session_open, nothing read', async () => {
      const r = rig({ sessionOpen: true }, false);
      const summary = await r.run();
      expect(stepCodes(summary)[0]).toBe('login=failed(session_open)');
      expect(r.sink.saves.length).toBe(0);
    });

    it('refuses the whole read on the real home, whose balances read 0: layout_changed, nothing saved', async () => {
      const r = rig({ realHome: true });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves.length).toBe(0);
    });

    it.each([
      ['member balances that do not add up to the total', 'home-mismatch.html'],
      ['a total of 0', 'home-zero.html'],
      ['an amount that does not read', 'home-bad-amount.html'],
    ])('after the real login page, refuses the whole read on %s', async (_name, home) => {
      const r = rig({ home });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(r.sink.saves.length).toBe(0);
    });

    it('after the real login page, a dialog on the home stops the read and a password prompt is a security prompt', async () => {
      const dialog = rig({ home: 'home-dialog.html' });
      expect(stepCodes(await dialog.run())).toEqual(['login=done', 'read:holdings=failed(layout_changed)']);
      expect(dialog.sink.saves.length).toBe(0);
      expect(dialog.host.clicks()).toEqual([]);
      const prompt = rig({ home: 'security-prompt.html' });
      expect(stepCodes(await prompt.run())).toEqual(['login=failed(security_prompt)', 'read:holdings=skipped(security_prompt)']);
      expect(prompt.sink.saves.length).toBe(0);
      expect(prompt.host.clicks()).toEqual([]);
    });

    it('a session EPFO ended (Home lands on the real /login?error= page): session_lost, nothing saved', async () => {
      const r = rig({ landing: 'passbook', session: 'expired' });
      const summary = await r.run();
      expect(stepCodes(summary)).toEqual(['login=done', 'read:holdings=failed(session_lost)']);
      expect(r.sink.saves.length).toBe(0);
    });
  });

  describe('adapter details', () => {
    it('describes the real login form (never filled in user_types) and no OTP field', () => {
      const p = page('real/passbook-login.html');
      const c = epfoAdapter.classify(p);
      expect(epfoAdapter.loginForm(p, c)).toEqual({ username: SEL.username, password: SEL.password, submit: SEL.loginSubmit, captcha: { input: SEL.captchaInput, image: SEL.captchaImage } });
      const otp = page('real/passbook-login-otp.html');
      expect(epfoAdapter.otpForm(otp, epfoAdapter.classify(otp))).toBeNull();
    });

    it('logs out from the real passbook page, and not from the real login page', () => {
      const at = (file: string) => {
        const p = page(file);
        return epfoAdapter.logout!(p, epfoAdapter.classify(p));
      };
      expect(at('real/passbook-view-member1.html')).toEqual({ type: 'click', selector: SEL.logout, label: 'Logout' });
      expect(at('real/passbook-login.html')).toBeNull();
    });

    it('the scrubbed passbook page has its Home link once the data-name is put back', () => {
      const count = (h: string) => parsePage(EPFO.passbook, h).doc.querySelectorAll(SEL.homeLink).length;
      expect(count(html('real/passbook-view-member1.html'))).toBe(0);
      expect(count(passbook())).toBe(1);
    });

    it('reads the real home\'s structure: six member rows, each with one ID and one balance', () => {
      // The real page's member IDs and balances read as zeros; a copy in memory with made-up digits
      // shows the selectors find every row on EPFO's real markup.
      expect(readMemberBalances(page('real/passbook-home.html').doc) === null).toBe(true);
      let n = 0;
      const made = html('real/passbook-home.html')
        .replace(/(<span name="mid-mid"[^>]*>\s*)AAAAA0{17}/g, (_m, head: string) => `${head}ZZABC${String(++n).padStart(17, '0')}`)
        .replace(/(<span id="bal-SCRUBBED01"[^>]*>)[^<]*/, '$11,00,000')
        .replace(/(id="bal-total2">)[^<]*/, '$11,00,000');
      const want = [{ digits: '00000000000000001', rupees: 100000 }, ...[2, 3, 4, 5, 6].map((i) => ({ digits: String(i).padStart(17, '0'), rupees: 0 }))];
      // Compared as one yes or no, so a failure prints nothing the page holds.
      expect(JSON.stringify(readMemberBalances(parsePage(EPFO.home, made).doc)) === JSON.stringify(want)).toBe(true);
    });

    it('the real passbook page\'s hidden Bootstrap modals (aria-hidden) block no action', () => {
      const doc = page('real/passbook-view-member1.html').doc;
      expect(epfoAdapter.blockers.some((b) => doc.querySelector(b) !== null)).toBe(false);
    });
  });
});

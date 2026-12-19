/**
 * The Tata AIA Life reader's own rules, on its hand-written pages (made-up values only): the
 * record date it needs, the card shape it accepts, and the popups it never answers.
 */
import * as fs from 'fs';
import * as path from 'path';
import { cardHolding, readCard, tataAiaAdapter as a, TATA_AIA_SEL as SEL, TATA_AIA_UNREADABLE } from '../adapters/tata-aia';
import { parsePage } from '../testing/fixture-harness';
import { blockNetwork } from '../testing/network-guard';

blockNetwork();

const D = 'https://myinsurance.tataaia.com/portfolio/policy/dashboard';
const at = (file: string, url = D) => parsePage(url, fs.readFileSync(path.join(__dirname, '../__fixtures__/tata-aia/mobile', file), 'utf8'));
const firstCard = (file = 'dashboard.html') => readCard(at(file).doc.querySelector(SEL.card)!)!;

describe('Tata AIA Life reader', () => {
  it('refuses a read without a record date, or with one that is not a day', () => {
    const p = at('dashboard.html');
    expect(a.extractHoldings(p, { kind: 'holdings' })).toEqual([TATA_AIA_UNREADABLE]);
    expect(a.extractHoldings(p, { kind: 'holdings', recordDate: '05-12-2026' })).toEqual([TATA_AIA_UNREADABLE]);
    expect(a.extractHoldings(p, { kind: 'holdings', recordDate: '2026-12-05' })).toHaveLength(2);
  });

  it('values a policy on the record date: one more premium counted once its due date is reached', () => {
    const c = firstCard();
    expect(cardHolding(c, '2027-03-14').units).toBe(8);
    // From the due date on, once the page shows the next date after it, that premium counts.
    expect(cardHolding({ ...c, fields: { ...c.fields, 'Next Premium Due Date': '15-03-2028' } }, '2027-03-15').units).toBe(9);
  });

  it('reads only the policy number shape seen in the capture and the SAVING badge', () => {
    const c = firstCard();
    for (const policyNo of ['0000000042', 'C00042', 'C000000042 ', 'c000000042']) expect(cardHolding({ ...c, policyNo }, '2026-12-05')).toBe(TATA_AIA_UNREADABLE);
    expect(cardHolding({ ...c, type: 'TERM' }, '2026-12-05')).toBe(TATA_AIA_UNREADABLE);
  });

  it('refuses a premium, date or term in any other form', () => {
    const c = firstCard();
    const bad: [string, string][] = [
      ['Premium Amount', '1,234.50'],
      ['Premium Amount', '\u20b91,234'],
      ['Policy Issue Date', '15/03/2019'],
      ['Next Premium Due Date', '2027-03-15'],
      ['Maturity Date', ''],
      ['Premium Paying Term', '10'],
      ['Policy Term', '15 Months'],
      ['Life Cover', ''],
    ];
    for (const [k, v] of bad) expect(cardHolding({ ...c, fields: { ...c.fields, [k]: v } }, '2026-12-05')).toBe(TATA_AIA_UNREADABLE);
  });

  it('waits for the cards on a dashboard still loading, and never acts under a popup', () => {
    const read = { kind: 'read', target: { kind: 'holdings' } } as const;
    const loading = at('dashboard-loading.html');
    expect(a.next(read, loading, a.classify(loading))).toMatchObject({ type: 'waitFor' });
    const kyc = at('dashboard-kyc.html');
    expect(a.next(read, kyc, a.classify(kyc))).toEqual({ type: 'blocked', reason: 'unknown_page' });
    expect(a.logout?.(kyc, a.classify(kyc))).toBeNull();
    expect(a.blockers).toContain(SEL.modal);
  });

  it('a signed-in dashboard ends the login even under the KYC popup', () => {
    const kyc = at('dashboard-kyc.html');
    expect(a.next({ kind: 'login' }, kyc, a.classify(kyc))).toEqual({ type: 'ready' });
  });

  it('never fills the login: the person types the login name, the date of birth and the OTP', () => {
    expect(a.maxLoginMode).toBe('user_types');
    expect(a.otpForm(at('otp.html', 'https://myinsurance.tataaia.com/portfolio/login'), { view: 'login', layout: 'mobile' })).toBeNull();
    expect(JSON.stringify(a.loginForm(at('login.html', 'https://myinsurance.tataaia.com/portfolio/login'), { view: 'login', layout: 'mobile' }))).not.toContain('dob');
  });

  it('knows only its own origin and paths', () => {
    expect(a.urlState('https://myinsurance.tataaia.com/portfolio/policy/dashboard')).toBe('post_login');
    expect(a.urlState('https://myinsurance.tataaia.com/portfolio/login')).toBe('pre_login');
    expect(a.urlState('https://myinsurance.tataaia.com/portfolio/policy/details/C000000042')).toBe('unknown');
    expect(a.urlState('http://myinsurance.tataaia.com/portfolio/policy/dashboard')).toBe('unknown');
    expect(a.urlState('https://servicesplatform.tataaia.com/portfolio/policy/dashboard')).toBe('unknown');
  });
});

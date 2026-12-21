/**
 * The Tata AIA Life reader's own rules, on its hand-written pages (made-up values only): the
 * record date it needs, the card shape it accepts, and the popups it never answers.
 */
import * as fs from 'fs';
import * as path from 'path';
import { cardHolding, kycPopup, ONE_POPUP_BLOCKERS, readCard, tataAiaAdapter as a, TATA_AIA_SEL as SEL, TATA_AIA_UNREADABLE } from '../adapters/tata-aia';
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
      ['Next Premium Due Date', ''],
      ['Next Premium Due Date', '-'],
      ['Payment Frequency', 'Monthly'],
    ];
    for (const [k, v] of bad) expect(cardHolding({ ...c, fields: { ...c.fields, [k]: v } }, '2026-12-05')).toBe(TATA_AIA_UNREADABLE);
  });

  const read = { kind: 'read', target: { kind: 'holdings' } } as const;

  it('waits for the cards on a dashboard still loading', () => {
    const loading = at('dashboard-loading.html');
    expect(a.next(read, loading, a.classify(loading))).toMatchObject({ type: 'waitFor' });
  });

  it('closes the KYC popup with its close icon only, and reads nothing under it (kupraki, 2026-12-19)', () => {
    const kyc = at('dashboard-kyc.html');
    expect(a.next(read, kyc, a.classify(kyc))).toEqual({ type: 'click', selector: SEL.kycClose, label: 'Close the KYC popup', blockers: expect.arrayContaining(['div.MuiModal-root ~ div.MuiModal-root', 'dialog[open]', '[role="dialog"]', '[aria-modal="true"]']) });
    expect(a.extractHoldings(kyc, { kind: 'holdings', recordDate: '2026-12-05' })).toEqual([TATA_AIA_UNREADABLE]);
    // Shown again after the read, it is closed the same way so the logout can go on.
    expect(a.logout?.(kyc, a.classify(kyc))).toMatchObject({ type: 'click', selector: SEL.kycClose });
    expect(a.blockers).toContain(SEL.modal);
  });

  it('stops on any other popup, or the KYC popup changed in any way', () => {
    for (const f of ['dashboard-kyc-other.html', 'dashboard-kyc-stacked.html']) {
      const other = at(f);
      expect(kycPopup(other.doc)).toBeNull();
      expect(a.next(read, other, a.classify(other))).toEqual({ type: 'blocked', reason: 'unknown_page' });
      expect(a.logout?.(other, a.classify(other))).toBeNull();
    }
    const base = fs.readFileSync(path.join(__dirname, '../__fixtures__/tata-aia/mobile/dashboard-kyc.html'), 'utf8');
    const changed = [
      base.replace('Verify Your KYC Details', 'Update Your KYC Details'),
      base.replace('I confirm that above KYC details are correct', 'I agree to the new terms'),
      base.replace('>Submit<', '>Pay now<'),
      base.replace('Edit Details</p>', 'Edit Details</p><a href="/x">Update</a>'),
      base.replace('Edit Details</p>', 'Edit Details</p><input type="text">'),
      base.replace('Edit Details</p>', 'Edit Details</p><p class="cursor-pointer">Pay Premium</p>'),
      base.replace('alt="close"', 'alt="plus"'),
      // A new line of words, or a new icon.
      base.replace('Edit Details</p>', 'Edit Details</p><p>Closing this confirms your details</p>'),
      base.replace('Edit Details</p>', 'Edit Details</p><img class="cursor-pointer" alt="" src="/x.svg">'),
      base.replace('<p>PAN Details</p>', '<p>Nominee</p>'),
      // A line written beside a child element, which adds no leaf element.
      base.replace('<p>Verify Your KYC Details</p>', '<p>Verify Your KYC Details</p><div>Closing this confirms your details<br></div>'),
      // A second popup alongside it.
      base.replace('</body>', '<dialog open><p>Renew now</p></dialog></body>'),
    ];
    for (const html of changed) {
      expect(base).not.toBe(html);
      const p = parsePage(D, html);
      expect(kycPopup(p.doc)).toBeNull();
      expect(a.next(read, p, a.classify(p))).toEqual({ type: 'blocked', reason: 'unknown_page' });
    }
    expect(kycPopup(parsePage(D, base).doc)).not.toBeNull();
  });

  it("the taps' own blockers match nothing on the popup they answer, and a second popup at tap time", () => {
    const none = (doc: Document) => ONE_POPUP_BLOCKERS.filter((b) => doc.querySelector(b));
    expect(none(at('dashboard-kyc.html').doc)).toEqual([]);
    expect(none(at('logout-confirm.html').doc)).toEqual([]);
    expect(none(at('dashboard-kyc-stacked.html').doc)).not.toEqual([]);
    const base = fs.readFileSync(path.join(__dirname, '../__fixtures__/tata-aia/mobile/dashboard-kyc.html'), 'utf8');
    expect(none(parsePage(D, base.replace('</body>', '<dialog open><p>Renew now</p></dialog></body>')).doc)).not.toEqual([]);
    expect(none(parsePage(D, base.replace('</body>', '<div role="presentation" class="MuiModal-root"><p>Pay</p></div></body>')).doc)).not.toEqual([]);
  });

  it('a signed-in dashboard ends the login even under the KYC popup', () => {
    const kyc = at('dashboard-kyc.html');
    expect(a.next({ kind: 'login' }, kyc, a.classify(kyc))).toEqual({ type: 'ready' });
  });

  it('fills the login name and the date of birth, and types the OTP in its six boxes (auto)', () => {
    const LOGIN = 'https://myinsurance.tataaia.com/portfolio/login';
    expect(a.maxLoginMode).toBe('auto');
    const login = at('login.html', LOGIN);
    expect(a.loginForm(login, { view: 'login', layout: 'mobile' })).toEqual({ username: SEL.username, dateOfBirth: SEL.dateOfBirth, submit: SEL.loginSubmit });
    expect(login.doc.querySelectorAll(SEL.loginSubmit)).toHaveLength(1);
    expect(a.otpForm(login, { view: 'login', layout: 'mobile' })).toBeNull();
    const otp = at('otp.html', LOGIN);
    expect(a.loginForm(otp, { view: 'login', layout: 'mobile' })).toBeNull();
    const form = a.otpForm(otp, { view: 'login', layout: 'mobile' });
    expect(form?.submit).toBe(SEL.otpVerify);
    const all = Array.from(otp.doc.querySelectorAll(SEL.otpBox));
    expect(form?.boxes).toHaveLength(6);
    form?.boxes?.forEach((b, i) => expect(otp.doc.querySelector(b)).toBe(all[i]));
    // While logging in the OTP step is a code; on a read it is the session gone.
    expect(a.next({ kind: 'login', mode: 'auto' }, otp, a.classify(otp))).toEqual({ type: 'needs_user', kind: 'otp' });
    // A refused login says so under the form.
    expect(a.classify(at('login-error.html', LOGIN)).notice).toBe('bad_credentials');
  });

  it('knows only its own origin and paths', () => {
    expect(a.urlState('https://myinsurance.tataaia.com/portfolio/policy/dashboard')).toBe('post_login');
    expect(a.urlState('https://myinsurance.tataaia.com/portfolio/login')).toBe('pre_login');
    expect(a.urlState('https://myinsurance.tataaia.com/portfolio/policy/details/C000000042')).toBe('unknown');
    expect(a.urlState('http://myinsurance.tataaia.com/portfolio/policy/dashboard')).toBe('unknown');
    expect(a.urlState('https://servicesplatform.tataaia.com/portfolio/policy/dashboard')).toBe('unknown');
  });
});

/**
 * Tata AIA Life (myinsurance.tataaia.com): the customer portal of Tata AIA Life Insurance, for
 * kupraki's endowment plans.
 *
 * Everything specific to this insurer lives in this file and in __fixtures__/tata-aia. The value
 * rule (premiums paid so far) is shared and lives in lib/refresh/endowment.ts. The saved pages in
 * __fixtures__/tata-aia are hand-written (make-synthetic.py) in the shape the portal served on
 * 2026-12-19 to the Android WebView's own user agent (kupraki's capture, which stays outside the
 * repository in ~/repo/tataaia-capture). No real page goes into git, not even a scrubbed one
 * (kupraki, 2026-12-17). The real pages are checked only by tataaia-capture.local.test.ts on
 * kupraki's machine, from TATAAIA_CAPTURE_DIR.
 *
 *   /portfolio/login (the mobile number, email or policy number and the date of birth on one form,
 *   then "Login With OTP"; the OTP in six boxes on the same route) --> a form post to
 *   /portfolio/policy/dashboard: "Your Policies", one card per policy. Logout: the menu, Logout,
 *   then Yes --> /portfolio/logout.
 *
 * The portal is one Next.js app. The dashboard is the only page the reader needs: each card shows
 * the policy number, the status, the premium, the payment frequency, the issue date, the next
 * premium due date, the maturity date and the premium paying term. No page shows a count or total
 * of premiums paid, so the value is counted by the rule from the issue date and the next due date.
 *
 * Rules kept here, not in the engine:
 * - user_types only: the person types the mobile number or email, the date of birth and the OTP
 *   on the insurer's own page. The app fills nothing and saves no date of birth.
 * - One holding per policy (kind endowment_policy), its ref the last 4 digits of the policy number.
 * - The issue date is taken as the start of the premium schedule (the capture shows no risk
 *   commencement date). A next due date off that schedule refuses the plan.
 * - A policy whose page shows a frequency or premium change is passed with scheduleChanged, so the
 *   rule refuses it. The capture shows no such history, so the dashboard has nothing to read for it.
 * - A read is saved whole or not at all: one policy in doubt refuses the read with the UNREADABLE
 *   holding below, because the sink closes a policy a read no longer shows.
 * - The reader taps nothing on a signed-in page except the KYC popup's close icon, the menu, Logout
 *   and its Yes. It never opens a card's View Details, Services or Download, Pay Premium, Profile,
 *   Offers or any Update link. A shown popup stops the step (BLOCKERS), with one exception: the
 *   "Verify Your KYC Details" popup the portal shows on every visit to the dashboard is closed with
 *   its close icon (kupraki, decision of 2026-12-19, DECISIONS.md), only when it matches the
 *   capture exactly (kycPopup). Its checkbox, Submit and Edit Details are never touched.
 */
import type { Action, CaptchaForm, CodeForm, Goal, LoginForm, ParsedPage, ProviderAdapter, Stage, UrlState } from '../adapter';
import { isActionable } from '../dom';
import { parseAmount } from '../demat';
import { policyHolding, readWord, type EndowmentFacts, type PolicyState, type PremiumFrequency } from '../endowment';
import { kindLabel, rupeesToPaise } from '../holdings';
import { providerById, type ProviderEntry } from '@/lib/providers/registry';
import type { Classification, HoldingRead, ReadTarget, View } from '../types';

/** The registry's entry: origins, login page and limits come from there. */
export const TATA_AIA_ENTRY: ProviderEntry = (() => {
  const e = providerById('tata_aia');
  if (!e) throw new Error('tata_aia is not in the provider registry');
  return e;
})();

/** A holding the engine refuses (NaN amount): a read with any doubt fails instead of saving part of a list. */
export const TATA_AIA_UNREADABLE: HoldingRead = { ref: 'unreadable', kind: 'endowment_policy', label: kindLabel('endowment_policy'), valuePaise: NaN };

/**
 * Premium frequency words, as readWord (endowment.ts) normalises them. The capture shows
 * "Annually" (card "Payment Frequency", details "Payment Mode"). The other words are the common
 * insurer words, not yet seen on this portal. A word not here refuses the plan.
 */
export const TATA_AIA_FREQUENCY: Readonly<Record<string, PremiumFrequency>> = {
  annually: 'yearly',
  annual: 'yearly',
  yearly: 'yearly',
  'half yearly': 'half_yearly',
  'semi annually': 'half_yearly',
  'semi annual': 'half_yearly',
  quarterly: 'quarterly',
  monthly: 'monthly',
};

/**
 * Policy status words. The capture shows "Active". "Paid up" means premiums stopped with reduced
 * cover, so it is refused. The word for "every premium paid, cover running" is added only once a
 * capture shows it, since a guess there would count a plan as complete.
 */
export const TATA_AIA_STATUS: Readonly<Record<string, PolicyState>> = {
  active: 'premiums_due',
  'in force': 'premiums_due',
  inforce: 'premiums_due',
  lapsed: 'lapsed',
  'paid up': 'paid_up',
  surrendered: 'surrendered',
  matured: 'matured',
};

/** The one type badge a policy may carry: SAVING (both of kupraki's plans). Any other refuses the read. */
const POLICY_TYPES = new Set(['SAVING']);

const ORIGIN = 'https://myinsurance.tataaia.com';
const LOGIN = '/portfolio/login';
const DASHBOARD = '/portfolio/policy/dashboard';
const LOGGED_OUT = '/portfolio/logout';

/** Selectors, all from kupraki's capture (2026-12-19). One place to change when the portal changes its markup. */
const SEL = {
  // Signed out: the login form, and the OTP step on the same route.
  identifier: 'input[name="searchOptionValue"]',
  dob: 'input[name="dob"]',
  otpBox: 'input[type="tel"][inputmode="numeric"]',
  // The dashboard: the heading and its count badge, and one card per policy.
  heading: 'h1.my-policy',
  card: 'div.swiper-slide > div.dashboard-policy-card',
  status: 'h1.policy-status-text',
  fieldLabel: 'h1.dashboard-option-heading',
  value: '.dashboard-option-value',
  badge: 'div.rounded-l-\\[20px\\] > p',
  // The menu, its Logout, and the logout confirmation.
  menu: 'img.cursor-pointer[alt="Menu"]',
  aside: 'aside',
  logout: 'aside div.flex.flex-col.my-\\[16px\\] > div.cursor-pointer',
  logoutYes: 'button.logout-btn-postive',
  modal: 'div.MuiModal-root',
  kycClose: 'div.MuiModal-root img.rotate-45[alt="close"]',
} as const;

/**
 * Sent with every action: the host refuses to act while one of these is drawn. The portal mounts
 * every popup in a MUI modal root, only while it shows (the KYC popup, the logout confirmation).
 */
const BLOCKERS: readonly string[] = [SEL.modal, 'dialog[open]', '[role="dialog"]', '[aria-modal="true"]'];

const SECURITY_TEXT = /too many attempts|attempts? (left|remaining)|account (is )?(locked|blocked|suspended)|unusual activity|suspicious|temporarily blocked/i;

const text = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function pathOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.origin === ORIGIN ? u.pathname.replace(/\/+$/, '') || '/' : null;
  } catch {
    return null;
  }
}

/** The page's text as a person reads it: scripts, styles and templates left out. */
function shownText(doc: Document): string {
  const body = doc.body?.cloneNode(true) as HTMLElement | undefined;
  if (!body) return '';
  for (const el of Array.from(body.querySelectorAll('script, style, noscript, template'))) el.remove();
  return text(body);
}

/** A shown popup. MUI mounts a modal root only while it shows, so any one that is not hidden counts. */
function overlayShown(doc: Document): boolean {
  return Array.from(doc.querySelectorAll(BLOCKERS.join(', '))).some((el) => isActionable(el));
}

/**
 * The KYC popup exactly as captured, or null: the only shown popup on the page, a MUI modal whose
 * own words include the title "Verify Your KYC Details" and "I confirm that above KYC details are
 * correct", with one close icon, one button and it reads "Submit", one "Edit Details", and no
 * link, field or other control. Any other popup, or this one changed in any of those ways, is not
 * it, and stops the read.
 */
export function kycPopup(doc: Document): Element | null {
  const shown = Array.from(doc.querySelectorAll(BLOCKERS.join(', '))).filter((el) => isActionable(el));
  if (shown.length !== 1 || !shown[0].matches(SEL.modal)) return null;
  const m = shown[0];
  const leaves = Array.from(m.querySelectorAll('*')).filter((e) => e.children.length === 0).map((e) => text(e));
  if (leaves.filter((t) => t === 'Verify Your KYC Details').length !== 1) return null;
  if (leaves.filter((t) => t === 'I confirm that above KYC details are correct').length !== 1) return null;
  if (m.querySelectorAll('img.rotate-45[alt="close"]').length !== 1) return null;
  const buttons = m.querySelectorAll('button');
  if (buttons.length !== 1 || text(buttons[0]) !== 'Submit') return null;
  if (m.querySelectorAll('a, input, select, textarea, iframe, form, [role], [contenteditable]').length > 0) return null;
  // Every tappable thing is an icon with no words, or the one "Edit Details".
  const taps = Array.from(m.querySelectorAll('.cursor-pointer, [onclick]'));
  if (!taps.every((e) => (e.tagName === 'IMG' && text(e) === '') || text(e) === 'Edit Details')) return null;
  if (taps.filter((e) => text(e) === 'Edit Details').length !== 1) return null;
  return m;
}

/** The dashboard's own heading, "Your Policies", exactly once. */
function isDashboard(url: string, doc: Document): boolean {
  if (pathOf(url) !== DASHBOARD) return false;
  const h = doc.querySelectorAll(SEL.heading);
  return h.length === 1 && text(h[0]) === 'Your Policies';
}

function classifyView(url: string, doc: Document): View {
  const p = pathOf(url);
  if (p === null) return 'unknown';
  if (p === LOGIN || p === LOGGED_OUT) return SECURITY_TEXT.test(shownText(doc)) ? 'security_prompt' : 'login';
  if (p === DASHBOARD) {
    if (!isDashboard(url, doc)) return 'unknown';
    return doc.querySelectorAll(SEL.card).length > 0 ? 'accounts' : 'home';
  }
  // A policy's details, Profile, Pay Premium, an Update page and anything else: the reader never goes there.
  return 'unknown';
}

/** DD-MM-YYYY as the card shows it, as ISO, or null. */
function isoDate(raw: string): string | null {
  const m = /^([0-9]{2})-([0-9]{2})-([0-9]{4})$/.exec(raw);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

/** "N Years" as a whole number of years, or null. */
function years(raw: string): number | null {
  const m = /^([0-9]{1,3}) Years?$/.exec(raw);
  return m ? Number(m[1]) : null;
}

/** ₹0,00,000.00 as paise, or NaN. */
function amountPaise(raw: string): number {
  return /^\u20b9[0-9,]+\.[0-9]{2}$/.test(raw) ? rupeesToPaise(parseAmount(raw)) : NaN;
}

/** The labels a card must show, each exactly once. Life Cover and Policy Term are read too, to check the card's shape. */
const CARD_LABELS = ['Life Cover', 'Premium Amount', 'Policy Issue Date', 'Next Premium Due Date', 'Payment Frequency', 'Maturity Date', 'Policy Term', 'Premium Paying Term'] as const;

/** One card as raw text: label to value, the policy number, the status and the type badge. Null when the card is not as captured. */
export interface TataAiaCard {
  policyNo: string;
  status: string;
  type: string;
  fields: Readonly<Record<(typeof CARD_LABELS)[number], string>>;
}

export function readCard(card: Element): TataAiaCard | null {
  const pairs = new Map<string, string>();
  for (const h of Array.from(card.querySelectorAll(SEL.fieldLabel))) {
    const v = h.nextElementSibling;
    if (!v || !v.matches(SEL.value)) return null;
    const label = text(h);
    if (pairs.has(label)) return null;
    pairs.set(label, text(v));
  }
  const policyNo = pairs.get('Policy number:');
  const status = card.querySelectorAll(SEL.status);
  const badge = card.querySelectorAll(SEL.badge);
  if (policyNo === undefined || status.length !== 1 || badge.length !== 1) return null;
  const fields = {} as Record<(typeof CARD_LABELS)[number], string>;
  for (const l of CARD_LABELS) {
    const v = pairs.get(l);
    if (v === undefined) return null;
    fields[l] = v;
  }
  // Exactly the labels seen in the capture: a new figure is a change the reader does not know.
  if (pairs.size !== CARD_LABELS.length + 1) return null;
  return { policyNo, status: text(status[0]), type: text(badge[0]), fields };
}

/**
 * One card as a holding, by the rule in endowment.ts, or the UNREADABLE holding on any doubt: a
 * policy number that is not one letter and 8 to 12 digits, a type other than SAVING, a status or
 * frequency word the maps do not hold, a premium, date or term that does not read, or a plan the
 * rule refuses.
 */
export function cardHolding(c: TataAiaCard, recordDate: string): HoldingRead {
  const m = /^[A-Z][0-9]{8,12}$/.exec(c.policyNo);
  if (!m || !POLICY_TYPES.has(c.type)) return TATA_AIA_UNREADABLE;
  const startDate = isoDate(c.fields['Policy Issue Date']);
  const due = c.fields['Next Premium Due Date'];
  // A card with every premium paid may show no next due date. That is read as none shown.
  const nextDueDate = due === '' || due === '-' ? null : isoDate(due);
  const maturity = isoDate(c.fields['Maturity Date']);
  const term = years(c.fields['Premium Paying Term']);
  const instalment = amountPaise(c.fields['Premium Amount']);
  if (!startDate || (due !== '' && due !== '-' && !nextDueDate) || !maturity || term === null || years(c.fields['Policy Term']) === null) return TATA_AIA_UNREADABLE;
  if (!Number.isSafeInteger(amountPaise(c.fields['Life Cover']))) return TATA_AIA_UNREADABLE;
  const facts: EndowmentFacts = {
    startDate,
    frequency: readWord(TATA_AIA_FREQUENCY, c.fields['Payment Frequency']) ?? 'unknown',
    instalmentPaise: instalment,
    payingTermYears: term,
    state: readWord(TATA_AIA_STATUS, c.status) ?? 'unknown',
    nextDueDate,
  };
  const h = policyHolding(c.policyNo.slice(-4), facts, recordDate, maturity);
  return Number.isNaN(h.valuePaise) ? TATA_AIA_UNREADABLE : h;
}

/**
 * Every policy on the dashboard as holdings, or null on any doubt: no card, a card not as captured,
 * or a count badge that is not the number of cards.
 */
export function readPolicies(doc: Document, recordDate: string): HoldingRead[] | null {
  const cards = Array.from(doc.querySelectorAll(SEL.card));
  const heading = doc.querySelectorAll(SEL.heading);
  if (cards.length === 0 || heading.length !== 1) return null;
  const count = heading[0].nextElementSibling;
  if (!count || text(count) !== String(cards.length)) return null;
  const out: HoldingRead[] = [];
  for (const el of cards) {
    const c = readCard(el);
    if (!c) return null;
    out.push(cardHolding(c, recordDate));
  }
  return out;
}

const ISO_DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

export const tataAiaAdapter: ProviderAdapter = {
  provider: TATA_AIA_ENTRY.id,
  pathWords: ['portfolio', 'login', 'policy', 'dashboard', 'logout', 'details'],
  actionLabels: ['the policies', 'Close the KYC popup', 'Open the menu', 'Logout', 'Yes, log out'],
  displayName: TATA_AIA_ENTRY.displayName,
  targets: ['holdings'],
  origins: TATA_AIA_ENTRY.origins,
  loginUrl: TATA_AIA_ENTRY.loginUrl as string,
  maintenancePages: TATA_AIA_ENTRY.maintenancePages,
  layouts: ['mobile'],
  views: ['login', 'home', 'accounts', 'security_prompt', 'unknown'],
  maxLoginMode: TATA_AIA_ENTRY.maxLoginMode,
  maxCaptchaAttempts: TATA_AIA_ENTRY.maxCaptchaAttempts,
  loginAttemptLimit: TATA_AIA_ENTRY.loginAttemptLimit,
  maxLogoutClicks: 3,
  blockers: BLOCKERS,

  classify(page: ParsedPage): Classification {
    return { view: classifyView(page.url, page.doc), layout: 'mobile' };
  },

  urlState(url: string): UrlState {
    const p = pathOf(url);
    if (p === null) return 'unknown';
    if (p === DASHBOARD) return 'post_login';
    if (p === LOGIN || p === LOGGED_OUT) return 'pre_login';
    return 'unknown';
  },

  next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage {
    switch (c.view) {
      case 'security_prompt':
        return { type: 'blocked', reason: 'security_prompt' };
      case 'unknown':
        return { type: 'blocked', reason: 'unknown_page' };
      case 'login':
        // The person signs in on the portal's page. During a read, the login page means the session ended.
        return { type: 'needs_user', kind: 'login' };
    }
    // Signed in: the person is past the OTP, whatever popup the dashboard then shows.
    if (goal.kind === 'login') return { type: 'ready' };
    if (goal.target.kind !== 'holdings') return { type: 'blocked', reason: 'unknown_page' };
    if (overlayShown(page.doc)) {
      // Only the KYC popup exactly as captured is closed, with its close icon. The click carries
      // its own blockers, as the adapter's would refuse a tap inside the popup.
      return kycPopup(page.doc) ? { type: 'click', selector: SEL.kycClose, label: 'Close the KYC popup', blockers: ['dialog[open]'] } : { type: 'blocked', reason: 'unknown_page' };
    }
    if (c.view === 'home') return { type: 'waitFor', condition: { kind: 'selector', selector: SEL.card }, timeoutMs: 15_000, label: 'the policies' };
    return { type: 'ready' };
  },

  /** The menu, then Logout, then Yes in the confirmation. Nothing on any other page. */
  logout(page: ParsedPage, c: Classification): Action | null {
    if (c.view !== 'accounts' && c.view !== 'home') return null;
    const doc = page.doc;
    const modals = Array.from(doc.querySelectorAll(SEL.modal)).filter((m) => isActionable(m));
    if (modals.length > 0) {
      // Only the logout confirmation, with its own question and its Yes, is answered.
      const yes = modals.length === 1 ? modals[0].querySelectorAll(SEL.logoutYes) : [];
      if (yes.length !== 1 || text(yes[0]) !== 'Yes' || !text(modals[0]).startsWith('Are you sure you want to logout?')) return null;
      return { type: 'click', selector: SEL.logoutYes, label: 'Yes, log out', blockers: ['dialog[open]'] };
    }
    const asides = doc.querySelectorAll(SEL.aside);
    if (asides.length !== 1) return null;
    // The phone layout keeps the menu closed with sm:hidden on it.
    const open = !asides[0].classList.contains('sm:hidden');
    if (open) {
      const out = doc.querySelectorAll(SEL.logout);
      return out.length === 1 && text(out[0]) === 'Logout' ? { type: 'click', selector: SEL.logout, label: 'Logout' } : null;
    }
    const menu = doc.querySelectorAll(SEL.menu);
    return menu.length === 1 && isActionable(menu[0]) ? { type: 'click', selector: SEL.menu, label: 'Open the menu' } : null;
  },

  // The reader never loads a URL of its own on a signed-in page.
  recoverUrl(): string | null {
    return null;
  },

  // Described for completeness. With maxLoginMode user_types the engine never fills it, and the
  // date of birth has no field here at all.
  loginForm(page: ParsedPage, c: Classification): LoginForm | null {
    if (c.view !== 'login') return null;
    return page.doc.querySelector(SEL.identifier) && page.doc.querySelector(SEL.dob) ? { username: SEL.identifier, submit: 'button.max-w-full.w-full' } : null;
  },

  // The OTP is typed by the person on the portal's page, never by the app.
  otpForm(): CodeForm | null {
    return null;
  },

  captchaForm(): CaptchaForm | null {
    return null;
  },

  /** Every policy on the dashboard, valued on the run's record date. Without one, the read is refused. */
  extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[] {
    if (target.kind !== 'holdings') return [];
    const doc = page.doc;
    if (classifyView(page.url, doc) !== 'accounts' || overlayShown(doc)) return [TATA_AIA_UNREADABLE];
    if (!target.recordDate || !ISO_DAY.test(target.recordDate)) return [TATA_AIA_UNREADABLE];
    return readPolicies(doc, target.recordDate) ?? [TATA_AIA_UNREADABLE];
  },
};

export { SEL as TATA_AIA_SEL, BLOCKERS as TATA_AIA_BLOCKERS };

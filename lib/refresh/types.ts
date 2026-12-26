import type { CategoryKey } from '@/lib/database.types';

/**
 * Shared types for the in-app provider refresh engine (ported from BankrollTracker's
 * src/lib/refresh/types.ts at 1d44ecd, generalised from bank accounts to holdings).
 *
 * Nothing in this module holds a secret. Credentials travel only as
 * SecretRef handles (see secrets.ts); an OTP or CAPTCHA answer lives only in
 * the engine's per-step context (to refuse submitting the same value twice)
 * and is dropped when the step ends.
 */

/** Which kind of provider page the host is showing. */
export type View =
  | 'login'
  | 'otp'
  | 'captcha'
  | 'home'
  | 'accounts'
  | 'fds'
  /** One FD's own page, for banks that show its maturity date only there (PNB). Not in VIEWS: opt in per adapter. */
  | 'detail'
  | 'security_prompt'
  | 'unknown';

export const VIEWS: readonly View[] = [
  'login',
  'otp',
  'captcha',
  'home',
  'accounts',
  'fds',
  'security_prompt',
  'unknown',
];

/** The bank serves a different page layout to phones and desktops. */
export type Layout = 'mobile' | 'desktop';

/** Extra signal an adapter can read off a page, such as an error banner. */
/** `code_resent`: the bank sent a new OTP or CAPTCHA at the user's request; it is not a submission. */
export type PageNotice = 'wrong_otp' | 'wrong_captcha' | 'bad_credentials' | 'locked' | 'code_resent';

export interface Classification {
  view: View;
  layout: Layout;
  notice?: PageNotice;
  /**
   * The page proves the bank accepted the password (a bank that draws its next sign-in step only
   * then, such as HDFC's verification step over its sign-in form). The engine then resets the
   * login's refused-submit count, as it does when the OTP page or a logged-in page shows.
   */
  passwordAccepted?: boolean;
}

/** What the host returns for the focused bank window. */
export interface PageSnapshot {
  windowId: string;
  /**
   * Changes every time the window loads a new document. The engine uses it to
   * tell that the user submitted something on the bank page, and passes it back
   * on fill and click so the host refuses to act on a different page.
   */
  loadId: string;
  /** Count of navigations started in this window, so one started after this snapshot is noticed. */
  navSeq: number;
  url: string;
  title: string;
  /** Serialized DOM. Parsed inertly; never stored, logged or sent anywhere. */
  html: string;
}

/** Read natively by the host (no script injected), so it is safe before login. */
export interface WindowInfo {
  id: string;
  url: string;
  title: string;
  /** Same as PageSnapshot.loadId, tracked natively from page-load callbacks. */
  loadId: string;
  navSeq: number;
  focused: boolean;
  /**
   * Set when the host refused a redirect of this window to one of the adapter's maintenance pages
   * (ProviderAdapter.maintenancePages): the bank's site is down. Absent otherwise. Never the URL itself.
   */
  maintenance?: boolean;
}

export interface CapturedImage {
  mime: 'image/png' | 'image/jpeg';
  base64: string;
  width?: number;
  height?: number;
}

/** A step is one unit of work that can fail and be retried on its own. */
export type StepKind = 'login' | 'read';

/**
 * What one read step reads, declared per adapter (ProviderAdapter.targets). Provider-agnostic:
 * `balances` are cash accounts, `deposits` term deposits, `holdings` units of a fund or scheme.
 */
export const TARGET_KINDS = ['balances', 'deposits', 'holdings'] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];

export interface ReadTarget {
  kind: TargetKind;
  /**
   * For an adapter that declares `sections` for this target: the one part to reach and read now
   * (a value-free word the adapter chose, such as `stocks`). Absent otherwise.
   */
  section?: string;
  /**
   * For an adapter that declares a group reader for this target: the one group to reach and read
   * now (a value-free key from GroupReader.list, such as a hash of a fund house's name). Absent
   * while the list page itself is reached.
   */
  group?: string;
  /**
   * The run's record date (ISO YYYY-MM-DD, the device's local day), set by the engine on every
   * read, for a reader whose value depends on the day (an endowment plan's premiums paid so far).
   * Absent when a saved page is read on its own: such a reader then refuses the read.
   */
  recordDate?: string;
}

/**
 * The kinds of holding a read may return, each with the value category it is saved under
 * (holdings.category). A kind outside this list never reaches the sink.
 */
export const HOLDING_KINDS = {
  savings: 'bank_balance',
  current: 'bank_balance',
  account: 'bank_balance',
  fixed_deposit: 'fixed_deposits',
  /** One EPF member ID (one employer's account under the person's UAN): employee and employer shares. */
  epf_account: 'epf',
  /** One NPS scheme in one tier (Tier I or Tier II): its units, NAV and value. */
  nps_scheme: 'nps',
  /** One security held in one demat account at a depository: a share, saved under direct equity. */
  demat_share: 'direct_equity',
  /** One bond, debenture or government security held in one demat account at a depository. */
  demat_bond: 'bonds',
  /** One gold ETF held at a broker, saved under gold. */
  gold_etf: 'gold_etfs_funds',
  /** One sovereign gold bond (SGB) held at a broker, saved under gold. */
  gold_bond: 'gold_etfs_funds',
  /** One equity mutual fund scheme held at a broker or platform. */
  fund_equity: 'equity_mutual_funds',
  /** One debt mutual fund scheme held at a broker or platform. */
  fund_debt: 'debt_mutual_funds',
  /** One gold mutual fund scheme (a gold fund of funds) held at a broker or platform. */
  fund_gold: 'gold_etfs_funds',
  /** One silver ETF held at a broker, saved with gold as a precious metal (Groww, kupraki left the pick to the reader). */
  silver_etf: 'gold_etfs_funds',
  /**
   * One endowment policy at a life insurer: its value is the premiums paid so far (lib/refresh/endowment.ts),
   * units the number of instalments paid and price the instalment premium.
   */
  endowment_policy: 'endowment_plans',
} as const satisfies Record<string, CategoryKey>;
export type HoldingKind = keyof typeof HOLDING_KINDS;

/**
 * Kinds that are positions a read lists in full: a security that no longer shows on a later read
 * of the same login was sold or matured, so the sink saves a 0 for it on that day (saveMyHoldings).
 * Other kinds keep their last value when a read does not show them.
 */
export const CLOSED_WHEN_ABSENT: readonly HoldingKind[] = ['demat_share', 'demat_bond', 'gold_etf', 'gold_bond', 'fund_equity', 'fund_debt', 'fund_gold', 'silver_etf', 'endowment_policy'];

/** The holding kinds each target may return. */
export const TARGET_HOLDING_KINDS: Readonly<Record<TargetKind, readonly HoldingKind[]>> = {
  balances: ['savings', 'current', 'account'],
  deposits: ['fixed_deposit'],
  holdings: ['epf_account', 'nps_scheme', 'demat_share', 'demat_bond', 'gold_etf', 'gold_bond', 'fund_equity', 'fund_debt', 'fund_gold', 'silver_etf', 'endowment_policy'],
};

export type StepStatus = 'pending' | 'running' | 'needs_user' | 'done' | 'failed' | 'skipped';

export const ERROR_CODES = [
  'otp_timeout',
  'otp_wrong',
  'captcha_timeout',
  'captcha_wrong',
  // The site replaced its CAPTCHA picture more than twice while the person answered: nothing typed or sent.
  'captcha_changed',
  'login_timeout',
  'login_rejected',
  // A failure after a password went in, with no answer the app could read: the bank may have counted it.
  'login_unconfirmed',
  'security_prompt',
  'locked',
  'session_lost',
  'layout_changed',
  'unexpected_origin',
  /** The login page showed a logged-in page before anyone logged in: a bank session was still open. */
  'session_open',
  'login_failed',
  /**
   * Not run: this login's last login failed in a way the bank may have counted (attempts.ts
   * BLOCKING_CODES, any provider), the bank refused it, or the app used the password tries it allows
   * itself on a bank that locks after a few, so the password is not submitted again until the user clears it.
   */
  'login_blocked',
  'save_failed',
  /** See SAVE_ERROR_CODES (prompter.ts). */
  'save_not_own',
  'save_refused',
  /** The vault was locked when the login needed its saved username or password; nothing was filled. */
  'vault_locked',
  /** The saved username or password could not be decrypted (damaged or changed row, other key); nothing was filled. */
  'credentials_unreadable',
  /** The login has no saved value for a field its sign-in form asks for; nothing was filled into it. */
  'credentials_missing',
  'host_error',
  /**
   * The bank page showed a dialog (alert, confirm or prompt) the app does not accept by itself. It
   * was left to the person, and the login's remaining steps are skipped: nothing more is read there.
   */
  'page_dialog',
  /**
   * The bank's page was still loading after the step's bound (EngineOptions.pageLoadMs). Nothing was
   * typed on that page. A step that sent a credential earlier is recorded as login_unconfirmed instead.
   */
  'page_not_loaded',
  /**
   * The bank's server sent its page to the bank's own maintenance page (ProviderAdapter.maintenancePages),
   * which the app does not load: the bank's site is down. Recorded only before any password went in
   * (the engine records a step that had filled one as login_unconfirmed), so it never counts as a try.
   */
  'provider_maintenance',
  'no_adapter',
  'user_skipped',
  'cancelled',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * How much of the bank login the app may do.
 * - user_types: the user types and taps everything on the bank page; the app fills and clicks nothing until logged in.
 * - autofill: the app fills fields; the user taps every button until logged in.
 * - auto: the app fills and submits.
 */
export type LoginMode = 'user_types' | 'autofill' | 'auto';

export type RunMode = 'full' | 'retry_failed';

export type RunStatus = 'running' | 'done' | 'partial' | 'cancelled';

/** One provider login from Settings > Accounts. No credential is held here. */
export interface LoginTarget {
  id: string;
  /** A provider id from lib/providers/registry.ts; matches ProviderAdapter.provider. */
  provider: string;
  /** Display label from Settings, for example "HDFC savings". Must not contain a username. */
  label: string;
  /** The mode the user chose; the engine may lower it (policy.ts). */
  loginMode: LoginMode;
  /** The family member whose values this login reads. The sink saves only to the caller's own member. */
  memberId: string;
}

/**
 * One holding a read found, built by the adapter from the page. Value-free apart from the amounts:
 * `ref` is a short stable id (the last 4 digits, a scheme code, a date key), `label` a fixed word
 * from the adapter's own code, never page text.
 */
export interface HoldingRead {
  ref: string;
  kind: HoldingKind;
  label: string;
  /** Whole paise. */
  valuePaise: number;
  units?: number;
  /** Price per unit in millionths of a rupee. */
  priceMicros?: number;
  /** ISO YYYY-MM-DD. */
  maturityDate?: string;
}

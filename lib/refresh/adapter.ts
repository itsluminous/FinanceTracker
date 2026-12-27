import type { Classification, HoldingRead, Layout, LoginMode, ReadTarget, TargetKind, View } from './types';
import type { WaitCondition } from './host';

/** A snapshot parsed inertly (DOMParser does not run scripts or load resources). */
export interface ParsedPage {
  url: string;
  title: string;
  doc: Document;
}

/** What the current step wants from the bank. */
export type Goal =
  /**
   * `mode` is the login mode the engine is using for this login, so a bank can
   * tap its in-between sign-in buttons ("Proceed Here", "Get OTP") only in
   * autofill. An adapter that does not need it ignores it.
   */
  | {
      kind: 'login';
      mode?: LoginMode;
      /**
       * Selectors the engine already clicked on the document now showing. A click whose effect the
       * snapshot cannot show (a radio's live checked state) is not asked for again.
       */
      tapped?: readonly string[];
    }
  /** Reach the page that shows `target` (ready) so the engine can extract it. */
  | { kind: 'read'; target: ReadTarget };

/**
 * Navigation the adapter may ask for, one per call: the engine performs it,
 * re-reads the page and asks again, so a modal that appears after an action is
 * seen before anything else happens. Adapters never fill fields: the engine
 * does every fill from the adapter's form descriptions, so adapters never see
 * a credential, OTP or CAPTCHA value. `label` is a short, fixed, value-free
 * description shown to the user ("Open Accounts"), never text from the page.
 */
export type Action =
  | {
      type: 'click';
      selector: string;
      label: string;
      /**
       * The blockers for this one click, in place of the adapter's `blockers` (same limits). Only for
       * a click INSIDE a dialog that `blockers` rightly refuse (HDFC's two-step-verification popup):
       * the same blockers with that dialog let through, so every other action stays refused while it
       * shows. An empty list is ignored and the adapter's own blockers apply. Like `blockers`, this is
       * the adapter's own code: the engine does not judge what the list lets through.
       */
      blockers?: readonly string[];
    }
  | { type: 'navigate'; url: string; label: string }
  | { type: 'waitFor'; condition: WaitCondition; timeoutMs: number; label: string };

/** Something other than a navigation, returned by `next`. */
export type Stage =
  /** This page has what the goal needs (for a login goal: we are logged in). */
  | { type: 'ready' }
  /** The page wants input only the user can give. */
  | { type: 'needs_user'; kind: 'login' | 'otp' | 'captcha' }
  /**
   * Stop this step; click nothing. `session_lost`: the bank says the session ended (the step fails
   * as session_lost and the login's remaining steps are skipped).
   */
  | { type: 'blocked'; reason: 'security_prompt' | 'locked' | 'unknown_page' | 'session_lost' };

/**
 * The credential fields on the login page now showing. A bank that spreads
 * its login over pages (PNB: User ID first, then password) returns only the
 * fields of the current page; at least one of username and password must be
 * present. The engine fills each field once per step, so a page whose fields
 * were already filled is taken as the bank refusing them.
 */
export interface LoginForm {
  username?: string;
  password?: string;
  /** The sign-in password when `password` holds the site's PIN (vault field login_password). A password box. */
  loginPassword?: string;
  /** The date of birth the site asks with the login (vault field date_of_birth), typed as saved. */
  dateOfBirth?: string;
  /**
   * The password typed on the page's own number keypad instead of a field (Groww's PIN): keys[d]
   * is the key for digit d, ten selectors. The host maps the saved value to keys itself, so the
   * engine never sees a digit. Typed in autofill and auto like any saved field (autofill leaves
   * the done key to the person); a hand-over fill leaves the PIN to the person.
   */
  passwordKeys?: readonly string[];
  submit: string;
  /**
   * Some banks put the CAPTCHA inside the login form. `length`: how many characters the CAPTCHA
   * always has. With it, when the picture cannot be copied into the app, the engine asks the person
   * to type the CAPTCHA on the bank page and waits until the field holds that many characters before
   * it types anything; without it, such a login stops (layout_changed).
   */
  captcha?: {
    input: string;
    image: string;
    length?: number;
    /**
     * The page draws a new picture once the other fields are typed (Canara on a phone): in auto, the
     * engine types the other fields first, waits (bounded) for the picture to settle, then asks the
     * CAPTCHA as it is then, types it and taps Login.
     */
    afterFields?: boolean;
  };
  /**
   * A sign-in that draws the password only once its first step is done, on the same page (HDFC:
   * its page opens the password step when the Customer ID field gets focus, which the fill gives
   * it). `shown` matches on a snapshot only while the password step is open; `settleMs` lets the
   * page's opening animation end. The engine fills the fields before the password, waits
   * (bounded) for `shown`, waits `settleMs`, and only then counts and types the password, and
   * only if `shown` still matches on the page it types into. If the step never opens, the login
   * step ends as layout_changed with no password typed or counted and no submit tapped.
   */
  passwordStep?: { shown: string; settleMs: number };
}

export interface CodeForm {
  input: string;
  submit: string;
  /**
   * A code typed one character per box (an OTP in six one-digit boxes): boxes[i] gets character i,
   * and an answer of another length is asked again. `input` is then the first box.
   */
  boxes?: readonly string[];
  /** A code typed on the page's own number keypad (keys[d] is the key for digit d), not into a field. */
  keys?: readonly string[];
  /**
   * OTP only: the page's control that sends a new code, for a page where the person cannot reach it
   * (Groww's sits under its own keypad, which covers it, and the page does not scroll). The app's
   * prompt then offers "Send a new code"; the engine taps this and asks again, at most
   * MAX_CODE_RESENDS times per step. Set only while the control shows and says it sends a new code.
   */
  resend?: string;
  /**
   * The blockers for this code's typing and submit, when the code sits inside a dialog the
   * adapter's own blockers refuse (EPFO's OTP modal): the same list with that one dialog let
   * through, never empty. Any other dialog still refuses each act.
   */
  blockers?: readonly string[];
}

export interface CaptchaForm extends CodeForm {
  image: string;
}

/** `security_prompt`: the URL alone shows the bank's automation block (user_types reads nothing else). */
export type UrlState = 'pre_login' | 'post_login' | 'security_prompt' | 'unknown';

/**
 * Everything provider-specific lives in one adapter file. A page change at the
 * provider is fixed in that file and its fixtures. Every method is a pure function
 * of the parsed page, so each one is tested on saved pages. The engine never
 * names a provider.
 *
 * `provider`, `displayName`, `origins`, `loginUrl`, `maintenancePages` and the
 * login limits come from the provider's entry in lib/providers/registry.ts
 * (adapters/index.ts checks they match), so the Android origin check and the
 * adapter read one list.
 */
export interface ProviderAdapter {
  /** Stable id, a provider id from the registry; matches LoginTarget.provider. */
  provider: string;
  displayName: string;
  /** Exact https origins the provider's pages may load from. Anything else stops the step. */
  origins: readonly string[];
  loginUrl: string;
  /**
   * The bank's own "down for maintenance" pages, on a site outside `origins`, that its server
   * redirects a bank page to while the site is down (PNB's login URL did on 2026-12-10). Each is
   * an https URL; a page matches on its origin and path, not its query. The app never loads one:
   * the redirect is refused like any other site, and the step stops as provider_maintenance instead of
   * unexpected_origin, so the person is told the bank is down rather than that the app failed.
   */
  maintenancePages?: readonly string[];
  /** Layouts this adapter supports; the harness needs a fixture for every (view, layout). */
  layouts: readonly Layout[];
  /** Views this adapter recognizes; must include 'unknown'. */
  views: readonly View[];
  /** Per-layout override of `views`, for a site that has no such page in one layout. */
  viewsByLayout?: Partial<Record<Layout, readonly View[]>>;
  /** Highest login mode the engine may use for this bank. */
  maxLoginMode: LoginMode;
  /**
   * In auto, the most times the engine taps a login form's submit button in one login
   * step (HDFC: 1). A login page that would need another tap ends the step as
   * layout_changed (not a bank refusal) before anything is filled on it. No limit
   * when unset or not a whole number of at least 1.
   */
  maxLoginSubmits?: number;
  /**
   * CAPTCHA tries in one window, when the bank needs fewer than the engine's
   * default (a bank that may count a wrong CAPTCHA toward locking the login).
   */
  maxCaptchaAttempts?: number;
  /**
   * Refused password tries after which the bank locks the login (PNB warns of 3).
   * When set, the engine keeps the password submits made since the bank last
   * accepted the password below this number, counted across a run and all its
   * retries, and a login the bank refused (login_rejected, captcha_wrong,
   * locked) is not run again automatically until the user clears it (attempts.ts).
   * Assumes the bank shows its OTP page only after it accepted the password:
   * reaching it starts the count again.
   */
  loginAttemptLimit?: number;
  /**
   * Selectors that match the bank's security prompt. Sent with every action so
   * the host refuses to act if the prompt appeared after the engine's read and
   * is rendered (a match the page keeps hidden or without a box does not count).
   */
  blockers: readonly string[];
  /**
   * The fixed path words of this provider's own pages. The refresh log keeps a path segment only
   * when an adapter in the registry (refreshAdapters()) lists it here, so a name or token in a path
   * never survives. Test and example adapters list none.
   */
  pathWords: readonly string[];
  /** The labels this adapter gives its actions. Any other label is logged as "page control". */
  actionLabels: readonly string[];

  classify(page: ParsedPage): Classification;
  /**
   * Reads only the URL, so the engine can tell when a login typed by the user
   * finished without injecting anything into the login page.
   */
  urlState(url: string): UrlState;
  next(goal: Goal, page: ParsedPage, c: Classification): Action | Stage;
  /**
   * A logged-in page to go back to when a read lands on a page the adapter
   * does not recognize (for example after an earlier read failed there).
   * The engine uses it at most once per step. Return null to have no recovery.
   */
  recoverUrl(layout: Layout): string | null;

  loginForm(page: ParsedPage, c: Classification): LoginForm | null;
  otpForm(page: ParsedPage, c: Classification): CodeForm | null;
  captchaForm(page: ParsedPage, c: Classification): CaptchaForm | null;

  /** What a login's reads cover, in the order they run: one read step each. */
  targets: readonly TargetKind[];
  /**
   * Every holding of `target` on this page (the page `next` said ready on). The engine checks each
   * one (ref, kind, label, amounts) and refuses the whole read on any doubt, so a part of a list is
   * never saved as all of it.
   */
  extractHoldings(page: ParsedPage, target: ReadTarget): HoldingRead[];
  /**
   * For a target whose list lacks a field shown only on each row's own page (PNB's FD maturity):
   * the engine lists the rows on the page where `next` said ready, opens each row's detail page,
   * reads it, and comes back via `next`. When set for a target, `extractHoldings` is not used for it.
   */
  detailReaders?: Partial<Record<TargetKind, DetailReader>>;
  /**
   * For a target whose list shows a few rows per page (HDFC's FDs: 5): the engine reads the page
   * where `next` said ready, then clicks `next` and reads again until the pages add up to the
   * list's total. Unused for a target with a detail reader.
   */
  pagers?: Partial<Record<TargetKind, ListPager>>;
  /**
   * For a target whose holdings sit on more than one page, each with its own list and total
   * (Groww's stocks and its mutual funds): value-free words naming the parts, in the order they
   * are read. The engine reaches each part with a goal whose target carries that `section`, reads
   * it with `extractHoldings`, and checks and saves all the parts as one read. A part that cannot
   * be read refuses the whole read, so a holding is closed only when a whole read no longer shows
   * it. Not combined with a pager or a detail reader for the same target. At most 8 parts, 50
   * holdings each and 100 in all.
   *
   * An empty list for one part is a claim that the part holds nothing now: the sink saves a 0 for
   * every earlier position of that part, because the read as a whole is not empty (an empty whole
   * read closes nothing). So `extractHoldings` returns [] for a part only when the page itself
   * says the part is empty (its own "no investments" state), and an unreadable holding for a part
   * still loading, showing an error, or anything else in doubt.
   */
  sections?: Partial<Record<TargetKind, readonly string[]>>;
  /**
   * For a target whose list page shows groups (MF Central's fund houses), each with its own value,
   * and each opening a page of its own that lists that group's holdings. The engine lists the
   * groups on the page where `next` said ready, then for each group reaches its page with a goal
   * whose target carries the group's key (`next` taps back to the list and opens the group), reads
   * it with `extractHoldings`, and refuses the whole read unless the group's holdings add up to the
   * value the list showed for it, within a paisa per holding. An empty list of groups refuses the
   * read too. With `sections`, each part's list is read this way. Not combined with a pager or a
   * detail reader for the same target. At most 50 groups and 50 holdings per list. In the search for
   * one group's page, each control is tapped at most twice: a third tap refuses the read, so the way
   * to a group must not tap one control again and again (a "next page" link).
   */
  groupReaders?: Partial<Record<TargetKind, GroupReader>>;
  /**
   * Best effort, after the login's reads: the next click that logs out (the
   * bank's Logout, then its confirmation), or null when there is nothing left
   * to click. The engine makes at most two such clicks, each guarded by
   * `blockers` like any other, never after a security prompt or a failed
   * login, and a logout that goes wrong never fails a read. Only clicks are
   * performed; any other action ends the logout.
   */
  logout?(page: ParsedPage, c: Classification): Action | null;
  /**
   * Logout clicks for a provider whose logout takes more than a Logout and its confirmation (SBI:
   * a menu, Logout, "Yes, go ahead", then a feedback popup's Skip). Whole numbers 1 to 4; anything
   * else is the engine's default of 2.
   */
  maxLogoutClicks?: number;
  /**
   * In autofill and auto, a login page with nothing to fill or tap (a bank's "continue here",
   * OTP-method or hand-over page) waits for the person instead of failing as layout_changed.
   * The wait also ends when the site changes that page in place and `next` then has a step of
   * its own (a tap, a load, a code the app asks), as after a single-page app's route change. In
   * auto, the wait after the engine's own Login tap also ends once the form is gone or names other
   * fields (a next step drawn in place). Off unless set, so a bank whose login page changed is told
   * at once.
   */
  waitsOnLoginSteps?: boolean;
  /**
   * In autofill, the app types the saved fields of the login form (loginForm) once, and the person
   * does the rest on the provider's page: taps its Login, types its CAPTCHA, OTP or date of birth,
   * solves its picture puzzle or answers its security question. The engine then waits on the native
   * URL as in user_types until it says logged in, and clicks nothing on the way. For a provider whose
   * later login steps the app cannot do itself (an OTP in separate boxes, a reCAPTCHA) or has never
   * seen (a refused password). A form that never shows means nothing is typed and the person types
   * as in user_types. In auto the engine does every step itself as for any provider (fills, taps
   * Login, asks each CAPTCHA and OTP in the app), so this flag only shapes autofill.
   */
  handsOverAfterFill?: boolean;
  /**
   * The site's own picture puzzle (Google reCAPTCHA's challenge) is showing over its sign-in page.
   * In auto, the engine then hands the page to the person: it says to solve the puzzle on the page,
   * types and taps nothing, and carries on once the puzzle is gone or the page changed, bounded by
   * the login window. A sign-in form still filled after a puzzle closed is never submitted again
   * (login_unconfirmed). A pure function of the page, like every other method. Unset: no puzzle.
   */
  puzzleShows?(page: ParsedPage): boolean;
}

/** One row on a list page. `ref` is a short, value-free key for the row (an index), never page text. */
export interface DetailRow {
  ref: string;
  /** The row's amount in paise, to confirm the row is unchanged when the engine comes back to it. */
  valuePaise: number;
  /** Last 4 digits of the row's own number, when the row shows it: tells equal-amount rows apart. */
  last4?: string;
}

export interface Detail {
  /** ISO YYYY-MM-DD, or '' when unreadable. */
  maturityDate: string;
  /** The amount the detail page shows, in paise, to confirm the right row was opened. */
  valuePaise?: number;
  /** Last 4 digits on the detail page, to confirm the right row was opened. */
  last4?: string;
  /**
   * The holding's own amount on the detail page, in paise (PNB's Deposit Amount, which can differ
   * from the row's balance). Never compared with the row: `last4` confirms the row. The adapter's
   * `holdings` decides which amount is saved.
   */
  amountPaise?: number;
}

/** Which rows a page of a paged list shows: positions `from`..`to` (from 1) of `total`. */
export interface ListPosition {
  from: number;
  to: number;
  total: number;
}

export interface ListPager {
  /** This page's place in the list, or null when the list is not paged (all its rows are on this page). */
  position(page: ParsedPage): ListPosition | null;
  /** The click to the list's next page, or null when there is none on this page. */
  next(page: ParsedPage): Action | null;
  /**
   * The holdings of the whole list, built from all its pages (in order), when a holding's ref
   * depends on the rest of the list (HDFC numbers FDs that mature on the same day): refs built page
   * by page would repeat across pages. Each page is still checked with `extractHoldings`; this must
   * give one holding per row of the list, or the read is refused.
   */
  holdings?(pages: readonly ParsedPage[], target: ReadTarget): HoldingRead[];
}

export interface GroupReader {
  /**
   * The groups the list page shows, in order, each with a value-free key and the value the page
   * shows for it (paise), or null when anything on the page is in doubt (a total that does not add
   * up, a count off, a filter set). Never an empty list: a list with no groups is in doubt.
   */
  list(page: ParsedPage, target: ReadTarget): DetailRow[] | null;
}

export interface DetailReader {
  list(page: ParsedPage, target: ReadTarget): DetailRow[];
  /** The click that opens the row's detail page, or null if the row is not on this page. */
  open(page: ParsedPage, ref: string): Action | null;
  /** Reads a page the adapter classified as `detail`. */
  read(page: ParsedPage): Detail;
  /**
   * The holdings of the whole list, built from each row and its detail (same order). The adapter
   * decides each holding's ref, kind, label and value; the engine checks them as any read.
   */
  holdings(rows: readonly { row: DetailRow; detail: Detail }[]): HoldingRead[];
}

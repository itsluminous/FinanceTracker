/**
 * The one list of providers. Everything else derives from it: the Settings pickers (category
 * first, then provider), the vault's field names (lib/vault/aad.ts), the SQL patterns on
 * provider_logins.provider and provider_login_secrets.field (checked by
 * __tests__/providers/registry.test.ts), and later the Android adapter list and the refresh log
 * allowlist. Add a provider here and nowhere else.
 *
 * HDFC and PNB have reader data: their origins, login pages and limits come from BankrollTracker's
 * adapters (src/lib/refresh/adapters/hdfc.ts and pnb.ts at 1d44ecd). Every other provider is
 * 'planned': kupraki chose the list (decision wd-86f6155c), it can be saved now, and it has no
 * origins, so the Android app's origin check refuses to load any page for it until its reader
 * is built and its origins are added here.
 */
import type { CategoryKey } from '@/lib/database.types';
import type { MessageKey } from '@/lib/i18n';

/**
 * Every vault field name any provider uses. Each is an AAD field name and a provider_login_secrets.field
 * value (the table's check takes any lowercase name, so a new one needs no schema change).
 * login_password is a site's sign-in password when `password` holds its PIN (Groww). date_of_birth is
 * the date of birth a site asks with the login (Tata AIA), typed as the site's form wants it.
 */
export const SECRET_FIELDS = ['username', 'password', 'login_password', 'date_of_birth'] as const;
export type SecretField = (typeof SECRET_FIELDS)[number];

export type ProviderMethod = 'webview' | 'statement' | 'manual';
export type LoginMode = 'user_types' | 'autofill' | 'auto';
export type ProviderNeed = 'otp' | 'captcha';

/** A registry category: one heading in Settings > Accounts, covering one or more value categories. */
export interface ProviderCategory {
  id: string;
  title: MessageKey;
  /** The value categories (the old app's columns) this heading covers. */
  covers: readonly CategoryKey[];
  /** 'manual': no login, the person types these values in Add or edit my values. */
  entry: 'login' | 'manual';
}

export interface SecretFieldSpec {
  field: SecretField;
  label: MessageKey;
  /** The kind of input: a password field is never shown back. */
  input: 'text' | 'password';
  autoComplete: 'off' | 'new-password';
}

/** 'ported': origins and limits are known and checked. 'planned': listed and savable, nothing loads yet. */
export type ReaderStatus = 'ported' | 'planned';

export interface ProviderEntry {
  id: string;
  /** The registry categories it is offered under. The first is where its logins are listed. */
  categories: readonly string[];
  displayName: string;
  method: ProviderMethod;
  secretFields: readonly SecretFieldSpec[];
  /** For webview: exact https origins the provider's pages may load from. */
  origins: readonly string[];
  loginUrl: string | null;
  /**
   * Pages that mean "down for maintenance". Match only: a reader compares the page it was sent
   * to against these and stops. They are never loaded, so they need not be in `origins`.
   */
  maintenancePages: readonly string[];
  maxLoginMode: LoginMode;
  loginAttemptLimit: number;
  maxCaptchaAttempts: number;
  needs: readonly ProviderNeed[];
  /** For statement: accepted files, a password hint (never the password) and the parser. Unused so far. */
  statement: null;
  reader: ReaderStatus;
  /**
   * For a ported reader: the categories in `categories` its reader cannot read (its site has no
   * page for them). The person types these in by hand, as for a planned provider, and the reader's
   * read never saves into them.
   */
  typedCategories?: readonly string[];
}

/**
 * The 20 value categories, grouped as Settings shows them. Every category is in exactly one
 * group (the registry test checks it against lib/categories.ts).
 */
export const PROVIDER_CATEGORIES: readonly ProviderCategory[] = [
  { id: 'banks', title: 'providers.category.banks', covers: ['bank_balance', 'fixed_deposits'], entry: 'login' },
  { id: 'nps', title: 'providers.category.nps', covers: ['nps'], entry: 'login' },
  { id: 'epf', title: 'providers.category.epf', covers: ['epf'], entry: 'login' },
  { id: 'mutual_funds', title: 'providers.category.mutualFunds', covers: ['equity_mutual_funds', 'debt_mutual_funds'], entry: 'login' },
  { id: 'stocks', title: 'providers.category.stocks', covers: ['direct_equity'], entry: 'login' },
  { id: 'gold', title: 'providers.category.gold', covers: ['gold_etfs_funds'], entry: 'login' },
  { id: 'ppf', title: 'providers.category.ppf', covers: ['ppf'], entry: 'login' },
  { id: 'bonds', title: 'providers.category.bonds', covers: ['bonds'], entry: 'login' },
  { id: 'us_stocks', title: 'providers.category.usStocks', covers: ['us_stocks'], entry: 'login' },
  { id: 'endowment', title: 'providers.category.endowment', covers: ['endowment_plans'], entry: 'login' },
  { id: 'property', title: 'providers.category.property', covers: ['real_estate'], entry: 'manual' },
  {
    id: 'other',
    title: 'providers.category.other',
    covers: ['esops', 'equity_pms', 'ulip', 'private_equity', 'real_estate_funds', 'structured_products_equity', 'structured_products_debt'],
    entry: 'manual',
  },
];

const USERNAME: SecretFieldSpec = { field: 'username', label: 'providers.field.userId', input: 'text', autoComplete: 'off' };
const PASSWORD: SecretFieldSpec = { field: 'password', label: 'providers.field.password', input: 'password', autoComplete: 'new-password' };
const LOGIN_PASSWORD: SecretFieldSpec = { field: 'login_password', label: 'providers.field.password', input: 'password', autoComplete: 'new-password' };
const DATE_OF_BIRTH: SecretFieldSpec = { field: 'date_of_birth', label: 'providers.field.dateOfBirth', input: 'text', autoComplete: 'off' };

const field = (base: SecretFieldSpec, label: MessageKey): SecretFieldSpec => ({ ...base, label });

/**
 * A provider with no reader yet. No origins and no login page, so nothing can load for it, and
 * the limits are zero. Its reader fills these in from the provider's real pages.
 */
function planned(id: string, categories: readonly string[], displayName: string, secretFields: readonly SecretFieldSpec[]): ProviderEntry {
  return {
    id,
    categories,
    displayName,
    method: 'webview',
    secretFields,
    origins: [],
    loginUrl: null,
    maintenancePages: [],
    maxLoginMode: 'user_types',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: [],
    statement: null,
    reader: 'planned',
  };
}

const LOGIN = [USERNAME, PASSWORD];

export const PROVIDERS: readonly ProviderEntry[] = [
  // Banks. HDFC, ICICI, SBI, PNB and Canara are kupraki's list. The rest are large Indian banks.
  {
    id: 'hdfc',
    categories: ['banks'],
    displayName: 'HDFC Bank',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.customerId'), PASSWORD],
    origins: ['https://now.hdfc.bank.in'],
    loginUrl: 'https://now.hdfc.bank.in/retail-app/',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 3,
    maxCaptchaAttempts: 0,
    needs: ['otp'],
    statement: null,
    reader: 'ported',
  },
  {
    // ICICI retail net banking (kupraki's capture, 2026-12-15, and the sign-in seen live on
    // 2026-12-27). User ID and password, then Login; an invisible reCAPTCHA that may draw a picture
    // puzzle, left to the person on the page. ICICI asked no OTP either day. The pages
    // load from retailnetbanking.icici.bank.in. The other four origins are the ones its logout
    // passes through (a feedback page, then ICICI's logged-out page); the reader reads none of them.
    id: 'icici',
    categories: ['banks'],
    displayName: 'ICICI Bank',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.userId'), PASSWORD],
    origins: [
      'https://retailnetbanking.icici.bank.in',
      'https://infinity.icici.bank.in',
      'https://infinity.icicibank.com',
      'https://www.icicibank.com',
      'https://www.icici.bank.in',
    ],
    loginUrl: 'https://retailnetbanking.icici.bank.in/',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['otp'],
    statement: null,
    reader: 'ported',
  },
  {
    // YONO SBI on the web (kupraki's capture, 2026-12-15). Username, password (filled by the app in
    // autofill), CAPTCHA, then an OTP in six boxes. The pages load from one origin; the balances come by
    // XHR from api.onlineyono.sbi.bank.in, which the main-frame origin check does not cover.
    // PPF is not on the page the reader reads, so SBI is listed under banks only.
    id: 'sbi',
    categories: ['banks'],
    displayName: 'State Bank of India',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.username'), PASSWORD],
    origins: ['https://yonoretail.sbi.bank.in'],
    loginUrl: 'https://yonoretail.sbi.bank.in/',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['otp', 'captcha'],
    statement: null,
    reader: 'ported',
  },
  {
    id: 'pnb',
    categories: ['banks'],
    displayName: 'Punjab National Bank',
    method: 'webview',
    secretFields: LOGIN,
    origins: ['https://iretail.pnb.bank.in', 'https://ibanking.pnb.bank.in'],
    loginUrl:
      'https://iretail.pnb.bank.in/corp/AuthenticationController?FORMSGROUP_ID__=AuthenticationFG&__START_TRAN_FLAG__=Y' +
      '&__FG_BUTTONS__=LOAD&ACTION.LOAD=Y&AuthenticationFG.LOGIN_FLAG=1&BANK_ID=024',
    maintenancePages: ['https://netbanking.netpnb.com/error/MaintenancePage.html'],
    maxLoginMode: 'auto',
    loginAttemptLimit: 3,
    maxCaptchaAttempts: 2,
    needs: ['otp', 'captcha'],
    statement: null,
    reader: 'ported',
  },
  {
    // Canara retail net banking (kupraki's capture, 2026-12-15). User ID and password (filled by the
    // app), CAPTCHA, then an OTP (both asked in the app in fully automatic). Every page loads from one origin. Its hidden
    // chat frame (cabprod.gupshup.io) and its fonts and images are not page loads.
    id: 'canara',
    categories: ['banks'],
    displayName: 'Canara Bank',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.userId'), PASSWORD],
    origins: ['https://online.canarabank.bank.in'],
    loginUrl: 'https://online.canarabank.bank.in/',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['otp', 'captcha'],
    statement: null,
    reader: 'ported',
  },
  planned('axis', ['banks'], 'Axis Bank', LOGIN),
  planned('kotak', ['banks'], 'Kotak Mahindra Bank', [field(USERNAME, 'providers.field.crn'), PASSWORD]),
  planned('bank_of_baroda', ['banks'], 'Bank of Baroda', LOGIN),
  planned('union_bank', ['banks'], 'Union Bank of India', LOGIN),
  planned('idfc_first', ['banks'], 'IDFC FIRST Bank', LOGIN),
  // PPF.
  planned('india_post', ['ppf'], 'India Post', LOGIN),
  // NPS: the three record keepers.
  {
    // Protean CRA's subscriber site (kupraki's capture, 2026-12-17). PRAN, password, CAPTCHA and a
    // checkbox; no OTP was asked. In autofill the app types the PRAN and password, the person the
    // CAPTCHA and checkbox. Fully automatic asks the CAPTCHA in the app, ticks the checkbox and taps
    // Submit (adapters/protean.ts). Every page
    // loads from one origin. Its chat, cookie banner, fonts and scripts come from other hosts but
    // are not page loads. The holdings are on Account Statement > Holding Statement.
    id: 'protean_cra',
    categories: ['nps'],
    displayName: 'Protean CRA (NSDL)',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.pran'), PASSWORD],
    origins: ['https://cra.nps-proteantech.in'],
    loginUrl: 'https://cra.nps-proteantech.in/CRA/',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['captcha'],
    statement: null,
    reader: 'ported',
  },
  {
    // KFintech CRA's NPS subscriber site, learned from one signed-in session. NPS only: KFintech's
    // mutual fund site is another site with another login. PRAN,
    // password and CAPTCHA, then an OTP on a page of its own, which opens with an alert saying the
    // OTP was sent. In autofill the app types the PRAN and password; the person does the rest.
    // Fully automatic asks the CAPTCHA and the OTP in the app, taps OK on that alert only, and taps
    // Login and Verify OTP (adapters/kfintech.ts). One CAPTCHA try per run: a wrong CAPTCHA ends the
    // login before the password is sent again. Every page loads from one origin; its chat widget's
    // scripts come from other hosts but are not page loads. The holdings are on the dashboard.
    id: 'kfintech',
    categories: ['nps'],
    displayName: 'KFintech',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.pran'), PASSWORD],
    origins: ['https://nps.kfintech.in'],
    loginUrl: 'https://nps.kfintech.in/Login/Login',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 1,
    needs: ['otp', 'captcha'],
    statement: null,
    reader: 'ported',
  },
  planned('cams', ['mutual_funds', 'nps'], 'CAMS', [field(USERNAME, 'providers.field.emailOrPan'), PASSWORD]),
  // EPF.
  {
    // The EPFO Member Passbook site (kupraki's pick, 2026-12-14). Its own login: UAN, password,
    // CAPTCHA, then an OTP in six boxes. In autofill the app types the UAN and password; the person
    // types the CAPTCHA and OTP and taps Sign In. Fully automatic asks the CAPTCHA and the OTP in the
    // app and does the rest (adapters/epfo.ts).
    id: 'epfo',
    categories: ['epf'],
    displayName: 'EPFO',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.uan'), PASSWORD],
    origins: ['https://passbook.epfindia.gov.in'],
    loginUrl: 'https://passbook.epfindia.gov.in/MemberPassBook/login',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['otp', 'captcha'],
    statement: null,
    reader: 'ported',
  },
  // Brokers and platforms. Groww and Zerodha are kupraki's list.
  {
    // Groww's phone site (kupraki's capture, 2026-12-18, the Android WebView's own user agent). The
    // email, the login password and the Groww PIN (filled by the app; the PIN on Groww's own keypad),
    // and an OTP the person types in the app; no CAPTCHA. The vault's `password` row is the PIN, as
    // before, and `login_password` is the sign-in password. Every page loads from one origin, and the holdings come by XHR from it. The site
    // shows stocks (with ETFs) and mutual funds only: bonds and US stocks stay typed by hand. Its
    // scripts and images come from Groww's asset hosts, not page loads.
    id: 'groww',
    categories: ['mutual_funds', 'stocks', 'gold', 'bonds', 'us_stocks'],
    displayName: 'Groww',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.email'), LOGIN_PASSWORD, field(PASSWORD, 'providers.field.pin')],
    origins: ['https://groww.in'],
    loginUrl: 'https://groww.in/',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['otp'],
    statement: null,
    reader: 'ported',
    typedCategories: ['bonds', 'us_stocks'],
  },
  {
    // Kite on the web (kupraki's capture, 2026-12-18). User ID and password (filled by the app in
    // autofill and auto), then the app code or an SMS or email OTP (asked in the app in auto, typed
    // on the page by the person otherwise); no CAPTCHA. Every page loads from one
    // origin, and the holdings come by XHR from it. Its fonts come from Google's font hosts, not page loads.
    id: 'zerodha',
    categories: ['stocks', 'mutual_funds', 'gold'],
    displayName: 'Zerodha',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.clientId'), PASSWORD],
    origins: ['https://kite.zerodha.com'],
    loginUrl: 'https://kite.zerodha.com/',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['otp'],
    statement: null,
    reader: 'ported',
  },
  {
    // MF Central's investor site (kupraki's capture, 2026-12-19, the Android WebView's own user
    // agent). The PAN and a password (filled by the app in autofill), a reCAPTCHA, then a security
    // question, ticked and typed by the person (it also offers an OTP instead of the password). Every page
    // loads from one origin, and the holdings come by XHR from services.mfcentral.com, which the
    // main-frame origin check does not cover. The reCAPTCHA frames and fonts are not page loads.
    id: 'mf_central',
    categories: ['mutual_funds'],
    displayName: 'MF Central',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.pan'), PASSWORD],
    origins: ['https://app.mfcentral.com'],
    loginUrl: 'https://app.mfcentral.com/investor/signin',
    maintenancePages: [],
    maxLoginMode: 'autofill',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['otp', 'captcha'],
    statement: null,
    reader: 'ported',
  },
  planned('angel_one', ['stocks'], 'Angel One', [field(USERNAME, 'providers.field.clientId'), field(PASSWORD, 'providers.field.pin')]),
  planned('upstox', ['stocks'], 'Upstox', [field(USERNAME, 'providers.field.emailOrPhone'), field(PASSWORD, 'providers.field.pin')]),
  planned('cdsl', ['stocks', 'bonds'], 'CDSL Easi', LOGIN),
  planned('nsdl', ['stocks', 'bonds'], 'NSDL IDeAS', LOGIN),
  planned('wint_wealth', ['bonds'], 'Wint Wealth', [field(USERNAME, 'providers.field.emailOrPhone'), PASSWORD]),
  planned('indmoney', ['us_stocks', 'mutual_funds'], 'INDmoney', [field(USERNAME, 'providers.field.emailOrPhone'), PASSWORD]),
  planned('vested', ['us_stocks'], 'Vested', [field(USERNAME, 'providers.field.email'), PASSWORD]),
  // Life insurers, for endowment plans.
  // Tata AIA logs in with a mobile number or email and the life insured's date of birth (both saved
  // in the vault), then an OTP. ABSLI logs in with the registered mobile, a date of birth and an OTP.
  {
    // The Tata AIA Life customer portal (kupraki's capture, 2026-12-19). The mobile number, email or
    // policy number and the date of birth on one form (both filled by the app), then a 6-digit OTP
    // in six boxes; no CAPTCHA. Every page loads from one origin. Its page configs, images
    // and analytics come from other hosts, not page loads.
    id: 'tata_aia',
    categories: ['endowment'],
    displayName: 'Tata AIA Life',
    method: 'webview',
    secretFields: [field(USERNAME, 'providers.field.emailOrPhone'), DATE_OF_BIRTH],
    origins: ['https://myinsurance.tataaia.com'],
    loginUrl: 'https://myinsurance.tataaia.com/portfolio/login',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 0,
    maxCaptchaAttempts: 0,
    needs: ['otp'],
    statement: null,
    reader: 'ported',
  },
  planned('aditya_birla_sun_life', ['endowment'], 'Aditya Birla Sun Life', [field(USERNAME, 'providers.field.registeredMobile')]),
];

const BY_ID: ReadonlyMap<string, ProviderEntry> = new Map(PROVIDERS.map((p) => [p.id, p]));

export function providerById(id: unknown): ProviderEntry | null {
  return typeof id === 'string' ? (BY_ID.get(id) ?? null) : null;
}

export function categoryById(id: unknown): ProviderCategory | null {
  return PROVIDER_CATEGORIES.find((c) => c.id === id) ?? null;
}

/** The providers Settings offers under a category, in registry order. */
export function providersIn(categoryId: string): ProviderEntry[] {
  return PROVIDERS.filter((p) => p.categories.includes(categoryId));
}

/** The categories the add picker offers: login categories with at least one provider. */
export function pickableCategories(): ProviderCategory[] {
  return PROVIDER_CATEGORIES.filter((c) => c.entry === 'login' && providersIn(c.id).length > 0);
}

/** The categories with no login: their values are typed in by hand. */
export function manualCategories(): ProviderCategory[] {
  return PROVIDER_CATEGORIES.filter((c) => c.entry === 'manual');
}

/**
 * The providers whose values are typed in by hand for now: every one with no reader yet, and a
 * ported one with categories its reader cannot read (typedCategories).
 */
export function typedEntryProviders(): ProviderEntry[] {
  return PROVIDERS.filter((p) => p.reader === 'planned' || (p.typedCategories ?? []).length > 0);
}

/** The registry categories a provider's values are typed in for: all of them while planned, else its typedCategories. */
export function typedRegistryCategories(p: ProviderEntry): readonly string[] {
  return p.reader === 'planned' ? p.categories : p.categories.filter((c) => (p.typedCategories ?? []).includes(c));
}

/** The registry category a saved login is listed under, or null for an unknown provider id. */
export function loginCategory(providerId: unknown): string | null {
  const p = providerById(providerId);
  return p ? homeCategory(p) : null;
}

/** The category a provider's logins are listed under: its first one. */
export function homeCategory(p: ProviderEntry): string {
  return p.categories[0];
}

/** Low to high: how much of the login the refresh does on its own. */
export const LOGIN_MODE_ORDER: readonly LoginMode[] = ['user_types', 'autofill', 'auto'];

/**
 * The login modes Settings offers for a provider: from typing up to the most its reader allows
 * (maxLoginMode). Only a provider with a reader in the Android app gets a choice; any other offers
 * typing alone, and Settings shows no choice for it.
 */
export function offeredLoginModes(p: ProviderEntry): readonly LoginMode[] {
  if (p.method !== 'webview' || p.reader !== 'ported') return ['user_types'];
  return LOGIN_MODE_ORDER.slice(0, LOGIN_MODE_ORDER.indexOf(p.maxLoginMode) + 1);
}

/**
 * The mode a new login starts at: "Fill my login, I tap Login" wherever the provider offers it
 * (kupraki's answer: the vault is there so the app fills the login), typing otherwise. The person
 * taps the site's own Login button, so nothing is submitted without them. Settings writes it on
 * insert; the column default (user_types) stays for rows made any other way.
 */
export function defaultLoginMode(p: ProviderEntry): LoginMode {
  return offeredLoginModes(p).includes('autofill') ? 'autofill' : 'user_types';
}

export function isSecretField(value: unknown): value is SecretField {
  return typeof value === 'string' && (SECRET_FIELDS as readonly string[]).includes(value);
}

/**
 * The one list of providers. Everything else derives from it: the Settings pickers (category
 * first, then provider), the vault's field names (lib/vault/aad.ts), the SQL patterns on
 * provider_logins.provider and provider_login_secrets.field (checked by
 * __tests__/providers/registry.test.ts), and later the Android adapter list and the refresh log
 * allowlist. Add a provider here and nowhere else.
 *
 * Only HDFC and PNB are listed. Their origins, login pages and limits come from BankrollTracker's
 * adapters (src/lib/refresh/adapters/hdfc.ts and pnb.ts at 1d44ecd). kupraki decides which other
 * providers to add.
 */
import type { CategoryKey } from '@/lib/database.types';
import type { MessageKey } from '@/lib/i18n';

/** Every vault field name any provider uses. Each is an AAD field name and a provider_login_secrets.field value. */
export const SECRET_FIELDS = ['username', 'password'] as const;
export type SecretField = (typeof SECRET_FIELDS)[number];

export type ProviderMethod = 'webview' | 'statement' | 'manual';
export type LoginMode = 'user_types' | 'autofill' | 'auto';
export type ProviderNeed = 'otp' | 'captcha';
export type ProviderYield = 'bank_balance' | 'fixed_deposit' | 'holding_value' | 'units' | 'nav' | 'maturity';

/** A registry category: one heading in Settings > Accounts, covering one or more value categories. */
export interface ProviderCategory {
  id: string;
  title: MessageKey;
  /** The value categories (the old app's columns) this heading covers. */
  covers: readonly CategoryKey[];
}

export interface SecretFieldSpec {
  field: SecretField;
  label: MessageKey;
  /** The kind of input: a password field is never shown back. */
  input: 'text' | 'password';
  autoComplete: 'username' | 'current-password' | 'off';
}

export interface ProviderEntry {
  id: string;
  category: string;
  displayName: string;
  method: ProviderMethod;
  secretFields: readonly SecretFieldSpec[];
  /** For webview: exact https origins the provider's pages may load from. */
  origins: readonly string[];
  loginUrl: string | null;
  maintenancePages: readonly string[];
  maxLoginMode: LoginMode;
  loginAttemptLimit: number;
  maxCaptchaAttempts: number;
  needs: readonly ProviderNeed[];
  yields: readonly ProviderYield[];
  /** For statement: accepted files, a password hint (never the password) and the parser. Unused so far. */
  statement: null;
}

/**
 * The 20 value categories, grouped as Settings shows them. Every category is in exactly one
 * group (the registry test checks it against lib/categories.ts).
 */
export const PROVIDER_CATEGORIES: readonly ProviderCategory[] = [
  { id: 'banks', title: 'providers.category.banks', covers: ['bank_balance', 'fixed_deposits'] },
  { id: 'nps', title: 'providers.category.nps', covers: ['nps'] },
  { id: 'epf', title: 'providers.category.epf', covers: ['epf'] },
  { id: 'mutual_funds', title: 'providers.category.mutualFunds', covers: ['equity_mutual_funds', 'debt_mutual_funds'] },
  { id: 'stocks', title: 'providers.category.stocks', covers: ['direct_equity'] },
  { id: 'gold', title: 'providers.category.gold', covers: ['gold_etfs_funds'] },
  { id: 'ppf', title: 'providers.category.ppf', covers: ['ppf'] },
  { id: 'bonds', title: 'providers.category.bonds', covers: ['bonds'] },
  { id: 'us_stocks', title: 'providers.category.usStocks', covers: ['us_stocks'] },
  { id: 'property', title: 'providers.category.property', covers: ['real_estate', 'endowment_plans'] },
  {
    id: 'other',
    title: 'providers.category.other',
    covers: ['esops', 'equity_pms', 'ulip', 'private_equity', 'real_estate_funds', 'structured_products_equity', 'structured_products_debt'],
  },
];

const USERNAME: SecretFieldSpec = { field: 'username', label: 'providers.field.userId', input: 'text', autoComplete: 'off' };
const PASSWORD: SecretFieldSpec = { field: 'password', label: 'providers.field.password', input: 'password', autoComplete: 'off' };

export const PROVIDERS: readonly ProviderEntry[] = [
  {
    id: 'hdfc',
    category: 'banks',
    displayName: 'HDFC Bank',
    method: 'webview',
    secretFields: [{ ...USERNAME, label: 'providers.field.customerId' }, PASSWORD],
    origins: ['https://now.hdfc.bank.in'],
    loginUrl: 'https://now.hdfc.bank.in/retail-app/',
    maintenancePages: [],
    maxLoginMode: 'auto',
    loginAttemptLimit: 3,
    maxCaptchaAttempts: 0,
    needs: ['otp'],
    yields: ['bank_balance', 'fixed_deposit'],
    statement: null,
  },
  {
    id: 'pnb',
    category: 'banks',
    displayName: 'Punjab National Bank',
    method: 'webview',
    secretFields: [USERNAME, PASSWORD],
    origins: ['https://iretail.pnb.bank.in', 'https://ibanking.pnb.bank.in'],
    loginUrl:
      'https://iretail.pnb.bank.in/corp/AuthenticationController?FORMSGROUP_ID__=AuthenticationFG&__START_TRAN_FLAG__=Y' +
      '&__FG_BUTTONS__=LOAD&ACTION.LOAD=Y&AuthenticationFG.LOGIN_FLAG=1&BANK_ID=024',
    maintenancePages: ['https://netbanking.netpnb.com/error/MaintenancePage.html'],
    maxLoginMode: 'auto',
    loginAttemptLimit: 3,
    maxCaptchaAttempts: 2,
    needs: ['otp', 'captcha'],
    yields: ['bank_balance', 'fixed_deposit'],
    statement: null,
  },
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
  return PROVIDERS.filter((p) => p.category === categoryId);
}

/** The categories the add picker offers: only those with at least one provider. */
export function pickableCategories(): ProviderCategory[] {
  return PROVIDER_CATEGORIES.filter((c) => providersIn(c.id).length > 0);
}

export function isSecretField(value: unknown): value is SecretField {
  return typeof value === 'string' && (SECRET_FIELDS as readonly string[]).includes(value);
}

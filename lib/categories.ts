import type { CategoryKey } from '@/lib/database.types';

/**
 * The 20 categories, in the order the old entry form showed them. The SQL
 * check constraints and save_category_values hold the same list
 * (__tests__/db/schema-and-strings.test.ts keeps them in step).
 */
export const HIGH_MEDIUM_RISK_CATEGORIES = [
  'direct_equity',
  'esops',
  'equity_pms',
  'ulip',
  'real_estate',
  'real_estate_funds',
  'private_equity',
  'equity_mutual_funds',
  'structured_products_equity',
  'us_stocks',
] as const satisfies readonly CategoryKey[];

export const LOW_RISK_CATEGORIES = [
  'bank_balance',
  'debt_mutual_funds',
  'endowment_plans',
  'fixed_deposits',
  'nps',
  'epf',
  'ppf',
  'structured_products_debt',
  'gold_etfs_funds',
  'bonds',
] as const satisfies readonly CategoryKey[];

export const CATEGORIES: readonly CategoryKey[] = [...HIGH_MEDIUM_RISK_CATEGORIES, ...LOW_RISK_CATEGORIES];

const CATEGORY_SET: ReadonlySet<string> = new Set(CATEGORIES);

export function isCategory(value: unknown): value is CategoryKey {
  return typeof value === 'string' && CATEGORY_SET.has(value);
}

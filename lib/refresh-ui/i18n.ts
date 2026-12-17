import { t as lookup, type MessageKey } from '@/lib/i18n';
import en from '@/locales/en/translation.json';

const KEYS = new Set(Object.keys(en));

/**
 * The refresh screens build some keys from codes (refresh.error.<code>,
 * refresh.status.<status>). This checks such a key is in the locales file and
 * picks the .one or .other form when a count is given. A key that is not in
 * the file shows a fixed fallback, never the key or a code.
 */
export function rt(key: string, vars?: Record<string, string | number>): string {
  const strVars = vars ? Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, String(v)])) : undefined;
  let k = key;
  if (vars && typeof vars.count === 'number') {
    const form = `${key}.${vars.count === 1 ? 'one' : 'other'}`;
    if (KEYS.has(form)) k = form;
  }
  if (!KEYS.has(k)) return lookup('refresh.error.unknown');
  return lookup(k as MessageKey, strVars);
}

export type RefreshT = typeof rt;

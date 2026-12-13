import en from '@/locales/en/translation.json';

/** Every string a person reads lives in locales/en/translation.json. */
export type MessageKey = keyof typeof en;

const messages: Record<MessageKey, string> = en;

/**
 * Look up a string and fill its {placeholders}. A placeholder with no value
 * is left as it is, so a missing value shows up in review instead of vanishing.
 */
export function t(key: MessageKey, vars?: Record<string, string>): string {
  const text = messages[key];
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? vars[name] : match,
  );
}

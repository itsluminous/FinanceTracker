/**
 * Sharing a Day-wise day as a link. The link holds only the day, never an amount, a name or a
 * token, and the receiver still signs in, unlocks and taps the eye as when they open the app by
 * hand. Android shares through the Diagnostics plugin's share sheet, so no package is added. The
 * web uses the browser's share sheet when it has one, and copies the link otherwise.
 */
import { getDiagnosticsPlugin, isNativeShareAvailable, type DiagnosticsPlugin } from '@/lib/diagnostics/native';
import { copyText, hasWebShare } from '@/lib/diagnostics/share';
import { dayShort } from '@/lib/day-wise';
import { t } from '@/lib/i18n';
import { isNativeApp } from '@/lib/native/platform';
import { PAGES } from '@/lib/routes';
import { parseDayParam } from './link-date';
import { PUBLIC_APP_HOST } from './route-link';

export type DayShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

/**
 * The link to a day. Inside the app it uses the public site, which the app opens as an App Link,
 * because the app's own origin means nothing to the receiver. On the web it uses the site's own
 * origin. Null for anything that is not a real day.
 */
export function shareLinkForDay(day: string, native = isNativeApp(), origin = typeof window === 'undefined' ? '' : window.location.origin): string | null {
  if (parseDayParam(day) === null) return null;
  const base = native ? `https://${PUBLIC_APP_HOST}` : origin;
  return `${base}${PAGES.dayWise}?${new URLSearchParams({ date: day })}`;
}

/** The words that go with the link. */
export function shareTextForDay(day: string): string {
  return t('share.dayText', { date: dayShort(day) });
}

export interface DayShareDeps {
  native?: boolean;
  plugin?: DiagnosticsPlugin;
  webShare?: boolean;
  origin?: string;
  copy?: (text: string) => Promise<boolean>;
}

/** Shares the link to `day`: Android's share sheet, else the browser's, else a copy of the link. */
export async function shareDay(day: string, deps: DayShareDeps = {}): Promise<DayShareResult> {
  const native = deps.native ?? isNativeShareAvailable();
  const url = shareLinkForDay(day, native || isNativeApp(), deps.origin);
  if (url === null) return 'failed';
  const text = shareTextForDay(day);
  const title = t('share.day');
  if (native) {
    try {
      await (deps.plugin ?? getDiagnosticsPlugin()).shareText({ text: `${text}\n${url}`, title });
      return 'shared';
    } catch {
      return 'failed';
    }
  }
  if (deps.webShare ?? hasWebShare()) {
    try {
      await navigator.share({ title, text, url });
      return 'shared';
    } catch (e) {
      // A closed sheet is an AbortError. Some engines raise it as a DOMException that is not an Error.
      if (typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError') return 'cancelled';
      // The browser refused (no user gesture, a blocked frame): copy instead.
    }
  }
  return (await (deps.copy ?? copyText)(url)) ? 'copied' : 'failed';
}

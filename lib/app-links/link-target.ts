/**
 * Keeps a link the person opened while signed out, so sign-in can take them there afterwards.
 * Only the route and a checked date are kept, never the link itself, and the path is rebuilt from
 * them, so nothing stored can send the person anywhere else. The entry lives in sessionStorage
 * (this tab only), is read once, and is dropped after LINK_TTL_MS.
 */
import { parseDayParam } from './link-date';
import { routeForPath, type LinkRoute } from './route-link';
import { PAGES } from '@/lib/routes';

const KEY = 'pf-link-target';
const LINK_TTL_MS = 30 * 60 * 1000;
/** Stands in for a date the link had but that is not a real day, so the note can say so. */
export const UNREADABLE_DATE = 'unreadable';

type Stored = { kind: 'day'; date: string | null; at: number };

function storageOrNull(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** The page a link route opens, built only from checked parts. */
export function pathForRoute(route: LinkRoute): string | null {
  if (route.kind === 'day') {
    if (route.raw === null) return PAGES.dayWise;
    const day = parseDayParam(route.raw);
    return `${PAGES.dayWise}?${new URLSearchParams({ date: day ?? UNREADABLE_DATE })}`;
  }
  if (route.kind === 'unknown') return `${PAGES.home}?${new URLSearchParams({ link: 'unknown' })}`;
  return null;
}

/** Remembers the page at `pathname` + `search` when it is one a link can open. */
export function rememberLinkTarget(pathname: string, search: string, storage: Storage | null = storageOrNull(), now = Date.now()): void {
  const route = routeForPath(pathname, new URLSearchParams(search));
  let value: Stored | null = null;
  if (route.kind === 'day') {
    value = { kind: 'day', date: route.raw === null ? null : (parseDayParam(route.raw) ?? UNREADABLE_DATE), at: now };
  }
  try {
    if (value) storage?.setItem(KEY, JSON.stringify(value));
    else storage?.removeItem(KEY);
  } catch {
    /* No storage: sign-in lands on the usual page. */
  }
}

/** The page to open after sign-in, read once and removed, or null. */
export function takeLinkTarget(storage: Storage | null = storageOrNull(), now = Date.now()): string | null {
  let raw: string | null;
  try {
    raw = storage?.getItem(KEY) ?? null;
    storage?.removeItem(KEY);
  } catch {
    return null;
  }
  if (raw === null || raw.length > 200) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.at !== 'number' || now - v.at < 0 || now - v.at > LINK_TTL_MS) return null;
  if (v.kind === 'day') {
    if (v.date === null) return pathForRoute({ kind: 'day', raw: null });
    if (v.date === UNREADABLE_DATE) return pathForRoute({ kind: 'day', raw: UNREADABLE_DATE });
    if (typeof v.date === 'string' && parseDayParam(v.date) !== null) return pathForRoute({ kind: 'day', raw: v.date });
  }
  return null;
}

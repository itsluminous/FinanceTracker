/**
 * The public host of the website. AppLink.java holds the same value, and
 * __tests__/lib/app-links.test.ts checks that they match.
 */
export const PUBLIC_APP_HOST = 'the-finance-tracker-app.vercel.app';

const MAX_LINK_CHARS = 4096;

/** What a link asks the app to open. Only these pages and only the `date` value are read. */
export type LinkRoute =
  | { kind: 'home' }
  | { kind: 'day'; raw: string | null }
  | { kind: 'unknown' }
  | { kind: 'ignore' };

/**
 * Reads a link handed over by the Android app: only https links to the public site, and from them
 * only the path and the `date` value. Everything else in the link (other query values, the
 * fragment, a port, a user name) is dropped or refused, and the app never loads the link itself,
 * so a link cannot send the app anywhere. The native side has already sent sign-in links to the
 * browser.
 */
export function routeForLink(url: unknown): LinkRoute {
  if (typeof url !== 'string' || url.length > MAX_LINK_CHARS) return { kind: 'ignore' };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { kind: 'ignore' };
  }
  if (u.protocol !== 'https:' || u.hostname !== PUBLIC_APP_HOST || u.port !== '' || u.username !== '' || u.password !== '') {
    return { kind: 'ignore' };
  }
  return routeForPath(u.pathname, u.searchParams);
}

/** The route for a path and its query, for links the app opened with and for the website. */
export function routeForPath(pathname: string, params: URLSearchParams): LinkRoute {
  const path = pathname.replace(/\/+$/, '');
  if (path === '' || path === '/index' || path === '/index.html') return { kind: 'home' };
  if (path === '/day-wise' || path === '/day-wise.html') return { kind: 'day', raw: params.get('date') };
  return { kind: 'unknown' };
}

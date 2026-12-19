/**
 * Saved pages that live OUTSIDE the repo: a provider capture kupraki made and scrubbed, which never
 * goes into git (kupraki, 2026-12-17: no personal information in git, not even scrubbed pages).
 *
 * A local test names an environment variable that the person running it sets to the capture's
 * folder (for example NPS_CAPTURE_DIR=~/repo/nps-capture). Unset, the test is skipped, so CI and
 * every other machine run none of it. The folder is only read, never copied, and the test reports
 * file names and pass or fail, never page text.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** Only these names: a local capture folder, never any other setting. */
const CAPTURE_VAR = /^[A-Z][A-Z0-9_]*_CAPTURE_DIR$/;

/** The capture folder from `envVar`, or null when it is unset. A set path that is not a folder throws. */
export function localCaptureDir(envVar: string): string | null {
  if (!CAPTURE_VAR.test(envVar)) throw new Error('a local capture variable ends in _CAPTURE_DIR');
  const raw = process.env[envVar];
  if (!raw) return null;
  const given = path.resolve(raw.replace(/^~(?=\/|$)/, os.homedir()));
  if (!fs.statSync(given).isDirectory()) throw new Error(`${envVar} is not a folder`);
  // Never a folder inside this repo or any other git checkout: the capture must stay out of git.
  // Links are followed first, so a link to a folder inside the repo is refused too.
  const dir = fs.realpathSync(given);
  const repo = fs.realpathSync(path.resolve(__dirname, '../../..'));
  const same = (a: string, b: string) => (process.platform === 'darwin' || process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (same(dir, repo) || same(dir.slice(0, repo.length + 1), repo + path.sep)) throw new Error(`${envVar} must be outside the repository`);
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) throw new Error(`${envVar} must be outside the repository`);
    if (path.dirname(d) === d) break;
  }
  return dir;
}

/** Every .html file under `dir`, relative to it, sorted. A link anywhere in the folder throws: it could lead into a checkout. */
export function htmlFiles(dir: string): string[] {
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      if (e.isSymbolicLink()) throw new Error('a capture folder holds no links');
      return e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.html') ? [path.join(d, e.name)] : [];
    });
  return walk(dir)
    .map((f) => path.relative(dir, f))
    .sort();
}

/** `describe` when the capture folder is set, `describe.skip` otherwise. */
export function describeLocalCapture(envVar: string, name: string, body: (dir: string) => void): void {
  const dir = localCaptureDir(envVar);
  if (dir === null) {
    describe.skip(`${name} (set ${envVar} to run)`, () => {
      it('needs a local capture', () => {});
    });
    return;
  }
  describe(name, () => body(dir));
}

/** Attributes that carry an element's own name or styling, never page text: kept by the capture's scrub. */
const NAME_ATTRS = new Set(['id', 'name', 'class', 'for', 'type', 'role', 'maxlength', 'autocomplete', 'style', 'width', 'height', 'colspan', 'rowspan', 'border', 'cellpadding', 'cellspacing', 'align', 'valign', 'size', 'tabindex',
  'xmlns', 'language', 'charset', 'bgcolor', 'color', 'face', 'hspace', 'vspace', 'frameborder', 'scrolling', 'marginwidth',
  'marginheight', 'nowrap', 'rel', 'media', 'lang', 'dir', 'http-equiv', 'crossorigin', 'integrity', 'sizes', 'viewbox', 'd',
  'fill', 'stroke', 'stroke-width', 'x', 'y', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'transform', 'version', 'xmlns:xlink',
  // A form field's limits, SVG drawing values, and references to an element's own id (Kite, 2026-12-18).
  'minlength', 'pattern', 'opacity', 'font-size', 'x1', 'x2', 'y1', 'y2', 'aria-controls', 'aria-labelledby', 'aria-describedby',
  // More SVG drawing values, and a form field's numeric limits (Groww, 2026-12-18).
  'fill-opacity', 'stroke-opacity', 'stroke-miterlimit', 'stroke-linecap', 'stroke-linejoin', 'clip-path', 'mask']);
/** A form field's numeric limits: kept only when short (min="0", maxlength-like), else checked as text. */
const LIMIT_ATTRS = new Set(['min', 'max', 'step']);
/**
 * SVG paint values and a text box's row count (MF Central, 2026-12-19): kept only in their own
 * shape (a hex colour, a weight, an offset or opacity, a small count), else checked as text.
 */
const PAINT_ATTRS = new Set(['font-weight', 'stop-color', 'offset', 'stop-opacity', 'rows', 'cols']);
const PAINT_VALUE = /^(?:#[0-9a-f]{3,8}|[0-9]{1,3}(?:\.[0-9]{1,4})?%?)$/i;
/** URL attributes: their path stays, so only the query is checked. */
const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'xlink:href']);
/** SVG geometry: long decimal fractions are drawing precision, so fractions are cut before the identifier checks. */
const SVG_GEOMETRY = new Set(['d', 'transform', 'points', 'viewbox']);
/** A server's per-response random token on its own scripts and styles: never page text, and never checked. */
const NONCE_TAGS = new Set(['SCRIPT', 'LINK', 'STYLE']);
/** Google's sign-in button frame, whose id is a random number per load (gsi_<digits>_<digits>). */
const GSI_FRAME_ID = /^gsi_[0-9]{1,8}_[0-9]{1,8}$/;

/** A URL value as scrubLeaks reads it: the path is kept, the query is checked as text. */
function urlParts(v: string, parts: string[], kept: string[]): void {
  const q = v.indexOf('?');
  if (q >= 0) parts.push(v.slice(q + 1).replace(/SCRUBBED/g, ''));
  kept.push(v);
}

/** What may stand between the groups of a split number: spaces, a tab, a non-breaking space, a dot, an underscore, a dash or a slash. */
const SEP = '[ \\t\\u00a0._/-]+';
/** A number split into groups: a BO ID or Aadhaar in fours, a mobile as 5 and 5, 3, 3 and 4, or 4 and 6. */
const GROUPED = new RegExp(`(?<![0-9])(?:[0-9]{4,5}${SEP}[0-9]{4,6}(?:${SEP}[0-9]{4})*|[0-9]{3}${SEP}[0-9]{3}${SEP}[0-9]{4})(?![0-9])`);

/** Identifiers that may not show anywhere, not even where digits may: an ISIN, a DP ID, a long number, a PAN. */
function idLeaks(text: string, out: Set<string>): void {
  // An ISIN that was not zeroed, with or without letters around it.
  if (/IN[A-Z0-9]{9}[0-9]/.test(text.replace(/IN[A-Z0]0{9}/g, ''))) out.add('isin');
  if (/IN[0-9]{6}/.test(text.replace(/IN0{6}/g, ''))) out.add('dpId');
  // 9 or more digits in a row anywhere, 8 standing alone (a client ID), or a number split into groups.
  const zeroGroups = text.replace(new RegExp(`(?<![0-9])0{3,6}(?:${SEP}0{3,6})+(?![0-9])`, 'g'), '');
  if (
    /(?<![0-9])(?!0+(?![0-9]))[0-9]{9,}(?![0-9])/.test(text) ||
    /(?<![0-9A-Za-z])(?!0+(?![0-9]))[0-9]{8}(?![0-9A-Za-z])/.test(text) ||
    GROUPED.test(zeroGroups)
  ) {
    out.add('longDigitRun');
  }
  // A PAN, also after an underscore or a digit (CAS_<PAN>_0000.pdf).
  if (/(?<![A-Z])[A-Z]{5}(?!0000)[0-9]{4}[A-Z](?![A-Z])/.test(text)) out.add('pan');
}

/** The checks page text must pass: no digit 1 to 9 at all, and no identifier. */
function textLeaks(text: string, out: Set<string>): void {
  if (/[1-9]/.test(text)) out.add('digits');
  idLeaks(text, out);
}

/**
 * The scrub checks a saved page fails, by name only: digits 1 to 9 in text, in any attribute but
 * an element's own name or styling, or in a URL's query; an ISIN or NSDL DP ID that was not zeroed;
 * a script body; an event handler; or a comment. Template content is read too. Never returns page text.
 */
export function scrubLeaks(html: string): string[] {
  // Style bodies are dropped before parsing (captured pages carry megabytes of inline CSS); the
  // walker below never reads style text either.
  const doc = new DOMParser().parseFromString(html.replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2'), 'text/html');
  const out = new Set<string>();
  const parts: string[] = [];
  const kept: string[] = [];
  // From the document itself, so a comment before <html> (a browser's "saved from" line) is seen.
  const roots: Node[] = [doc];
  for (let i = 0; i < roots.length; i += 1) {
    const root = roots[i];
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT | NodeFilter.SHOW_COMMENT);
    for (let n: Node | null = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeType === Node.COMMENT_NODE) out.add('comment');
      else if (n.nodeType === Node.TEXT_NODE) {
        const parent = n.parentElement?.tagName.toUpperCase();
        if (parent === 'SCRIPT') {
          if ((n.textContent ?? '').trim()) out.add('scriptBody');
        } else if (parent !== 'STYLE') parts.push(n.textContent ?? '');
      } else if (n.nodeType === Node.ELEMENT_NODE) {
        const el = n as Element;
        if (el.tagName.toUpperCase() === 'TEMPLATE') roots.push((el as HTMLTemplateElement).content);
        for (const name of el.getAttributeNames()) {
          const a = name.toLowerCase();
          const v = el.getAttribute(name) ?? '';
          const tag = el.tagName.toUpperCase();
          if (/^on/.test(a)) out.add('eventHandler');
          // The path stays, so digits may: only the query must be zeroed. Identifiers may not show anywhere.
          else if (URL_ATTRS.has(a)) urlParts(v, parts, kept);
          // An image set: each candidate is a URL and a size (2x, 640w), so only the URLs' queries are checked.
          else if (a === 'srcset') {
            for (const c of v.split(',')) {
              const [url, size, ...rest] = c.trim().split(/\s+/);
              if (url) urlParts(url, parts, kept);
              if (rest.length > 0 || (size !== undefined && !/^[0-9]{1,5}(?:\.[0-9]{1,2})?[wx]$/.test(size))) parts.push(c);
            }
          } else if (a === 'nonce' && NONCE_TAGS.has(tag)) continue;
          else if (a === 'id' && tag === 'IFRAME' && GSI_FRAME_ID.test(v)) continue;
          else if (a === 'content' && tag === 'META' && (el.getAttribute('http-equiv') || el.getAttribute('name') === 'viewport' || /^msapplication-/i.test(el.getAttribute('name') ?? ''))) kept.push(v);
          // A page's preview image (og:image, twitter:image, image) is a URL to an image file. The
          // capture's scrub masks some of these meta names, so the file type is what is checked.
          else if (a === 'content' && tag === 'META' && /^https:\/\/[^\s?#]+\.(?:png|jpe?g|webp|gif|svg|avif)(?:\?[^\s#]*)?$/i.test(v)) urlParts(v, parts, kept);
          else if (LIMIT_ATTRS.has(a) && /^-?[0-9]{1,2}(?:\.[0-9]{1,2})?$|^0+$/.test(v)) kept.push(v);
          else if (PAINT_ATTRS.has(a) && PAINT_VALUE.test(v.trim())) kept.push(v);
          else if (SVG_GEOMETRY.has(a)) kept.push(v.replace(/\.[0-9]+/g, '.0'));
          else if (NAME_ATTRS.has(a)) kept.push(v);
          else parts.push(v);
        }
      }
    }
  }
  // Each part is checked on its own, as the capture's own scrub check does.
  for (const p of parts) textLeaks(p, out);
  for (const k of kept) idLeaks(k, out);
  return [...out];
}

/**
 * The same checks on a notes file (md, txt) or a manifest (json). Both may hold sizes, timings, step
 * numbers and page numbers, so only identifiers are checked: in a manifest, in every key, string and
 * number. A manifest that does not parse is 'badJson', never the parser's message (it quotes the file).
 */
export function notesLeaks(text: string, kind: 'notes' | 'json' = 'notes'): string[] {
  const out = new Set<string>();
  if (kind === 'notes') {
    idLeaks(text, out);
    return [...out];
  }
  // The raw text too, so a value hidden by a repeated key is still seen.
  idLeaks(text, out);
  try {
    JSON.parse(text, (k, v) => {
      idLeaks(k, out);
      if (typeof v === 'string' || typeof v === 'number') idLeaks(String(v), out);
      return v;
    });
  } catch {
    out.add('badJson');
  }
  return [...out];
}

/**
 * Whether text holds a written date with a digit 1 to 9 in it, the way a date of birth is jotted
 * down: 12-03-1988, 12/03/88, 12_03_1988, 12 03 1988, 12.03.1988, 12–03–1988, 12031988,
 * 19880312, 12th March 1988, 12Mar1988, 12.Mar.1988, March 12, 1988, 1988/03/12, 1988-3-12, or a
 * dashed year-first date before 2025. Only a plausible day (1 to 31) and month (1 to 12, either
 * order) count, and the two separators must match, so a clock time (10-42-07, 10.42, Dec 19
 * 14:36), a version with a 0 in it (4.0.16, 10.0.0.12) and an ISO date followed by a time
 * (2026-12-19_10-42) pass. A version whose parts look like a day, month and year (3.4.17) is
 * flagged, and so are a clock time after a date stamp (2026-12-19_10-12-07) and a recent date
 * written with a month word or slashes (19 Dec 2026, 2026/12/19): the check errs that way. Dashed
 * dates from 2025 on (2026-12-19, 19-12-2026) pass, as do zeroed dates. Separators allow at most one space on each side, so no pattern backtracks on long
 * runs of spaces. Local capture tests only.
 */
export function holdsDayMonthYear(text: string): boolean {
  const months = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])';
  const day = '(?:0?[1-9]|[12][0-9]|3[01])(?:st|nd|rd|th)?';
  const sep = '(?: ?[-/._\u2013] ?| )';
  const ok = (d: number, m: number) => (d >= 1 && d <= 31 && m >= 1 && m <= 12) || (m >= 1 && m <= 31 && d >= 1 && d <= 12);
  const year = (y: string) => y.length === 2 || (y.length === 4 && /^(?:19|20)/.test(y));
  // Day and month, then a year, in numbers. Not the month and day of a date already started
  // (2026-12-19_10-42), and both separators the same.
  // A lookahead, so matches may overlap: a rejected one (42 12 03) does not hide the next (12 03 1988).
  const yr = '(?:19|20)[0-9]{2}[-/._\\u2013]';
  const dmy = new RegExp(`(?<![0-9])(?<!${yr})(?<!${yr}[0-9]{1,2}[-/._\\u2013])(?=([0-9]{1,2})(${sep})([0-9]{1,2})\\2([0-9]{4}|[0-9]{2})(?![0-9]))`, 'g');
  for (const m of text.matchAll(dmy)) if (ok(Number(m[1]), Number(m[3])) && year(m[4]) && !(m[4].length === 4 && Number(m[4]) >= 2025)) return true;
  // Year first. Dashed only before 2025, as a capture's own timestamps are dashed and recent.
  const ymd = /(?<![0-9])((?:19|20)[0-9]{2})([-/._\u2013])([0-9]{1,2})\2([0-9]{1,2})(?![0-9])/g;
  for (const m of text.matchAll(ymd)) {
    if (!ok(Number(m[4]), Number(m[3])) || Number(m[3]) > 12) continue;
    if (m[2] !== '-' || Number(m[1]) < 2025) return true;
  }
  // Run together, also after letters (dob12031988, dob19880312), before 2025.
  for (const m of text.matchAll(/(?<![0-9])([0-9]{8})(?![0-9])/g)) {
    const t = m[1];
    const [d1, m1, y1] = [Number(t.slice(0, 2)), Number(t.slice(2, 4)), Number(t.slice(4))];
    const [y2, m2, d2] = [Number(t.slice(0, 4)), Number(t.slice(4, 6)), Number(t.slice(6))];
    if (y1 >= 1900 && y1 < 2025 && d1 >= 1 && d1 <= 31 && m1 >= 1 && m1 <= 12) return true;
    if (y2 >= 1900 && y2 < 2025 && d2 >= 1 && d2 <= 31 && m2 >= 1 && m2 <= 12) return true;
  }
  const forms = [
    // Day, then a month word, then a year, with or without one separator between them.
    `(?<![0-9])${day} ?(?:of )?[-/.\u2013]? ?${months}\\.? ?[-/.,\u2013]? ?[0-9]{2,4}(?![0-9:])`,
    // A month word, then a day, then a year.
    `(?<![a-z])${months}\\.? ${day} ?,? ?[0-9]{2,4}(?![0-9:])`,
  ];
  return forms.some((f) => new RegExp(f, 'i').test(text));
}

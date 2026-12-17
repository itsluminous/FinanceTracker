/**
 * Zerodha's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from ZERODHA_CAPTURE_DIR, for example:
 *
 *   ZERODHA_CAPTURE_DIR=~/repo/zerodha-capture npx vitest run lib/refresh/__tests__/zerodha-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file.
 */
import * as fs from 'fs';
import * as path from 'path';
import { describeLocalCapture, htmlFiles, notesLeaks, scrubLeaks } from '../testing/local-capture';
import { holdsClientId } from '../adapters/zerodha';

/** Style bodies are dropped first: captured pages carry megabytes of inline CSS and no client ID. */
const withoutStyles = (html: string) => html.replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2');

describeLocalCapture('ZERODHA_CAPTURE_DIR', 'Zerodha real pages', (dir) => {
  const files = htmlFiles(dir);
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name))]));
  const all = walk(dir).filter((f) => path.basename(f) !== '.DS_Store');

  // File names are printed as test titles, so they are checked first and the suite stops on one.
  const named = all.filter((f) => notesLeaks(f).length > 0 || holdsClientId(f));
  if (named.length > 0) throw new Error(`${named.length} file names hold an identifier: rename them`);

  it('has saved pages, and nothing but pages and notes', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(all.filter((f) => !/\.(html|json|md|txt)$/.test(f))).toEqual([]);
  });

  it.each(files)('%s passes the scrub checks', (file) => {
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    const leaks = scrubLeaks(html);
    if (holdsClientId(withoutStyles(html))) leaks.push('clientId');
    expect(leaks).toEqual([]);
  });

  it.each(all.filter((f) => /\.(json|md|txt)$/.test(f)))('%s holds no identifier', (file) => {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const leaks = notesLeaks(text, file.endsWith('.json') ? 'json' : 'notes');
    if (holdsClientId(text)) leaks.push('clientId');
    expect(leaks).toEqual([]);
  });
});

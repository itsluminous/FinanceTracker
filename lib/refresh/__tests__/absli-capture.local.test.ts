/**
 * Aditya Birla Sun Life's real scrubbed pages, checked on kupraki's machine only. They stay in the capture folder
 * (never in git) and this file reads them from ABSLI_CAPTURE_DIR, for example:
 *
 *   ABSLI_CAPTURE_DIR=~/repo/absli-capture npx vitest run lib/refresh/__tests__/absli-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file. The login takes an email or a mobile and a date of birth. The
 * shared scrub checks refuse any digit 1 to 9 in page text, so no page holds a date of birth,
 * mobile or policy number. Notes and the manifest may hold sizes and timings, so they are checked
 * for identifiers and also for a day-month-year date (a date of birth written down by hand).
 * Every file is checked for an email address other than the placeholder.
 */
import * as fs from 'fs';
import * as path from 'path';
import { holdsEmail } from '../adapters/groww';
import { describeLocalCapture, holdsDayMonthYear, htmlFiles, notesLeaks, scrubLeaks } from '../testing/local-capture';

describeLocalCapture('ABSLI_CAPTURE_DIR', 'Aditya Birla Sun Life real pages', (dir) => {
  const files = htmlFiles(dir);
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name))]));
  const all = walk(dir).filter((f) => path.basename(f) !== '.DS_Store');

  // File names are printed as test titles, so they are checked first and the suite stops on one.
  const named = all.filter((f) => notesLeaks(f).length > 0 || holdsEmail(f) || holdsDayMonthYear(f));
  if (named.length > 0) throw new Error(`${named.length} file names hold an identifier: rename them`);

  it('has saved pages, and nothing but pages and notes', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(all.filter((f) => !/\.(html|json|md|txt)$/.test(f))).toEqual([]);
  });

  it.each(files)('%s passes the scrub checks', (file) => {
    const html = fs.readFileSync(path.join(dir, file), 'utf8');
    expect(scrubLeaks(html)).toEqual([]);
    expect(holdsEmail(html)).toBe(false);
  });

  it.each(all.filter((f) => /\.(json|md|txt)$/.test(f)))('%s holds no identifier', (file) => {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    expect(notesLeaks(text, file.endsWith('.json') ? 'json' : 'notes')).toEqual([]);
    expect(holdsEmail(text)).toBe(false);
    expect(holdsDayMonthYear(text)).toBe(false);
  });
});

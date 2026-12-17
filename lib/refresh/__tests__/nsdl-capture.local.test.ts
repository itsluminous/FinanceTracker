/**
 * NSDL IDeAS's real scrubbed pages, checked on kupraki's machine only. They stay in his capture folder
 * (never in git) and this file reads them from NSDL_CAPTURE_DIR, for example:
 *
 *   NSDL_CAPTURE_DIR=~/repo/nsdl-capture npx vitest run lib/refresh/__tests__/nsdl-capture.local.test.ts
 *
 * Unset, everything here is skipped. Failures name the file and the check only, never page text,
 * and nothing here writes a file.
 */
import * as fs from 'fs';
import * as path from 'path';
import { describeLocalCapture, htmlFiles, notesLeaks, scrubLeaks } from '../testing/local-capture';

describeLocalCapture('NSDL_CAPTURE_DIR', 'NSDL IDeAS real pages', (dir) => {
  const files = htmlFiles(dir);
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(dir, path.join(d, e.name))]));
  const all = walk(dir).filter((f) => path.basename(f) !== '.DS_Store');

  // File names are printed as test titles, so they are checked first and the suite stops on one.
  const named = all.filter((f) => notesLeaks(f).length > 0);
  if (named.length > 0) throw new Error(`${named.length} file names hold an identifier: rename them`);

  it('has saved pages, and nothing but pages and notes', () => {
    expect(files.length).toBeGreaterThan(0);
    expect(all.filter((f) => !/\.(html|json|md|txt)$/.test(f))).toEqual([]);
  });

  it.each(files)('%s passes the scrub checks', (file) => {
    expect(scrubLeaks(fs.readFileSync(path.join(dir, file), 'utf8'))).toEqual([]);
  });

  it.each(all.filter((f) => /\.(json|md|txt)$/.test(f)))('%s holds no identifier', (file) => {
    expect(notesLeaks(fs.readFileSync(path.join(dir, file), 'utf8'), file.endsWith('.json') ? 'json' : 'notes')).toEqual([]);
  });
});

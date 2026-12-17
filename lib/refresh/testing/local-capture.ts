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
  const dir = path.resolve(raw.replace(/^~(?=\/|$)/, os.homedir()));
  if (!fs.statSync(dir).isDirectory()) throw new Error(`${envVar} is not a folder`);
  // Never a folder inside this repo: the capture must stay out of git.
  const repo = path.resolve(__dirname, '../../..');
  if (dir === repo || dir.startsWith(repo + path.sep)) throw new Error(`${envVar} must be outside the repository`);
  return dir;
}

/** Every .html file under `dir`, relative to it, sorted. */
export function htmlFiles(dir: string): string[] {
  const walk = (d: string): string[] =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.html') ? [path.join(d, e.name)] : []));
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

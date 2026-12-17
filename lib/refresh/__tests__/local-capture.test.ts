/** The local-capture helper: skipped without its variable, and never a folder inside the repo. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { htmlFiles, localCaptureDir } from '../testing/local-capture';

const VAR = 'PF_TEST_CAPTURE_DIR';

afterEach(() => {
  delete process.env[VAR];
});

describe('local capture folder', () => {
  it('is null when the variable is unset', () => {
    expect(localCaptureDir(VAR)).toBeNull();
  });

  it('reads no variable but a capture folder', () => {
    expect(() => localCaptureDir('NEXT_PUBLIC_SUPABASE_ANON_KEY')).toThrow('_CAPTURE_DIR');
  });

  it('refuses a folder inside the repository', () => {
    process.env[VAR] = path.resolve(__dirname, '../__fixtures__');
    expect(() => localCaptureDir(VAR)).toThrow('outside the repository');
  });

  it('reads a folder outside the repository and lists its pages', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-capture-'));
    fs.mkdirSync(path.join(dir, 'real', 'mobile'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'real', 'mobile', 'b.html'), '<p>0</p>');
    fs.writeFileSync(path.join(dir, 'real', 'a.html'), '<p>0</p>');
    fs.writeFileSync(path.join(dir, 'NOTES.md'), 'notes');
    process.env[VAR] = dir;
    expect(localCaptureDir(VAR)).toBe(path.resolve(dir));
    expect(htmlFiles(dir)).toEqual([path.join('real', 'a.html'), path.join('real', 'mobile', 'b.html')]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

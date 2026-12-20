/** The local-capture helper: skipped without its variable, and never a folder inside the repo. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { holdsDayMonthYear, htmlFiles, localCaptureDir, notesLeaks, scrubLeaks } from '../testing/local-capture';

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
    expect(localCaptureDir(VAR)).toBe(fs.realpathSync(dir));
    expect(htmlFiles(dir)).toEqual([path.join('real', 'a.html'), path.join('real', 'mobile', 'b.html')]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('local capture guards', () => {
  it('refuses a link to a folder inside the repository', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-capture-link-'));
    const link = path.join(tmp, 'capture');
    fs.symlinkSync(path.resolve(__dirname, '../__fixtures__'), link);
    process.env[VAR] = link;
    expect(() => localCaptureDir(VAR)).toThrow('outside the repository');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('refuses a folder inside any git checkout', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-capture-git-'));
    fs.mkdirSync(path.join(tmp, '.git'));
    fs.mkdirSync(path.join(tmp, 'capture'));
    process.env[VAR] = path.join(tmp, 'capture');
    expect(() => localCaptureDir(VAR)).toThrow('outside the repository');
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});

describe('scrub checks on a saved page', () => {
  it('passes a zeroed page', () => {
    expect(scrubLeaks('<table><tr><td>INE000000000</td><td>IN000000</td><td>0,000.00</td></tr></table><input value="">')).toEqual([]);
  });

  it('lets digits stand in form limits, drawing values and id references, but still finds an identifier there', () => {
    expect(scrubLeaks('<input minlength="6" pattern="[0-9]+" aria-controls="menu-45"><svg><line x2="415" y2="110" opacity="1"/></svg><meta name="msapplication-square150x150logo" content="/i/150.png">')).toEqual([]);
    expect(scrubLeaks('<button aria-controls="INEZZ0A01010">x</button>')).toEqual(['isin']);
    expect(scrubLeaks('<meta name="description" content="Since 2010">')).toEqual(['digits']);
  });

  it("lets through SVG drawing values, image sets, nonces, a preview image and Google's sign-in frame, and nothing more", () => {
    const svg = `<svg viewBox="0 0 24 24"><g clip-path="url(#a_1_2)" mask="url(#m_3)" transform="matrix(0.${'7'.repeat(17)},0,0,1,0,0)"><path d="M1.${'3'.repeat(16)} 2z" fill-opacity="0.4" stroke-opacity="0.5" stroke-miterlimit="10"/></g><image xlink:href="data:image/png;base64,SCRUBBED"/></svg>`;
    expect(scrubLeaks(svg)).toEqual([]);
    expect(scrubLeaks('<img srcset="/i/logo-120.png 1x, /i/logo-240.png 2x, /i/w.png 640w"><input max="00000000" min="0" step="1">')).toEqual([]);
    expect(scrubLeaks(`<script nonce="Ab${'12'.repeat(8)}"></script><link nonce="9x"><style nonce="7"></style><iframe id="gsi_12345_678901"></iframe>`)).toEqual([]);
    expect(scrubLeaks('<meta property="og:image" content="https://groww.in/logo-270.png">')).toEqual([]);
    // A long run with no decimal point is still a run; a query, a size word or a nonce elsewhere is still text.
    expect(scrubLeaks(`<svg><path d="M${'12'.repeat(6)} 0"/></svg>`)).toEqual(['longDigitRun']);
    expect(scrubLeaks('<img srcset="/i/a.png?u=42 2x">')).toEqual(['digits']);
    expect(scrubLeaks('<img srcset="/i/a.png 2x for 7">')).toEqual(['digits']);
    expect(scrubLeaks('<div nonce="5">x</div>')).toEqual(['digits']);
    expect(scrubLeaks('<meta property="og:image" content="https://groww.in/a.png?id=42">')).toEqual(['digits']);
    expect(scrubLeaks('<div id="gsi_12345_678901"></div>')).toEqual(['longDigitRun']);
    expect(scrubLeaks('<iframe id="gsi_12345_678901x"></iframe>')).toEqual(['longDigitRun']);
    // A field limit is kept only when short; an amount there is still text.
    expect(scrubLeaks('<input type="number" min="1" max="4523871">')).toEqual(['digits']);
    expect(scrubLeaks('<img srcset="/a.png 987654w">')).toEqual(['digits']);
    expect(scrubLeaks('<meta name="description" content="https://groww.in/plans-2026">')).toEqual(['digits']);
  });

  it('lets through SVG paint values and a text box size in their own shape only', () => {
    expect(scrubLeaks('<svg><text font-weight="700">x</text><stop offset="45%" stop-color="#1a2B3c" stop-opacity="0.5"/></svg><textarea rows="4" cols="40"></textarea>')).toEqual([]);
    expect(scrubLeaks('<svg><text font-weight="1234 paid">x</text></svg>')).toEqual(['digits']);
    expect(scrubLeaks('<svg><stop offset="45,678"/></svg>')).toEqual(['digits']);
    expect(scrubLeaks('<textarea rows="98765"></textarea>')).toEqual(['digits']);
  });

  it('names each leak, even with letters around it and in attributes', () => {
    // Digits zeroed but the issuer letter left: the ISIN still shows which company it is.
    expect(scrubLeaks('<table><tr><td>NAMEINE000A00000Equity</td></tr></table>')).toEqual(['isin']);
    expect(scrubLeaks('<p title="0042">x</p>')).toEqual(['digits']);
    expect(scrubLeaks('<p>IN300000</p>').sort()).toEqual(['digits', 'dpId']);
    expect(scrubLeaks('<script>var a = 0</script><!-- note -->').sort()).toEqual(['comment', 'scriptBody']);
    expect(scrubLeaks('<a href="/p?id=42" data-acct="x">x</a>')).toEqual(['digits']);
    expect(scrubLeaks('<a href="/p" data-acct="0042">x</a>')).toEqual(['digits']);
    expect(scrubLeaks('<button onclick="go()">x</button>')).toEqual(['eventHandler']);
    expect(scrubLeaks('<template><td>0042</td></template>')).toEqual(['digits']);
    expect(scrubLeaks('<table><tr><td id="row12" class="c3" colspan="2">0</td></tr></table>')).toEqual([]);
    expect(scrubLeaks('<svg viewBox="0 0 24 24"><path d="M12 2L2 22"/></svg>')).toEqual([]);
    expect(scrubLeaks(`<table><tr id="row_${'INE000' + 'A00000'}"><td>0</td></tr></table>`)).toEqual(['isin']);
    expect(scrubLeaks(`<a href="/holding/${'12'.repeat(8)}">x</a>`)).toEqual(['longDigitRun']);
    expect(scrubLeaks('<!-- saved from url=(0000)x --><html><body>0</body></html>')).toEqual(['comment']);
    expect(scrubLeaks('<svg><script>var a = 0</script></svg>')).toEqual(['scriptBody']);
  });

  it('checks notes for identifiers but lets sizes and timings through', () => {
    expect(notesLeaks('viewport 390 x 844, ready after 3 s, row 12')).toEqual([]);
    // Made up at run time, so no long number or ISIN sits in the source.
    expect(notesLeaks(`BO ID ${'12'.repeat(8)}`).sort()).toEqual(['longDigitRun']);
    expect(notesLeaks(`isin ${'INE000' + 'A00000'}`)).toEqual(['isin']);
    expect(notesLeaks(`client ${'1234'} ${'5678'}`)).toEqual(['longDigitRun']);
    expect(notesLeaks(`client ${'1234' + '5678'}`)).toEqual(['longDigitRun']);
    expect(notesLeaks('{"file":"real/a.html","viewport":"390 x 844","at":"10:42:07","page":"holding-01"}', 'json')).toEqual([]);
    expect(notesLeaks(`{"title":"${'INE000' + 'A00000'}"}`, 'json')).toEqual(['isin']);
    expect(notesLeaks('build `00ab000c12345678` id')).toEqual([]);
    expect(notesLeaks(`{"boId": ${'12'.repeat(8)}}`, 'json')).toEqual(['longDigitRun']);
    expect(notesLeaks(`{"${'INE000' + 'A00000'}": "page"}`, 'json')).toEqual(['isin']);
    expect(notesLeaks(`file boid${'12'.repeat(8)}.html`)).toEqual(['longDigitRun']);
    expect(notesLeaks(`CAS_${'ABCDE' + '1234F'}_0000.pdf`)).toEqual(['pan']);
    for (const n of [`${'98'}0 000 0000`.replace(/0/g, '7'), `${'1234'}\t${'5678'}`, `${'1234'}.${'5678'}`, `${'1234'} 0000 0000 ${'5678'}`]) expect([n.length > 0, notesLeaks(n)]).toEqual([true, ['longDigitRun']]);
    expect(notesLeaks('0000 0000 0000 0000 and 1366 x 900, 10:42:07, 2026-12-17')).toEqual([]);
    expect(notesLeaks('{"a": 1,}', 'json')).toEqual(['badJson']);
    expect(notesLeaks(`boid_${'1234'}_${'5678'}_${'9012'}.html`)).toEqual(['longDigitRun']);
    expect(notesLeaks(`{"n": "${'12'.repeat(8)}", "n": "x"}`, 'json')).toEqual(['longDigitRun']);
  });

  it('refuses a link inside the capture folder, to a file or a folder, at any depth', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pf-capture-'));
    fs.symlinkSync(path.resolve(__dirname, '../__fixtures__/README.md'), path.join(dir, 'a.html'));
    expect(() => htmlFiles(dir)).toThrow('no links');
    fs.rmSync(path.join(dir, 'a.html'));
    fs.mkdirSync(path.join(dir, 'real'));
    fs.symlinkSync(path.resolve(__dirname, '../__fixtures__'), path.join(dir, 'real', 'more'));
    expect(() => htmlFiles(dir)).toThrow('no links');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('holdsDayMonthYear, the endowment capture tests\' check for a date of birth in notes', () => {
  it('finds a written date with a digit 1 to 9', () => {
    for (const t of ['DOB 12-03-1988', 'born 01/02/99', '7.11.2001', '12 03 1988', '12 Mar 1988', '12th March 1988', '1st Jan 1990', '3-September-1990', 'March 12, 1988', 'Sept. 3 1990', '1988-03-12', '12_03_1988', '12Mar1988', '1988/03/12', '12 - 03 - 1988', 'dob12031988', '2021-05-14', '1988-3-12', 'dob19880312', '12.Mar.1988', '12\u201303\u20131988', '12.03.1988', '03/31/1990', 'state-05_12-03-1988', '1.12-03-1988', 'row 42 12 03 1988'])
      expect(holdsDayMonthYear(t), t).toBe(true);
  });
  it('lets zeroed dates, capture timestamps, sizes and timings through', () => {
    for (const t of ['00-00-0000', '00 Mmm 0000', '0th Mmm 0000', '2026-12-19T10:00:00Z', '2025-01-01', 'took 12 s, 340 KB', 'row 3 of 7', 'step 2 of 5, 30 s', 'decimals 2, 2024', '2026-12-19 10:42', '10-42-07', '2026-12-19_10-42', '2026-12-19 10.42', 'vitest 4.0.16', '10.0.0.12', '0.12 - 0.34 s', '20261219', '13-13-1988', '32/01/1990', 'Dec 19 14:36', '19 Dec 14:36', '19-12-2026'])
      expect(holdsDayMonthYear(t), t).toBe(false);
  });
});

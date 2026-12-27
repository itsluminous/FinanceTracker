import * as fs from 'fs';
import * as path from 'path';

// The stand-in provider page of /dev/refresh-login-modes shows hand-written fixtures, some with
// Google reCAPTCHA frame URLs in them (ICICI's picture puzzle). It must load nothing: no script
// runs in its frame and its CSP allows no request.
describe('dev page /dev/refresh-login-modes stand-in frame', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'app/dev/refresh-login-modes/refresh-login-modes.dev.tsx'), 'utf8');

  it('carries a CSP that allows no request', () => {
    expect(src).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`);
    expect(src).toMatch(/srcDoc=\{FRAME_STYLE \+ html\}/);
  });

  it('runs no script and drops every frame src and link', () => {
    expect(src).toContain('sandbox="allow-same-origin"');
    expect(src).not.toMatch(/sandbox="[^"]*allow-scripts/);
    // One frame element in the page's JSX (the other match is the src-stripping regex).
    expect(src.match(/^\s*<iframe\b/gm)).toHaveLength(1);
    expect(src).toContain(".replace(/(<iframe\\b[^>]*?)\\ssrc=/gi, '$1 data-src=')");
    expect(src).toContain(".replace(/<script\\b[\\s\\S]*?<\\/script>/gi, '')");
  });
});

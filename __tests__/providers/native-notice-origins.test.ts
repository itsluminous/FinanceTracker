import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pnbAdapter } from '@/lib/refresh/adapters/pnb';

// PageDialogs.java keeps PNB's two known notices in native code until that table can move to the
// adapter (code-review.md R1-1). This test stops its origin from drifting from the registry.
describe('native notice table', () => {
  it('names only origins the PNB adapter lists', () => {
    const file = path.join(process.cwd(), 'android/app/src/main/java/com/itsluminous/personalfinance/bankwebview/PageDialogs.java');
    const origins = [...fs.readFileSync(file, 'utf8').matchAll(/"(https:\/\/[^"]+)"/g)].map((m) => m[1]);
    expect(origins.length).toBeGreaterThan(0);
    for (const o of origins) expect(pnbAdapter.origins).toContain(o);
  });
});

/**
 * DEV-ONLY PREVIEW: /dev/refresh-from-settings (under `npm run dev:preview`).
 *
 * Refresh for the logins the person saved in Settings > Accounts of this dev preview, so the
 * whole chain shows in a browser: the login's saved mode, the vault's own unlock prompt, the
 * vault decrypting the saved login, and the fill. Routed only under `next dev` (page.dev.tsx);
 * a build and its static export never contain it. The bank page is the engine's SYNTHETIC
 * example-bank fixture standing in for HDFC: nothing is fetched and no provider site is loaded.
 */
import * as fs from 'fs';
import * as path from 'path';
import { notFound } from 'next/navigation';
import type { FakePage } from '@/lib/refresh/testing/fake-host';
import { RefreshFromSettings } from './refresh-from-settings.dev';

function examplePages(): Record<string, FakePage> {
  const dir = path.join(process.cwd(), 'lib/refresh/__fixtures__/example');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'expected.json'), 'utf8')) as { fixtures: { file: string; url: string; title?: string }[] };
  const pages: Record<string, FakePage> = {};
  for (const f of manifest.fixtures) {
    const file = path.resolve(dir, f.file);
    if (!file.startsWith(dir + path.sep)) continue;
    pages[f.url] = { html: fs.readFileSync(file, 'utf8'), title: f.title ?? '' };
  }
  return pages;
}

export default function RefreshFromSettingsPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <RefreshFromSettings pages={examplePages()} />;
}

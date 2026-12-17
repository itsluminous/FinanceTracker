/**
 * DEV-ONLY PREVIEW: /dev/refresh-preview?state=<scene>&theme=light|dark
 *
 * Routed only under `next dev` (the `dev.tsx` page extension exists only in
 * that phase, lib/dev-preview/page-extensions.ts), so a build and its static
 * export never contain it. The NODE_ENV check is a second guard. The page
 * reads the engine's synthetic example-bank fixtures on the server. Nothing is
 * fetched and no provider site is loaded.
 */
import * as fs from 'fs';
import * as path from 'path';
import { notFound } from 'next/navigation';
import type { FakePage } from '@/lib/refresh/testing/fake-host';
import { RefreshPreviewRoute } from './refresh-preview.dev';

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

export default function RefreshPreviewPage() {
  if (process.env.NODE_ENV !== 'development') notFound();
  return <RefreshPreviewRoute pages={examplePages()} />;
}

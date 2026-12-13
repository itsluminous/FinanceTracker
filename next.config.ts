import path from 'node:path';
import type { NextConfig } from 'next';
import { pageExtensionsFor, previewEnabled } from './lib/dev-preview/page-extensions';

const REAL_CLIENT = '@/lib/db/browser-client';
const FAKE_CLIENT = './lib/dev-preview/fake-browser-client.ts';

export default function nextConfig(phase: string): NextConfig {
  const preview = previewEnabled(phase);
  return {
    // Static export: `next build` writes plain files to out/. Vercel serves
    // them, and a later Android app can carry the same files. There is no
    // server code: the browser talks to Supabase under row level security.
    output: 'export',
    // Dev-only preview pages (page.dev.tsx) exist only under `next dev`.
    pageExtensions: pageExtensionsFor(phase),
    // `npm run dev:preview` runs the real app against an in-memory fake
    // Supabase with made-up families. Never in a build.
    ...(preview
      ? {
          turbopack: { resolveAlias: { [REAL_CLIENT]: FAKE_CLIENT } },
          webpack: (config: { resolve: { alias: Record<string, string> } }) => {
            config.resolve.alias[REAL_CLIENT] = path.resolve(__dirname, FAKE_CLIENT);
            return config;
          },
        }
      : {}),
  };
}

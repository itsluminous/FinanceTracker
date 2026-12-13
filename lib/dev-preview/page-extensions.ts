import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

const DEFAULT_PAGE_EXTENSIONS = ['tsx', 'ts', 'jsx', 'js'];

/**
 * Files named `page.dev.tsx` are dev-only preview routes (made-up data, no
 * Supabase). Only the `next dev` phase treats them as pages, so a build and
 * its static export never contain them. `dev.tsx` comes first so
 * `page.dev.tsx` reads as `page` plus `dev.tsx`. After BankrollTracker's
 * src/lib/dev-preview/page-extensions.ts.
 */
export function pageExtensionsFor(phase: string): string[] {
  return phase === PHASE_DEVELOPMENT_SERVER ? ['dev.tsx', ...DEFAULT_PAGE_EXTENSIONS] : DEFAULT_PAGE_EXTENSIONS;
}

/**
 * The dev preview swaps the real Supabase client for an in-memory fake. It
 * is on only under `next dev` with PF_DEV_PREVIEW=1 (`npm run dev:preview`).
 */
export function previewEnabled(phase: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return phase === PHASE_DEVELOPMENT_SERVER && env.PF_DEV_PREVIEW === '1';
}

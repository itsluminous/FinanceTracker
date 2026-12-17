/**
 * DEV ONLY. Stands in for lib/db/browser-client.ts under `npm run dev:preview`
 * (next.config.ts aliases it in). Same exports, backed by the in-memory fake
 * with made-up families. The fake's data lives in this tab's sessionStorage,
 * so a reload keeps it and closing the tab drops it.
 */
import type { Db } from '@/lib/db/types';
import { FakeSupabase, type FakeState, type FakeStorage } from '@/lib/dev-preview/fake-supabase';
import { previewSeed } from '@/lib/dev-preview/preview-data';

export const BACKEND_KIND: 'supabase' | 'preview' = 'preview';

const STORAGE_KEY = 'pf-dev-preview-state';

const sessionStore: FakeStorage = {
  load() {
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as FakeState) : null;
    } catch {
      return null;
    }
  },
  save(state) {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  },
};

let fake: FakeSupabase | null = null;

export function previewFake(): FakeSupabase {
  fake ??= new FakeSupabase(sessionStore, () => previewSeed({ history: true, typed: true }));
  return fake;
}

export function createBrowserDb(): Db | null {
  return previewFake() as unknown as Db;
}

export async function probeBackend(): Promise<boolean> {
  return !previewFake().snapshot().offline;
}

export async function verifyAccountPassword(email: string, password: string): Promise<boolean> {
  try {
    return previewFake().checkPassword(email, password);
  } catch {
    return false;
  }
}

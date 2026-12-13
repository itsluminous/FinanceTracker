import { describe, expect, it, vi } from 'vitest';
import { forgetLocalSession, signOutEverywhere } from '@/lib/sign-out';
import { SESSION_STORAGE_KEY } from '@/lib/db/session-key';
import type { Db } from '@/lib/db/types';

function dbWith(signOut: () => Promise<{ error: unknown }>): Db {
  return { auth: { signOut } } as unknown as Db;
}

function seeded(): Storage {
  localStorage.clear();
  localStorage.setItem(SESSION_STORAGE_KEY, '{"access_token":"made-up"}');
  localStorage.setItem(`${SESSION_STORAGE_KEY}-code-verifier`, 'made-up');
  localStorage.setItem('finance-tracker-theme', 'dark');
  return localStorage;
}

describe('signOutEverywhere', () => {
  it('reports a server sign out', async () => {
    expect(await signOutEverywhere(dbWith(async () => ({ error: null })), seeded())).toBe('server');
  });

  it('forgets the session on this device when every server call fails', async () => {
    const storage = seeded();
    const result = await signOutEverywhere(dbWith(async () => ({ error: { name: 'AuthRetryableFetchError' } })), storage);
    expect(result).toBe('local');
    expect(storage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(`${SESSION_STORAGE_KEY}-code-verifier`)).toBeNull();
    expect(storage.getItem('finance-tracker-theme')).toBe('dark');
  });

  it('also forgets it when the client throws', async () => {
    const storage = seeded();
    expect(await signOutEverywhere(dbWith(async () => { throw new Error('offline'); }), storage)).toBe('local');
    expect(storage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it('reports failure when the device session cannot be removed', async () => {
    const blocked = { removeItem: () => { throw new Error('blocked'); }, getItem: () => 'x' } as unknown as Storage;
    expect(forgetLocalSession(blocked)).toBe(false);
    expect(await signOutEverywhere(dbWith(async () => ({ error: { status: 500 } })), blocked)).toBe('failed');
  });

  it('gives up on a stalled server and still forgets the device session', async () => {
    vi.useFakeTimers();
    try {
      const storage = seeded();
      const pending = signOutEverywhere(dbWith(() => new Promise(() => {})), storage);
      await vi.advanceTimersByTimeAsync(8001);
      expect(await pending).toBe('local');
      expect(storage.getItem(SESSION_STORAGE_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

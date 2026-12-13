/**
 * verifyAccountPassword answers false only for a rejected password. Offline,
 * rate limited, a server error or a throw is "could not check", so callers do
 * not tell the person a right password is wrong.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const signInWithPassword = vi.fn();
const signOut = vi.fn(async () => ({ error: null }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({ auth: { signInWithPassword, signOut } }),
}));

async function load() {
  vi.resetModules();
  return import('@/lib/db/browser-client');
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'made-up-anon-key');
  signInWithPassword.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe('verifyAccountPassword', () => {
  it('is true for a right password and signs the throwaway client out', async () => {
    signInWithPassword.mockResolvedValue({ data: { user: { id: 'u' } }, error: null });
    const { verifyAccountPassword } = await load();
    await expect(verifyAccountPassword('asha@example.com', 'made-up')).resolves.toBe(true);
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('is false for a rejected password', async () => {
    signInWithPassword.mockResolvedValue({ data: { user: null }, error: { code: 'invalid_credentials', status: 400 } });
    const { verifyAccountPassword } = await load();
    await expect(verifyAccountPassword('asha@example.com', 'made-up')).resolves.toBe(false);
  });

  it('is false for a 400 with no code (an older Auth server rejecting the password)', async () => {
    signInWithPassword.mockResolvedValue({ data: { user: null }, error: { status: 400 } });
    const { verifyAccountPassword } = await load();
    await expect(verifyAccountPassword('asha@example.com', 'made-up')).resolves.toBe(false);
  });

  it.each([
    ['offline', { name: 'AuthRetryableFetchError', status: 0 }],
    ['rate limited', { code: 'over_request_rate_limit', status: 429 }],
    ['a server error', { status: 500 }],
    ['a 400 with another code', { code: 'captcha_failed', status: 400 }],
  ])('throws when %s', async (_name, error) => {
    signInWithPassword.mockResolvedValue({ data: { user: null }, error });
    const { verifyAccountPassword, PasswordCheckFailed } = await load();
    await expect(verifyAccountPassword('asha@example.com', 'made-up')).rejects.toBeInstanceOf(PasswordCheckFailed);
  });

  it('throws when the client throws, and when there is no backend', async () => {
    signInWithPassword.mockRejectedValue(new Error('boom'));
    let mod = await load();
    await expect(mod.verifyAccountPassword('asha@example.com', 'made-up')).rejects.toBeInstanceOf(mod.PasswordCheckFailed);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', '');
    mod = await load();
    await expect(mod.verifyAccountPassword('asha@example.com', 'made-up')).rejects.toBeInstanceOf(mod.PasswordCheckFailed);
  });
});

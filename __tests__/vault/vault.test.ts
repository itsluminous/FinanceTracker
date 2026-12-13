/**
 * The vault itself: round trips, the AAD binding, wrong passphrases, the
 * passphrase rules and the passphrase change. PBKDF2 at 600,000 iterations is
 * slow, so each test derives as few keys as it can.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  changePassphrase,
  createVault,
  fromSecretRow,
  fromVaultKeysRow,
  toSecretRow,
  toVaultKeysRow,
  unlockVault,
  VaultError,
  type UnlockedVault,
  type VaultKeyRecord,
} from '@/lib/vault';
import { checkNewPassphrase } from '@/lib/vault/passphrase-rules';
import { normalizeNewPassphrase } from '@/lib/vault/kdf';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const LOGIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER_LOGIN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const PASS = 'correct horse battery staple';
const SECRET = 'made-up-password-1';

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'resolved';
  } catch (e) {
    return e instanceof VaultError ? e.code : 'other';
  }
}

let record: VaultKeyRecord;
let vault: UnlockedVault;

beforeAll(async () => {
  ({ record, vault } = await createVault(USER, PASS));
}, 30_000);

describe('vault', () => {
  it('stores 600,000 PBKDF2 iterations and a 77-byte wrapped key that fits vault_keys', () => {
    const row = toVaultKeysRow(record);
    expect(row.iterations).toBe(600_000);
    expect(row.kdf).toBe('pbkdf2-sha256');
    expect((row.wrapped_dek.length - 2) / 2).toBe(77);
    expect((row.salt.length - 2) / 2).toBe(16);
    expect((row.wrap_iv.length - 2) / 2).toBe(12);
    expect(fromVaultKeysRow(row)).toEqual(record);
  });

  it('holds a non-extractable data key, and lock() drops it', async () => {
    const { vault: v } = await createVault(USER, PASS);
    const enc = await v.encryptField(LOGIN, 'password', SECRET);
    v.lock();
    expect(v.isLocked()).toBe(true);
    expect(await code(v.decryptField(LOGIN, 'password', enc))).toBe('locked');
    expect(await code(v.encryptField(LOGIN, 'password', SECRET))).toBe('locked');
    // Nothing on the object serialises a key.
    expect(JSON.stringify(v)).not.toMatch(/key|dek/i);
  }, 30_000);

  it('round-trips a field through a provider_login_secrets row', async () => {
    const enc = await vault.encryptField(LOGIN, 'password', SECRET);
    const row = toSecretRow(LOGIN, 'password', enc);
    expect(row.ct).not.toContain(Buffer.from(SECRET).toString('hex'));
    expect(await vault.decryptField(LOGIN, 'password', fromSecretRow(row))).toBe(SECRET);
  });

  it('rejects a ciphertext moved to another login, another field or another user', async () => {
    const enc = await vault.encryptField(LOGIN, 'username', 'made-up-user');
    expect(await code(vault.decryptField(OTHER_LOGIN, 'username', enc))).toBe('decrypt_failed');
    expect(await code(vault.decryptField(LOGIN, 'password', enc))).toBe('decrypt_failed');
    const { vault: other } = await createVault(OTHER_USER, PASS);
    expect(await code(other.decryptField(LOGIN, 'username', enc))).toBe('decrypt_failed');
    // A record moved to another user does not open either.
    expect(await code(unlockVault(OTHER_USER, { ...record, userId: OTHER_USER }, PASS))).toBe('unlock_failed');
  }, 60_000);

  it('rejects a field name the registry does not know, and an empty or oversized value', async () => {
    expect(await code(vault.encryptField(LOGIN, 'pin' as never, SECRET))).toBe('invalid_input');
    expect(await code(vault.encryptField(LOGIN, 'password', ''))).toBe('invalid_input');
    expect(await code(vault.encryptField(LOGIN, 'password', 'x'.repeat(513)))).toBe('invalid_input');
    expect(await code(vault.encryptField('not-a-uuid', 'password', SECRET))).toBe('invalid_input');
  });

  it('fails a wrong passphrase with one code, the same as a tampered record', async () => {
    expect(await code(unlockVault(USER, record, 'wrong horse battery staple'))).toBe('unlock_failed');
    const tampered = { ...record, wrappedDek: Uint8Array.from(record.wrappedDek) };
    tampered.wrappedDek[10] ^= 1;
    expect(await code(unlockVault(USER, tampered, PASS))).toBe('unlock_failed');
    expect(await code(unlockVault(USER, record, ''))).toBe('unlock_failed');
  }, 60_000);

  it('refuses a stored work factor below 600,000', async () => {
    expect(await code(unlockVault(USER, { ...record, iterations: 1000 }, PASS))).toBe('unsupported_version');
  });

  it('changes the passphrase and keeps every saved field readable', async () => {
    const enc = await vault.encryptField(LOGIN, 'password', SECRET);
    const next = await changePassphrase(USER, record, PASS, 'a different long passphrase');
    expect(toVaultKeysRow(next).salt).not.toBe(toVaultKeysRow(record).salt);
    expect(await code(unlockVault(USER, next, PASS))).toBe('unlock_failed');
    const reopened = await unlockVault(USER, next, 'a different long passphrase');
    expect(await reopened.decryptField(LOGIN, 'password', enc)).toBe(SECRET);
    expect(await code(changePassphrase(USER, record, 'not it at all, sorry', 'another long passphrase'))).toBe('unlock_failed');
  }, 90_000);
});

describe('passphrase rules', () => {
  it('needs 14 code points after NFC, counting an emoji or accent as one', () => {
    expect(() => normalizeNewPassphrase('short one')).toThrow(VaultError);
    expect(() => normalizeNewPassphrase(' '.repeat(20))).toThrow(VaultError);
    expect(normalizeNewPassphrase('fourteen chars')).toBe('fourteen chars');
    // e + combining acute is one code point after NFC: 13 of them is too short.
    expect(() => normalizeNewPassphrase('e\u0301'.repeat(13))).toThrow(VaultError);
    expect(normalizeNewPassphrase('e\u0301'.repeat(14))).toBe('\u00e9'.repeat(14));
  });

  it('checks length, the second copy, and that it is not the sign-in password', () => {
    expect(checkNewPassphrase('too short', 'too short', 'pw')).toBe('weak_passphrase');
    expect(checkNewPassphrase(PASS, `${PASS}!`, 'pw')).toBe('passphrase_mismatch');
    expect(checkNewPassphrase(PASS, PASS, '')).toBe('login_password_required');
    expect(checkNewPassphrase(PASS, PASS, PASS)).toBe('same_as_login');
    expect(checkNewPassphrase('caf\u00e9 latte every day', 'cafe\u0301 latte every day', 'cafe\u0301 latte every day')).toBe('same_as_login');
    expect(checkNewPassphrase(PASS, PASS, 'another password')).toBeNull();
  });
});

import { MIN_PASSPHRASE_CODE_POINTS } from './kdf';

/**
 * Checks for a new vault passphrase, run on the device before the vault sees
 * it. The vault enforces the length rule itself. The rule that it must differ
 * from the app's sign-in password lives here, because only the Settings form
 * sees both. The sign-in password is compared here, then sent only to
 * Supabase Auth to check it is the real one. It is never stored or logged. Ported from BankrollTracker
 * (src/lib/settings/passphrase-rules.ts at 1d44ecd).
 */
export type PassphraseProblem = 'weak_passphrase' | 'passphrase_mismatch' | 'login_password_required' | 'same_as_login';

function codePoints(s: string): number {
  return Array.from(s).length;
}

/** True when the two strings are the same after Unicode NFC normalisation. */
export function sameSecret(a: string, b: string): boolean {
  return a.normalize('NFC') === b.normalize('NFC');
}

/** The first problem with a new passphrase, or null. An exact match after NFC counts as the same. */
export function checkNewPassphrase(passphrase: string, confirm: string, loginPassword: string): PassphraseProblem | null {
  const n = passphrase.normalize('NFC');
  if (codePoints(n) < MIN_PASSPHRASE_CODE_POINTS || n.trim().length === 0) return 'weak_passphrase';
  if (!sameSecret(passphrase, confirm)) return 'passphrase_mismatch';
  if (loginPassword.length === 0) return 'login_password_required';
  if (sameSecret(passphrase, loginPassword)) return 'same_as_login';
  return null;
}

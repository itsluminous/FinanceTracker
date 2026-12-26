/**
 * Credentials never pass through the engine as plain text. The engine hands
 * the host an opaque SecretRef, and only the host resolves it, at the moment
 * it types the value into the provider's page. The vault (lib/vault) is read
 * through a SecretResolver (lib/refresh-ui/vault-resolver.ts), at fill time only.
 */

const BRAND: unique symbol = Symbol('SecretRef');
const REDACTED = '[redacted]';

import type { SecretField } from '@/lib/providers/registry';

export type { SecretField };

export interface SecretRef {
  readonly [BRAND]: true;
  readonly loginId: string;
  readonly field: SecretField;
  toString(): string;
  toJSON(): string;
}

export function secretRef(loginId: string, field: SecretField): SecretRef {
  return Object.freeze({
    [BRAND]: true as const,
    loginId,
    field,
    toString: () => REDACTED,
    toJSON: () => REDACTED,
  });
}

export function isSecretRef(value: unknown): value is SecretRef {
  return typeof value === 'object' && value !== null && (value as { [BRAND]?: unknown })[BRAND] === true;
}

/** Turns a SecretRef into the plain value. Implemented by the vault; called only by a host's fill. */
export interface SecretResolver {
  resolve(ref: SecretRef, signal?: AbortSignal): Promise<string>;
}

/**
 * Why a resolver gave no value. The engine ends the step with this code; the
 * message is fixed text and never carries a value, a ciphertext or a cause.
 * - vault_locked: the vault was locked (or the run had no vault); nothing was decrypted.
 * - credentials_unreadable: the stored login could not be read or decrypted
 *   (a changed or damaged row, another key version, a row bound to another
 *   user or login, or no such login). No other value is tried instead.
 * - credentials_missing: the login has no saved value for this field (a login saved before the
 *   provider's form asked for it: Groww's login password, Tata AIA's date of birth). Nothing was
 *   decrypted for it.
 */
export type SecretUnavailableCode = 'vault_locked' | 'credentials_unreadable' | 'credentials_missing';

const UNAVAILABLE_MESSAGES: Readonly<Record<SecretUnavailableCode, string>> = {
  vault_locked: 'The vault is locked, so the saved login was not filled.',
  credentials_unreadable: 'The saved login could not be decrypted, so it was not filled.',
  credentials_missing: 'A field the login needs is not saved, so it was not filled.',
};

export class SecretUnavailableError extends Error {
  readonly code: SecretUnavailableCode;

  constructor(code: SecretUnavailableCode) {
    super(UNAVAILABLE_MESSAGES[code]);
    this.name = 'SecretUnavailableError';
    this.code = code;
    Object.setPrototypeOf(this, SecretUnavailableError.prototype);
  }
}

export { REDACTED };

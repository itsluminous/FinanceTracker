import { concatBytes, u32be, utf8Encode, type Bytes } from './bytes';
import { VaultError } from './errors';
import { isSecretField, type SecretField } from '@/lib/providers/registry';

/**
 * AES-GCM associated data. Every part is length-prefixed (4-byte big-endian)
 * so two different part lists can never encode to the same bytes.
 *
 *   label | purpose | part_1 | ... | part_n      each as  u32be(len) || bytes
 *
 * Ported from BankrollTracker (src/lib/vault/aad.ts at 1d44ecd). The field
 * names come from the provider registry, and the row id is the login's id
 * (provider_logins.id): a ciphertext copied to another login, another field or
 * another user does not decrypt.
 */
const LABEL = 'personal-finance-vault/v1';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validates a UUID and returns its canonical lowercase form (as Postgres prints it). */
export function canonicalUuid(id: unknown): string {
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    throw new VaultError('invalid_input');
  }
  return id.toLowerCase();
}

export function assertFieldName(field: unknown): SecretField {
  if (!isSecretField(field)) throw new VaultError('invalid_input');
  return field;
}

function assertVersion(version: number): void {
  if (!Number.isInteger(version) || version < 0 || version > 255) {
    throw new VaultError('invalid_input');
  }
}

export function encodeAad(purpose: string, parts: Uint8Array[]): Bytes {
  const out: Uint8Array[] = [];
  for (const p of [utf8Encode(LABEL), utf8Encode(purpose), ...parts]) {
    out.push(u32be(p.length), p);
  }
  return concatBytes(...out);
}

/** Binds a field ciphertext to its key version, owner, login row and field name. */
export function fieldAad(version: number, userId: string, rowId: string, field: SecretField): Bytes {
  assertVersion(version);
  return encodeAad('field', [
    Uint8Array.of(version),
    utf8Encode(canonicalUuid(userId)),
    utf8Encode(canonicalUuid(rowId)),
    utf8Encode(assertFieldName(field)),
  ]);
}

/** Binds the wrapped data key to its key version, owner and KDF parameters. */
export function wrapAad(version: number, userId: string, kdf: string, iterations: number, salt: Uint8Array): Bytes {
  assertVersion(version);
  return encodeAad('dek-wrap', [Uint8Array.of(version), utf8Encode(canonicalUuid(userId)), utf8Encode(kdf), u32be(iterations), salt]);
}

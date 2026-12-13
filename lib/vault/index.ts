/**
 * Client-side vault for provider login secrets. WebCrypto only. Nothing here
 * logs, and every error carries a fixed code (errors.ts).
 */
export { VaultError, type VaultErrorCode } from './errors';
export { toBytea, fromBytea } from './bytes';
export { KDF_NAME, KEY_VERSION, MIN_PASSPHRASE_CODE_POINTS, PBKDF2_ITERATIONS } from './kdf';
export {
  MAX_FIELD_BYTES,
  changePassphrase,
  createVault,
  fromSecretRow,
  fromVaultKeysRow,
  keyVersionOf,
  toSecretRow,
  toVaultKeysRow,
  unlockVault,
  type EncryptedField,
  type SecretRowColumns,
  type UnlockedVault,
  type VaultKeyRecord,
  type VaultKeysRow,
} from './vault';
export type { ExtraKeyWrap, ExtraWrapContext } from './extra-wrap';

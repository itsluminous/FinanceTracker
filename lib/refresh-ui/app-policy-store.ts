import type { Db as SupabaseClient } from '@/lib/db/types';
import type { LoginPolicy } from '@/lib/refresh/storage';
import { DbPolicyStore } from './db-policy-store';
import { browserStorage, LocalPolicyStore, type PolicyStore } from './local-policy-store';

type PolicyListener = (loginId: string) => void;
const listeners = new Set<PolicyListener>();

/**
 * Calls `listener` with the login's id after every write to the shared store, whether the write
 * succeeded or not, so a screen showing a login's cap can read it again (Settings, while a run
 * started from the header menu caps the login). Returns the unsubscribe.
 */
export function onLoginPolicyWritten(listener: PolicyListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** DbPolicyStore that tells the listeners after each write. */
class SharedPolicyStore extends DbPolicyStore {
  override async setLoginPolicy(policy: LoginPolicy): Promise<void> {
    try {
      await super.setLoginPolicy(policy);
    } finally {
      for (const l of [...listeners]) {
        try {
          l(policy.loginId);
        } catch {
          // A listener's failure is not the write's.
        }
      }
    }
  }
}

let shared: { client: SupabaseClient; store: DbPolicyStore } | null = null;

/**
 * The one per-login policy store of this app instance: the caps on the
 * bank_logins rows (DbPolicyStore), with this device's cache as a fallback.
 * The refresh engine (through productionRefreshDeps) and Settings (through
 * AppProviders) must use the same instance, so a cap the engine has written
 * but the database has not confirmed yet is seen by both.
 *
 * In the browser the cache uses window.localStorage. During `next build`
 * prerendering it is created with no storage; that copy is never written and
 * never reaches the browser.
 */
export function appPolicyStore(client: SupabaseClient): PolicyStore {
  if (!shared || shared.client !== client) {
    shared = { client, store: new SharedPolicyStore(client, new LocalPolicyStore(browserStorage())) };
  }
  return shared.store;
}

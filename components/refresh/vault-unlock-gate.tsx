'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { UnlockForm } from '@/components/vault/vault-forms';
import type { VaultContextValue } from '@/components/vault/vault-provider';
import { t } from '@/lib/i18n';
import type { VaultUnlock } from '@/lib/refresh-ui/vault-resolver';
import type { UnlockedVault } from '@/lib/vault';

class UnlockClosed extends Error {
  constructor() {
    super('The vault was not unlocked');
    this.name = 'UnlockClosed';
  }
}

/**
 * The refresh asks for the vault only when a login it runs is filled by the app. An unlocked vault
 * is used after the key row is checked again (another device may have reset it). A locked one
 * shows the vault's own unlock form. Closing that form starts nothing. The passphrase never
 * reaches the refresh: only the unlocked vault does, and only for one run.
 */
export function useVaultUnlockGate(vault: VaultContextValue | null): { unlock: VaultUnlock; dialog: ReactNode } {
  const vaultRef = useRef(vault);
  const [pending, setPending] = useState<{ resolve: (v: UnlockedVault) => void; reject: (e: Error) => void } | null>(null);
  const pendingRef = useRef(pending);
  useLayoutEffect(() => {
    vaultRef.current = vault;
    pendingRef.current = pending;
  }, [vault, pending]);

  const unlock = useMemo<VaultUnlock>(
    () => ({
      async requestUnlock() {
        const v = vaultRef.current;
        if (!v || v.status === 'absent' || v.status === 'signed_out') throw new UnlockClosed();
        if (v.getVault()) {
          const current = await v.checkCurrent();
          const open = v.getVault();
          if (current === 'current' && open) return open;
          if (current === 'error') throw new UnlockClosed();
        }
        pendingRef.current?.reject(new UnlockClosed());
        return new Promise<UnlockedVault>((resolve, reject) => setPending({ resolve, reject }));
      },
    }),
    [],
  );

  const status = vault?.status;
  useEffect(() => {
    if (!pending || status !== 'unlocked') return;
    const open = vaultRef.current?.getVault();
    if (!open) return;
    pending.resolve(open);
    // The ask is answered once the vault this hook reads has unlocked.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPending(null);
  }, [pending, status]);

  // A run nobody can unlock for never waits: the gate going away closes the ask.
  useEffect(() => () => pendingRef.current?.reject(new UnlockClosed()), []);

  const dialog = (
    <Dialog
      open={pending !== null}
      onOpenChange={(open) => {
        if (open || !pending) return;
        pending.reject(new UnlockClosed());
        setPending(null);
      }}
    >
      <DialogContent className="max-w-md bg-card" data-testid="refresh-vault-unlock">
        <DialogHeader>
          <DialogTitle>{t('vault.unlockTitle')}</DialogTitle>
          <DialogDescription>{t('refresh.vaultAsk')}</DialogDescription>
        </DialogHeader>
        {pending && vault && <UnlockForm />}
      </DialogContent>
    </Dialog>
  );
  return { unlock, dialog };
}

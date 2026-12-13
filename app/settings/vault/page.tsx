'use client';

import { VaultSettings } from '@/components/settings/vault-settings';
import { SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > Vault: the passphrase that locks your provider logins. */
export default function Page() {
  useDocumentTitle(t('settings.vault'));
  return (
    <SettingsShell selected="vault">
      <VaultSettings />
    </SettingsShell>
  );
}

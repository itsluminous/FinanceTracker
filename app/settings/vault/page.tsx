'use client';

import { ComingSoon, SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > Vault. The vault and app lock task fills this page in. */
export default function VaultPage() {
  useDocumentTitle(t('settings.vault'));
  return (
    <SettingsShell selected="vault">
      <ComingSoon page="settings.vault" body="settings.soon.vault" />
    </SettingsShell>
  );
}

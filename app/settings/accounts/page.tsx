'use client';

import { ComingSoon, SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > Accounts. The vault and app lock task fills this page in. */
export default function AccountsPage() {
  useDocumentTitle(t('settings.accounts'));
  return (
    <SettingsShell selected="accounts">
      <ComingSoon page="settings.accounts" body="settings.soon.accounts" />
    </SettingsShell>
  );
}

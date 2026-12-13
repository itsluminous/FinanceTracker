'use client';

import { AccountsSettings } from '@/components/settings/accounts-settings';
import { SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > Accounts: your provider logins, grouped by category. */
export default function Page() {
  useDocumentTitle(t('settings.accounts'));
  return (
    <SettingsShell selected="accounts">
      <AccountsSettings />
    </SettingsShell>
  );
}

'use client';

import { ComingSoon, SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > App lock. The vault and app lock task fills this page in. */
export default function AppLockPage() {
  useDocumentTitle(t('settings.appLock'));
  return (
    <SettingsShell selected="appLock">
      <ComingSoon page="settings.appLock" body="settings.soon.appLock" />
    </SettingsShell>
  );
}

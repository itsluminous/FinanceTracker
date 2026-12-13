'use client';

import { AppLockSettings } from '@/components/settings/app-lock-settings';
import { SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > App lock. */
export default function Page() {
  useDocumentTitle(t('settings.appLock'));
  return (
    <SettingsShell selected="appLock">
      <AppLockSettings />
    </SettingsShell>
  );
}

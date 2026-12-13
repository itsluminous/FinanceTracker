'use client';

import { ComingSoon, SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > Refresh logs. The vault and app lock task fills this page in. */
export default function RefreshLogsPage() {
  useDocumentTitle(t('settings.refreshLogs'));
  return (
    <SettingsShell selected="refreshLogs">
      <ComingSoon page="settings.refreshLogs" body="settings.soon.refreshLogs" />
    </SettingsShell>
  );
}

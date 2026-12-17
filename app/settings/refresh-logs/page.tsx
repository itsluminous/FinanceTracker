'use client';

import { RefreshLogsView } from '@/components/settings/refresh-logs-view';
import { SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > Refresh logs: refreshes that did not finish, each with a preview before it is shared. */
export default function RefreshLogsPage() {
  useDocumentTitle(t('settings.refreshLogs'));
  return (
    <SettingsShell selected="refreshLogs">
      <RefreshLogsView />
    </SettingsShell>
  );
}

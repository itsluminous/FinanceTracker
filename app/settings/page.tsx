'use client';

import { FamilySettings } from '@/components/settings/family-settings';
import { SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings. A list on a phone. On a desktop the list sits beside Family. */
export default function SettingsPage() {
  useDocumentTitle(t('settings.title'));
  return (
    <SettingsShell selected={null}>
      <FamilySettings />
    </SettingsShell>
  );
}

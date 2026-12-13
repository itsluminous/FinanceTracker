'use client';

import { FamilySettings } from '@/components/settings/family-settings';
import { SettingsShell } from '@/components/settings/settings-shell';
import { t } from '@/lib/i18n';
import { useDocumentTitle } from '@/lib/use-document-title';

/** Settings > Family: admins manage the family, members see it and can leave. */
export default function FamilySettingsPage() {
  useDocumentTitle(t('settings.family'));
  return (
    <SettingsShell selected="family">
      <FamilySettings />
    </SettingsShell>
  );
}

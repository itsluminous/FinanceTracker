'use client';

import { createContext, useContext, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, FileText, KeyRound, Landmark, ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import { AppHeader } from '@/components/app-header';
import { useAppLockOptional } from '@/components/app-lock/app-lock-provider';
import { useVaultOptional } from '@/components/vault/vault-provider';
import { useFamilyMembers, type FamilyMembers } from '@/hooks/use-family-members';
import { t, type MessageKey } from '@/lib/i18n';
import { PAGES } from '@/lib/routes';
import { cn } from '@/lib/utils';

export type SettingsPageKey = 'accounts' | 'appLock' | 'vault' | 'refreshLogs' | 'family';

const ROWS: { key: SettingsPageKey; href: string; icon: LucideIcon; title: MessageKey }[] = [
  { key: 'accounts', href: PAGES.settingsAccounts, icon: Landmark, title: 'settings.accounts' },
  { key: 'appLock', href: PAGES.settingsAppLock, icon: ShieldCheck, title: 'settings.appLock' },
  { key: 'vault', href: PAGES.settingsVault, icon: KeyRound, title: 'settings.vault' },
  { key: 'refreshLogs', href: PAGES.settingsRefreshLogs, icon: FileText, title: 'settings.refreshLogs' },
  { key: 'family', href: PAGES.settingsFamily, icon: Users, title: 'settings.family' },
];

interface SettingsContextValue {
  family: FamilyMembers;
  reload: () => Promise<void>;
  refresh: () => Promise<boolean>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

/** The family data the Settings pages share. Only inside SettingsShell. */
export function useSettingsFamily(): SettingsContextValue {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useSettingsFamily is used outside SettingsShell');
  return value;
}

function familyStatus(family: FamilyMembers): string {
  if (family.kind === 'loading') return t('settings.loading');
  if (family.kind === 'error') return t('settings.loadFailed');
  const active = family.members.filter((m) => m.status === 'active').length;
  const invited = family.members.filter((m) => m.status === 'invited').length;
  const members = t(active === 1 ? 'count.member.one' : 'count.member.other', { count: String(active) });
  if (invited === 0) return t('settings.familyStatus', { family: family.membership.familyName, members });
  const invites = t(invited === 1 ? 'count.invite.one' : 'count.invite.other', { count: String(invited) });
  return t('settings.familyStatusInvites', { family: family.membership.familyName, members, invites });
}

/**
 * Settings, Look 2. On a phone, /settings is a list of rows and each row
 * opens its own page. On a desktop the list stays on the left and the open
 * page fills the right. /settings opens Family there.
 */
export function SettingsShell({ selected, children }: { selected: SettingsPageKey | null; children: ReactNode }) {
  const { data, reload, refresh } = useFamilyMembers();
  const vault = useVaultOptional();
  const appLock = useAppLockOptional();
  const status: Record<SettingsPageKey, string> = {
    accounts: t('settings.status.accounts'),
    appLock: appLock ? (appLock.active ? t('settings.status.appLockOn') : t('settings.status.appLockOff')) : t('settings.loading'),
    vault: vault ? t(`vault.status.${vault.status}`) : t('settings.loading'),
    refreshLogs: t('settings.status.refreshLogs'),
    family: familyStatus(data),
  };
  // At desktop width, /settings shows Family on the right.
  const highlighted = selected ?? 'family';

  return (
    <SettingsContext.Provider value={{ family: data, reload, refresh }}>
      <div className="min-h-screen bg-background">
        <AppHeader back={{ href: PAGES.home, label: t('common.back') }} />
        <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:grid lg:grid-cols-[340px_minmax(0,1fr)] lg:gap-6 lg:px-8 lg:py-7">
          <nav aria-labelledby="settings-title" className={cn(selected && 'hidden lg:block')}>
            <h1 id="settings-title" className="mb-4 text-[22px] font-bold">
              {t('settings.title')}
            </h1>
            <ul className="overflow-hidden rounded-lg border border-border bg-card shadow-sm">
              {ROWS.map((row) => {
                const Icon = row.icon;
                const current = row.key === highlighted;
                return (
                  <li key={row.key} className="border-b border-border last:border-b-0">
                    <Link
                      href={row.href}
                      aria-current={selected === row.key ? 'page' : undefined}
                      className={cn(
                        'flex min-h-16 items-center gap-3 px-4 py-3 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                        current && 'lg:bg-brand-soft lg:shadow-[inset_3px_0_0_hsl(var(--brand))]',
                      )}
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand" aria-hidden="true">
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold leading-tight">{t(row.title)}</span>
                        <span className={cn('block text-[13px] text-muted-foreground', current && 'lg:text-foreground')}>
                          {status[row.key]}
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className={cn('min-w-0', !selected && 'hidden lg:block')}>
            {selected && (
              <Link
                href={PAGES.settings}
                className="-ml-2 mb-2 inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring lg:hidden"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                {t('settings.title')}
              </Link>
            )}
            <section className="rounded-lg border border-border bg-card p-5 shadow-sm sm:p-6">{children}</section>
          </div>
        </main>
      </div>
    </SettingsContext.Provider>
  );
}

/** A page another task fills in later. */
export function ComingSoon({ page, body }: { page: MessageKey; body: MessageKey }) {
  return (
    <div className="space-y-2">
      <h1 className="text-[22px] font-bold">{t(page)}</h1>
      <p className="inline-flex rounded-full border border-dashed border-muted-foreground px-2.5 py-0.5 text-xs font-semibold">
        {t('common.comingSoon')}
      </p>
      <p className="text-muted-foreground">{t(body)}</p>
    </div>
  );
}

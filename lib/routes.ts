/** Pages behind sign-in, beyond the landing routes in lib/landing.ts. Ids go in ?id= (static export). */
export const PAGES = {
  home: '/',
  member: '/member',
  myValues: '/values',
  invitations: '/invitations',
  settings: '/settings',
  settingsAccounts: '/settings/accounts',
  settingsAppLock: '/settings/app-lock',
  settingsVault: '/settings/vault',
  settingsRefreshLogs: '/settings/refresh-logs',
  settingsFamily: '/settings/family',
  /** Every value on one day. Linked from the 3-dot menu while FEATURES.dayWise is on. */
  dayWise: '/day-wise',
} as const;

export function memberPage(memberId: string): string {
  return `${PAGES.member}?id=${encodeURIComponent(memberId)}`;
}

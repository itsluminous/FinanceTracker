'use client';

import Link from 'next/link';
import { ChevronLeft, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BalanceVisibilityToggle } from '@/components/balance-visibility-toggle';
import { HeaderMenu, type MenuAction } from '@/components/header-menu';
import { t } from '@/lib/i18n';
import { PAGES } from '@/lib/routes';

/**
 * The top bar of every signed-in page: the app name (or a Back link), the
 * eye button and the 3-dot menu. Nothing else, so the header stays quiet.
 */
export function AppHeader({
  back,
  showEye = true,
  menuActions,
}: {
  back?: { href: string; label: string };
  showEye?: boolean;
  /** Items this page adds to the 3-dot menu. */
  menuActions?: readonly MenuAction[];
}) {
  return (
    <header className="border-b border-border">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-4 sm:px-6 lg:px-8">
        {back ? (
          <Button asChild variant="ghost" className="-ml-2 px-2">
            <Link href={back.href}>
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              <span>{back.label}</span>
            </Link>
          </Button>
        ) : (
          <Link
            href={PAGES.home}
            className="flex min-h-11 items-center gap-2 rounded-md text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand text-brand-foreground" aria-hidden="true">
              <Wallet className="h-4 w-4" />
            </span>
            <span>{t('app.title')}</span>
          </Link>
        )}
        <div className="flex-1" />
        {showEye && <BalanceVisibilityToggle />}
        <HeaderMenu actions={menuActions} />
      </div>
    </header>
  );
}

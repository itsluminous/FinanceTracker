'use client';

import { useId, useRef, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useTheme } from 'next-themes';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { CalendarDays, EllipsisVertical, type LucideIcon, Monitor, Moon, Power, RefreshCw, Settings, Sun, SunMoon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { AppRefresh } from '@/components/refresh/app-refresh';
import { REFRESH_LABEL_KEY } from '@/components/refresh/refresh-button';
import type { RefreshBadge } from '@/hooks/use-refresh-controller';
import { useSignOut } from '@/hooks/use-sign-out';
import { FEATURES } from '@/lib/features';
import { leaveThen } from '@/lib/leave-guard';
import { t, type MessageKey } from '@/lib/i18n';
import { PAGES } from '@/lib/routes';
import { useHydrated } from '@/lib/use-hydrated';
import { cn } from '@/lib/utils';

const ITEM = 'min-h-11 gap-3 px-3 text-sm';

/**
 * The 3-dot menu, after BankrollTracker's header-menu.tsx: Refresh balances,
 * (Day-wise data behind FEATURES.dayWise), Settings, the Theme row, then Log out.
 * Refresh balances belongs to the signed-in user (AppRefresh). In a browser its
 * dialog says the refresh runs in the Android app. Log out and the dialog's add
 * by hand button ask the page first, so a page with unsaved changes can offer to
 * keep them.
 */
export function HeaderMenu({ dayWise = FEATURES.dayWise, actions = [] }: { dayWise?: boolean; actions?: readonly MenuAction[] }) {
  return (
    <AppRefresh>{({ badge, openRefresh }) => <MenuBody dayWise={dayWise} badge={badge} openRefresh={openRefresh} actions={actions} />}</AppRefresh>
  );
}

/**
 * The menu itself. Refresh balances starts the refresh at once (the dialog opens after the menu
 * has closed and given focus back). While a refresh runs, needs the person or partly failed, the
 * row says so and the 3-dot button carries a dot.
 */
/** An item a page adds to the menu, shown after Day-wise data (Share this day on Day-wise). */
export interface MenuAction {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
}

export function MenuBody({
  dayWise,
  badge,
  openRefresh,
  actions = [],
}: {
  dayWise: boolean;
  badge: RefreshBadge;
  openRefresh: () => void;
  actions?: readonly MenuAction[];
}) {
  const signOut = useSignOut();
  const trigger = useRef<HTMLButtonElement>(null);
  const refreshChosen = useRef(false);
  const refreshLabel = t(REFRESH_LABEL_KEY[badge] as MessageKey);
  const dot = badge === 'needs_you' || badge === 'partial';
  const moreLabel = dot ? t('header.moreWithStatus', { status: refreshLabel }) : t('header.more');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button ref={trigger} variant="outline" size="icon" className="relative" aria-label={moreLabel} title={moreLabel} data-badge={badge}>
          <EllipsisVertical className="h-4 w-4" aria-hidden="true" />
          {dot && (
            <span
              aria-hidden="true"
              data-testid="menu-badge"
              className={cn('absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full ring-2 ring-background', badge === 'needs_you' ? 'bg-brand' : 'bg-destructive')}
            />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-64 bg-popover"
        onCloseAutoFocus={(event) => {
          if (!refreshChosen.current) return;
          refreshChosen.current = false;
          event.preventDefault();
          trigger.current?.focus();
          openRefresh();
        }}
      >
        <DropdownMenuItem
          className={ITEM}
          onSelect={() => {
            refreshChosen.current = true;
          }}
        >
          <RefreshCw className={cn(badge === 'running' && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
          <span>{refreshLabel}</span>
        </DropdownMenuItem>
        {dayWise && (
          <DropdownMenuItem asChild className={ITEM}>
            <Link href={PAGES.dayWise}>
              <CalendarDays aria-hidden="true" />
              <span>{t('menu.dayWise')}</span>
            </Link>
          </DropdownMenuItem>
        )}
        {actions.map(({ label, icon: Icon, onSelect, disabled }) => (
          <DropdownMenuItem key={label} className={ITEM} disabled={disabled} onSelect={onSelect}>
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem asChild className={ITEM}>
          <Link href={PAGES.settings}>
            <Settings aria-hidden="true" />
            <span>{t('menu.settings')}</span>
          </Link>
        </DropdownMenuItem>
        <ThemeRow />
        <DropdownMenuSeparator className="bg-border" />
        <DropdownMenuItem className={ITEM} onSelect={() => leaveThen(() => void signOut())}>
          <Power aria-hidden="true" />
          <span>{t('menu.logout')}</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** ArrowLeft and ArrowRight move between the theme buttons. The menu's own arrow keys are up and down. */
function moveAlongRow(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const next = event.key === 'ArrowLeft' ? event.currentTarget.previousElementSibling : event.currentTarget.nextElementSibling;
  if (next instanceof HTMLElement) {
    event.preventDefault();
    next.focus();
  }
}

const THEMES: { value: 'system' | 'light' | 'dark'; icon: typeof Sun; label: MessageKey }[] = [
  { value: 'system', icon: Monitor, label: 'theme.system' },
  { value: 'light', icon: Sun, label: 'theme.light' },
  { value: 'dark', icon: Moon, label: 'theme.dark' },
];

/** System, Light and Dark as three icon buttons. Picking one keeps the menu open, so the change shows at once. */
function ThemeRow() {
  const { theme, setTheme } = useTheme();
  const hydrated = useHydrated();
  const labelId = useId();
  // next-themes knows the stored choice only in the browser.
  const current = hydrated ? (theme ?? 'system') : 'system';
  return (
    <div className="flex min-h-11 items-center gap-3 px-3 py-1 text-sm">
      <SunMoon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span id={labelId}>{t('menu.theme')}</span>
      <DropdownMenuPrimitive.RadioGroup
        aria-labelledby={labelId}
        value={current}
        onValueChange={setTheme}
        className="ml-auto flex gap-0.5 rounded-md bg-muted p-0.5"
      >
        {THEMES.map(({ value, icon: Icon, label }) => (
          <DropdownMenuPrimitive.RadioItem
            key={value}
            value={value}
            aria-label={t(label)}
            title={t(label)}
            textValue={t(label)}
            onSelect={(event) => event.preventDefault()}
            onKeyDown={moveAlongRow}
            className={cn(
              'flex h-8 w-9 cursor-default select-none items-center justify-center rounded-sm text-foreground outline-none',
              'data-[state=checked]:bg-background data-[state=checked]:shadow-sm data-[state=checked]:ring-1 data-[state=checked]:ring-border',
              'data-[state=unchecked]:focus:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=checked]:focus:ring-2 data-[state=checked]:focus:ring-ring',
            )}
          >
            <Icon className="h-4 w-4" aria-hidden="true" />
          </DropdownMenuPrimitive.RadioItem>
        ))}
      </DropdownMenuPrimitive.RadioGroup>
    </div>
  );
}

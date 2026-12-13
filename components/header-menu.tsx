'use client';

import { useId, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTheme } from 'next-themes';
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { CalendarDays, EllipsisVertical, Monitor, Moon, Power, RefreshCw, Settings, Sun, SunMoon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useSignOut } from '@/hooks/use-sign-out';
import { FEATURES } from '@/lib/features';
import { t, type MessageKey } from '@/lib/i18n';
import { PAGES } from '@/lib/routes';
import { useHydrated } from '@/lib/use-hydrated';
import { cn } from '@/lib/utils';

const ITEM = 'min-h-11 gap-3 px-3 text-sm';

/**
 * The 3-dot menu, after BankrollTracker's header-menu.tsx: Refresh balances,
 * (Day-wise data when that page exists), Settings, the Theme row, then Log out.
 * The web cannot read banks, so Refresh balances opens a short note that
 * the refresh runs in the Android app.
 */
export function HeaderMenu({ dayWise = FEATURES.dayWise }: { dayWise?: boolean }) {
  const router = useRouter();
  const signOut = useSignOut();
  const trigger = useRef<HTMLButtonElement>(null);
  // The note opens only after the menu has closed and given focus back.
  const refreshChosen = useRef(false);
  const [refreshOpen, setRefreshOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="outline" size="icon" aria-label={t('header.more')} title={t('header.more')}>
            <EllipsisVertical className="h-4 w-4" aria-hidden="true" />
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
            setRefreshOpen(true);
          }}
        >
          <DropdownMenuItem
            className={ITEM}
            onSelect={() => {
              refreshChosen.current = true;
            }}
          >
            <RefreshCw aria-hidden="true" />
            <span>{t('menu.refresh')}</span>
          </DropdownMenuItem>
          {dayWise && (
            <DropdownMenuItem asChild className={ITEM}>
              <Link href={PAGES.dayWise}>
                <CalendarDays aria-hidden="true" />
                <span>{t('menu.dayWise')}</span>
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild className={ITEM}>
            <Link href={PAGES.settings}>
              <Settings aria-hidden="true" />
              <span>{t('menu.settings')}</span>
            </Link>
          </DropdownMenuItem>
          <ThemeRow />
          <DropdownMenuSeparator className="bg-border" />
          <DropdownMenuItem className={ITEM} onSelect={() => void signOut()}>
            <Power aria-hidden="true" />
            <span>{t('menu.logout')}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={refreshOpen} onOpenChange={setRefreshOpen}>
        <DialogContent className="max-w-md bg-card">
          <DialogHeader>
            <DialogTitle>{t('refresh.webTitle')}</DialogTitle>
            <DialogDescription>{t('refresh.webBody')}</DialogDescription>
          </DialogHeader>
          <p className="text-sm">{t('refresh.webByHand')}</p>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setRefreshOpen(false)}>
              {t('common.close')}
            </Button>
            <Button
              className="bg-brand text-brand-foreground hover:bg-brand/90"
              onClick={() => {
                setRefreshOpen(false);
                router.push(PAGES.myValues);
              }}
            >
              {t('home.addValues')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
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

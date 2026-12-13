'use client';

import Link from 'next/link';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { Check, TrendingDown, TrendingUp } from 'lucide-react';
import { useBalanceVisibility } from '@/components/balance-visibility';
import { Money } from '@/components/money';
import type { FamilyMember } from '@/lib/db/members';
import type { SeriesPoint, TrendRange } from '@/lib/home-data';
import { t, type MessageKey } from '@/lib/i18n';
import { formatInr, percentOf } from '@/lib/money';
import { memberPage } from '@/lib/routes';
import { cn } from '@/lib/utils';

export function Avatar({ name, size = 'sm' }: { name: string; size?: 'sm' | 'md' }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-secondary font-bold text-secondary-foreground',
        size === 'sm' ? 'h-7 w-7 text-xs' : 'h-9 w-9 text-sm',
      )}
      aria-hidden="true"
    >
      {name.trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

/** The large total, and how it moved over the picked range. */
export function TotalBlock({
  eyebrow,
  totalPaise,
  points,
  range,
}: {
  eyebrow: string;
  totalPaise: number;
  points: readonly SeriesPoint[];
  range: TrendRange;
}) {
  const { balancesVisible } = useBalanceVisibility();
  const phrase = t(`range.${range}.phrase` as MessageKey);
  let delta: { key: MessageKey; up: boolean | null; amount: number } | null = null;
  if (points.length >= 2) {
    const change = points[points.length - 1].totalPaise - points[0].totalPaise;
    const up = change > 0 ? true : change < 0 ? false : null;
    const key: MessageKey =
      up === null ? 'home.flat' : balancesVisible ? (up ? 'home.up' : 'home.down') : up ? 'home.upHidden' : 'home.downHidden';
    delta = { key, up, amount: Math.abs(change) };
  }
  const Icon = delta?.up === false ? TrendingDown : TrendingUp;
  return (
    <section aria-labelledby="total-eyebrow">
      <h1 id="total-eyebrow" className="text-[13px] font-medium text-muted-foreground">
        {eyebrow}
      </h1>
      <p className="my-1.5 text-[40px] font-bold leading-tight tracking-tight">
        <Money paise={totalPaise} />
      </p>
      {delta && (
        <p className="inline-flex items-center gap-1 text-[13px] font-semibold text-brand">
          {delta.up !== null && <Icon className="h-4 w-4" aria-hidden="true" />}
          {/* A hidden amount is never formatted, so no string edit can leak it. */}
          {t(delta.key, balancesVisible ? { amount: formatInr(delta.amount), phrase } : { phrase })}
        </p>
      )}
    </section>
  );
}

interface MemberRowProps {
  member: FamilyMember;
  totalPaise: number;
  familyPaise: number;
  isYou: boolean;
  ticked: boolean;
  onTick: (ticked: boolean) => void;
}

/** One member in the side panel: a tick box, then a link to their page with their amount and share. */
export function MemberRow({ member, totalPaise, familyPaise, isYou, ticked, onTick }: MemberRowProps) {
  const { balancesVisible } = useBalanceVisibility();
  const name = member.displayName;
  return (
    <li className="flex items-center gap-1 border-b border-border last:border-b-0">
      <label className="-ml-3 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
        <CheckboxPrimitive.Root
          checked={ticked}
          onCheckedChange={(value) => onTick(value === true)}
          aria-label={t('home.include', { name })}
          className="flex h-5 w-5 items-center justify-center rounded border-[1.5px] border-brand outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 data-[state=checked]:bg-brand data-[state=checked]:text-brand-foreground"
        >
          <CheckboxPrimitive.Indicator>
            <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
          </CheckboxPrimitive.Indicator>
        </CheckboxPrimitive.Root>
      </label>
      <Link
        href={memberPage(member.id)}
        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md py-2 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Avatar name={name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">
            {name}
            {isYou && <span className="ml-1 font-normal text-muted-foreground">{t('home.you')}</span>}
          </span>
          {/* The share is hidden with the amounts, since a share and the total give the amount. */}
          <span className="block text-xs text-muted-foreground">
            {balancesVisible && ticked
              ? t('home.memberShare', { percent: String(percentOf(totalPaise, familyPaise)) })
              : ticked
                ? '\u00a0'
                : t('home.leftOut')}
          </span>
        </span>
        <Money paise={totalPaise} className="text-right font-semibold" />
      </Link>
    </li>
  );
}

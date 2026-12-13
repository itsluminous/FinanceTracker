'use client';

import * as React from 'react';
import { Area, AreaChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';
import { format, parseISO, differenceInCalendarDays } from 'date-fns';
import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MASKED_BALANCE_COMPACT, useBalanceVisibility } from '@/components/balance-visibility';
import { Money } from '@/components/money';
import { t, type MessageKey } from '@/lib/i18n';
import { compactUnit, formatInr, formatInrCompact } from '@/lib/money';
import { TREND_RANGES, type SeriesPoint, type TrendRange } from '@/lib/home-data';
import {
  LEVEL_SPAN_DAYS,
  MAX_PX_PER_DAY,
  MIN_PX_PER_DAY,
  TREND_LEVELS,
  bucketize,
  clampPxPerDay,
  levelFor,
  pointSpacing,
  rangeText,
  tickEvery,
  timeAtX,
  visiblePointRange,
  wheelZoomRatio,
  xAtTime,
  zoomStep,
  type PointLayout,
  type TrendLevel,
  type TrendPoint,
} from '@/lib/trend-buckets';
import { cn } from '@/lib/utils';

/**
 * The trend card: a time range picker over a zoomable line of closing
 * balances. Zoom follows BankrollTracker's trend-graph.tsx: pinch,
 * ctrl+scroll (what a trackpad pinch sends) and the plus and minus buttons
 * change the spacing, and the grouping moves between days, weeks, months
 * and years. A range opens fitted to the card's width.
 */
interface TrendCardProps {
  points: readonly SeriesPoint[];
  range: TrendRange;
  onRangeChange: (range: TrendRange) => void;
  /** Who the line is for, as said in the chart's text summary ("Family total"). */
  subject: string;
  height?: number;
}

const MARGIN = { top: 16, right: 16, left: 8, bottom: 4 };
const Y_AXIS_WIDTH = 56;
const PLOT_LEFT = MARGIN.left + Y_AXIS_WIDTH;
const NON_PLOT_WIDTH = MARGIN.left + MARGIN.right + Y_AXIS_WIDTH;

const TICK_FORMAT: Record<TrendLevel, string> = {
  day: 'd MMM',
  week: 'd MMM',
  month: "MMM ''yy",
  year: 'yyyy',
};

const useBrowserLayoutEffect = typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

interface ZoomState {
  pxPerDay: number;
  level: TrendLevel;
  /** True for the zoom that fits the whole range into the card. */
  fit?: boolean;
}

interface GestureEventLike extends UIEvent {
  scale: number;
  clientX: number;
}

/** The closest two fitted points may sit. Finer than the zoom thresholds, so a phone still shows a line. */
export const FIT_MIN_SPACING_PX = 16;

/**
 * The zoom that fits points spread over `spanDays` into `plotWidth`: the finest level whose
 * points are at least FIT_MIN_SPACING_PX apart. The 44 and 52 px thresholds are for zooming;
 * using them here would open 1Y on a phone as two yearly dots.
 */
export function fitZoom(plotWidth: number, spanDays: number): ZoomState {
  const pxPerDay = clampPxPerDay(plotWidth > 0 ? plotWidth / Math.max(1, spanDays) : MAX_PX_PER_DAY);
  const level = TREND_LEVELS.find((l) => pxPerDay * LEVEL_SPAN_DAYS[l] >= FIT_MIN_SPACING_PX) ?? 'year';
  return { pxPerDay, level, fit: true };
}

/**
 * The zoom after a step or pinch to `pxPerDay`. Zooming in never groups more coarsely, and zooming
 * out never more finely. At or above the fitted scale the level is never coarser than the fitted
 * one, and a scale back at the fit restores the fit itself, so minus then plus returns to it.
 */
export function zoomAfter(current: ZoomState, pxPerDay: number, fitted: ZoomState | null): ZoomState {
  if (fitted && Math.abs(pxPerDay - fitted.pxPerDay) <= fitted.pxPerDay * 1e-6) return fitted;
  let level = levelFor(pxPerDay, current.level);
  const at = TREND_LEVELS.indexOf(current.level);
  if (pxPerDay > current.pxPerDay && TREND_LEVELS.indexOf(level) > at) level = current.level;
  if (pxPerDay < current.pxPerDay && TREND_LEVELS.indexOf(level) < at) level = current.level;
  if (fitted && pxPerDay > fitted.pxPerDay && TREND_LEVELS.indexOf(level) > TREND_LEVELS.indexOf(fitted.level)) level = fitted.level;
  return { pxPerDay, level };
}

/**
 * Spacing between points. At the fitted zoom the points share the plot exactly, so the chart is
 * never wider than the card and the y axis stays in view (partial weeks or months at the ends would
 * otherwise add width). Zoomed in, the ported level spacing applies.
 */
export function chartSpacing(zoom: ZoomState, plotWidth: number, count: number): number {
  if (zoom.fit && count > 0 && plotWidth > 0) return plotWidth / count;
  return pointSpacing(zoom.pxPerDay, zoom.level, plotWidth, count);
}

/** The words a screen reader hears for the chart. With balances hidden it says only which way the line goes. */
export function trendSummary(subject: string, range: TrendRange, points: readonly SeriesPoint[], shown: boolean): string {
  const over = t(`range.${range}.over` as MessageKey);
  if (points.length < 2) return t('trend.summaryNone', { subject, over });
  const first = points[0].totalPaise;
  const last = points[points.length - 1].totalPaise;
  if (shown) return t('trend.summaryShown', { subject, over, from: formatInr(first), to: formatInr(last) });
  const key: MessageKey = last > first ? 'trend.summaryUp' : last < first ? 'trend.summaryDown' : 'trend.summaryFlat';
  return t(key, { subject, over });
}

export function TrendCard({ points, range, onRangeChange, subject, height = 260 }: TrendCardProps) {
  const { balancesVisible } = useBalanceVisibility();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const [scrollerEl, setScrollerEl] = React.useState<HTMLDivElement | null>(null);
  const scrollerRef = React.useCallback((node: HTMLDivElement | null) => {
    scrollRef.current = node;
    setScrollerEl(node);
  }, []);
  const [width, setWidth] = React.useState(0);
  const [zoom, setZoom] = React.useState<ZoomState>({ pxPerDay: MAX_PX_PER_DAY, level: 'day' });
  const [visibleRange, setVisibleRange] = React.useState('');
  const enough = points.length >= 2;

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) setWidth(entry.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [enough]);

  const daily = React.useMemo(
    () => points.map((p) => ({ date: parseISO(p.date), totalBalance: p.totalPaise })),
    [points],
  );
  const seriesByLevel = React.useMemo(() => {
    const out = {} as Record<TrendLevel, TrendPoint[]>;
    for (const level of TREND_LEVELS) out[level] = bucketize(daily, level);
    return out;
  }, [daily]);

  const plotWidth = Math.max(0, width - NON_PLOT_WIDTH);
  const spanDays = daily.length >= 2 ? differenceInCalendarDays(daily[daily.length - 1].date, daily[0].date) + 1 : 1;
  const zoomRef = React.useRef(zoom);
  const fittedRef = React.useRef<ZoomState | null>(null);
  // A new range, new data or a new width: fit the whole range into the card again.
  const fitWidth = Math.round(plotWidth);
  const fitKey = `${range}|${points.length}|${points[0]?.date ?? ''}|${fitWidth}`;
  useBrowserLayoutEffect(() => {
    if (fitWidth <= 0) return;
    const fitted = fitZoom(fitWidth, spanDays);
    zoomRef.current = fitted;
    fittedRef.current = fitted;
    // The fit depends on the card's measured width, known only after layout.
    setZoom(fitted);
  }, [fitKey, fitWidth, spanDays]);

  const chartData = seriesByLevel[zoom.level];
  // The point the arrow keys are on. A new level, range or data starts over.
  // Kept with the series it points into, so a new level, range or data reads as no point at once.
  const [cursor, setCursor] = React.useState<{ data: readonly TrendPoint[]; index: number } | null>(null);
  const active = cursor && cursor.data === chartData ? cursor.index : null;
  const spacing = chartSpacing(zoom, plotWidth, chartData.length);
  const chartWidth = NON_PLOT_WIDTH + chartData.length * spacing;
  const layout = React.useMemo<PointLayout>(() => ({ points: chartData, plotLeft: PLOT_LEFT, spacing }), [chartData, spacing]);
  const layoutRef = React.useRef(layout);
  const layoutLevelRef = React.useRef(zoom.level);
  const pendingAnchorRef = React.useRef<{ time: number; x: number } | { newestAt: number } | null>(null);
  const autoScrollKeyRef = React.useRef<string | null>(null);
  const frameRef = React.useRef(0);

  const updateVisibleRange = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const lay = layoutRef.current;
    const vis = visiblePointRange(lay, el.scrollLeft, el.scrollLeft + el.clientWidth);
    if (!vis) {
      setVisibleRange('');
      return;
    }
    setVisibleRange(rangeText(layoutLevelRef.current, lay.points[vis[0]].start, lay.points[vis[1]].end));
  }, []);

  const onScroll = React.useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      updateVisibleRange();
    });
  }, [updateVisibleRange]);

  useBrowserLayoutEffect(() => {
    layoutRef.current = layout;
    layoutLevelRef.current = zoom.level;
    const el = scrollRef.current;
    if (!el) return;
    const anchor = pendingAnchorRef.current;
    if (anchor && 'newestAt' in anchor) {
      pendingAnchorRef.current = null;
      el.scrollLeft = layout.plotLeft + (layout.points.length - 0.5) * layout.spacing - anchor.newestAt;
    } else if (anchor) {
      pendingAnchorRef.current = null;
      el.scrollLeft = xAtTime(layout, anchor.time) - anchor.x;
    } else if (autoScrollKeyRef.current !== fitKey) {
      // A new range or new data opens at the newest point.
      el.scrollLeft = el.scrollWidth;
    }
    autoScrollKeyRef.current = fitKey;
    updateVisibleRange();
  }, [layout, fitKey, updateVisibleRange, zoom.level, zoom.pxPerDay, scrollerEl]);

  const zoomTo = React.useCallback((nextPxPerDay: number, anchorX: number | { newestAt: number }) => {
    const current = zoomRef.current;
    const pxPerDay = clampPxPerDay(nextPxPerDay);
    if (pxPerDay === current.pxPerDay) return;
    const el = scrollRef.current;
    if (typeof anchorX !== 'number') {
      pendingAnchorRef.current = anchorX;
    } else {
      const time = el ? timeAtX(layoutRef.current, el.scrollLeft + anchorX) : null;
      pendingAnchorRef.current = time === null ? null : { time, x: anchorX };
    }
    const next = zoomAfter(current, pxPerDay, fittedRef.current);
    zoomRef.current = next;
    setZoom(next);
  }, []);

  const stepZoom = React.useCallback(
    (direction: 1 | -1) => {
      const el = scrollRef.current;
      const lay = layoutRef.current;
      const newestX = lay.plotLeft + (lay.points.length - 0.5) * lay.spacing;
      const newestOnScreen = el ? newestX - el.scrollLeft : 0;
      zoomTo(
        zoomStep(zoomRef.current.pxPerDay, direction),
        !el || newestOnScreen <= el.clientWidth ? { newestAt: newestOnScreen } : el.clientWidth / 2,
      );
    },
    [zoomTo],
  );

  // Pinch and ctrl+wheel. Native listeners, because React registers wheel and
  // touchmove as passive, and those then cannot stop the page from zooming.
  React.useEffect(() => {
    const el = scrollerEl;
    if (!el) return;
    const pending = { ratio: 1, x: 0, frame: 0 };
    const queueZoom = (ratio: number, x: number) => {
      if (!Number.isFinite(ratio) || ratio <= 0) return;
      pending.ratio *= ratio;
      pending.x = x;
      if (pending.frame) return;
      pending.frame = requestAnimationFrame(() => {
        pending.frame = 0;
        const r = pending.ratio;
        pending.ratio = 1;
        zoomTo(zoomRef.current.pxPerDay * r, pending.x);
      });
    };
    const localX = (clientX: number) =>
      Number.isFinite(clientX) ? clientX - el.getBoundingClientRect().left : el.clientWidth / 2;
    let touchPinch = false;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      queueZoom(wheelZoomRatio(e.deltaY, e.deltaMode), localX(e.clientX));
    };
    let gestureScale = 1;
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureScale = 1;
    };
    const onGestureChange = (e: Event) => {
      const g = e as GestureEventLike;
      e.preventDefault();
      if (touchPinch) return;
      if (gestureScale > 0 && g.scale > 0) queueZoom(g.scale / gestureScale, localX(g.clientX));
      gestureScale = g.scale;
    };
    let lastDistance: number | null = null;
    const distance = (ts: TouchList) => Math.hypot(ts[0].clientX - ts[1].clientX, ts[0].clientY - ts[1].clientY);
    const onTouchStart = (e: TouchEvent) => {
      touchPinch = e.touches.length >= 2;
      lastDistance = e.touches.length === 2 ? distance(e.touches) : null;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2 || lastDistance === null) return;
      if (e.cancelable) e.preventDefault();
      const d = distance(e.touches);
      if (lastDistance > 0 && d > 0) queueZoom(d / lastDistance, localX((e.touches[0].clientX + e.touches[1].clientX) / 2));
      lastDistance = d;
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        lastDistance = null;
        touchPinch = false;
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      if (pending.frame) cancelAnimationFrame(pending.frame);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [scrollerEl, zoomTo]);

  React.useEffect(
    () => () => {
      if (frameRef.current) cancelAnimationFrame(frameRef.current);
    },
    [],
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      stepZoom(1);
    } else if (e.key === '-') {
      e.preventDefault();
      stepZoom(-1);
    } else if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && chartData.length > 0) {
      // The arrows read the chart point by point; the line under the chart says the period and amount.
      e.preventDefault();
      const last = chartData.length - 1;
      const from = active ?? last + 1;
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? last : Math.min(last, Math.max(0, from + (e.key === 'ArrowLeft' ? -1 : 1)));
      setCursor({ data: chartData, index: next });
      const el = scrollRef.current;
      if (el) {
        const x = PLOT_LEFT + (next + 0.5) * spacing;
        if (x < el.scrollLeft + PLOT_LEFT || x > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, x - el.clientWidth / 2);
      }
    }
  };
  const activePoint = active !== null ? chartData[active] : undefined;
  const activeText = activePoint
    ? t('trend.pointLine', {
        period: pointName(activePoint, zoom.level),
        amount: balancesVisible ? formatInr(activePoint.totalBalance) : t('common.hidden'),
      })
    : '';

  const unit = compactUnit(chartData.reduce((max, p) => Math.max(max, Math.abs(p.totalBalance)), 0));
  const yTick = (value: number) => (balancesVisible ? formatInrCompact(value, unit) : MASKED_BALANCE_COMPACT);
  const xTick = (value: string) => format(parseISO(value), TICK_FORMAT[zoom.level]);
  const summary = trendSummary(subject, range, points, balancesVisible);
  const gradientId = React.useId().replace(/:/g, '');

  return (
    <section className="rounded-lg border border-border bg-card p-4 shadow-sm sm:p-5 lg:px-6" aria-labelledby={`${gradientId}-title`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={`${gradientId}-title`} className="text-base font-semibold">
          {t('home.trend')}
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          <RangePicker value={range} onChange={onRangeChange} />
          {enough && <ZoomControls level={zoom.level} pxPerDay={zoom.pxPerDay} onStep={stepZoom} className="hidden md:flex" />}
        </div>
      </div>
      <p className="sr-only">{summary}</p>
      <div ref={containerRef} className="mt-3 w-full" style={{ height }}>
        {!enough ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted-foreground">
            {t('trend.notEnough')}
          </div>
        ) : (
          <div
            ref={scrollerRef}
            className="h-full w-full overflow-x-auto overflow-y-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
            style={{ touchAction: 'pan-x pan-y' }}
            tabIndex={0}
            // application, not group: Windows screen readers pass the arrow keys through only to an application.
            role="application"
            aria-label={t('trend.chartLabel')}
            aria-describedby={`${gradientId}-range`}
            data-testid="trend-scroller"
            onScroll={onScroll}
            onKeyDown={onKeyDown}
          >
            {plotWidth > 0 && (
              <AreaChart data={chartData} margin={MARGIN} width={chartWidth} height={height} accessibilityLayer={false}>
                <defs>
                  <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="hsl(var(--brand))" stopOpacity={0.22} />
                    <stop offset="1" stopColor="hsl(var(--brand))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis
                  dataKey="key"
                  tickFormatter={xTick}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={8}
                  interval={tickEvery(spacing) - 1}
                  padding={{ left: spacing / 2, right: spacing / 2 }}
                  tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
                />
                <YAxis
                  tickFormatter={yTick}
                  width={Y_AXIS_WIDTH}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={6}
                  domain={['auto', 'auto']}
                  tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
                />
                <Tooltip cursor={{ stroke: 'hsl(var(--border))' }} content={<TrendTooltip level={zoom.level} />} />
                <Area
                  type="linear"
                  dataKey="totalBalance"
                  stroke="hsl(var(--brand))"
                  strokeWidth={2.5}
                  fill={`url(#${gradientId})`}
                  dot={spacing >= 28 ? { r: 3, fill: 'hsl(var(--brand))', strokeWidth: 0 } : false}
                  activeDot={{ r: 5, fill: 'hsl(var(--brand))', stroke: 'hsl(var(--card))', strokeWidth: 2 }}
                  isAnimationActive={false}
                />
              </AreaChart>
            )}
          </div>
        )}
      </div>
      {enough && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span id={`${gradientId}-range`} className="text-xs text-muted-foreground">
            {visibleRange}
            <span className="md:hidden">{visibleRange ? '. ' : ''}{t('trend.pinchHint')}</span>
          </span>
          <span aria-live="polite" className="text-xs font-medium" data-testid="trend-point">
            {activeText}
          </span>
          <ZoomControls level={zoom.level} pxPerDay={zoom.pxPerDay} onStep={stepZoom} className="md:hidden" />
        </div>
      )}
    </section>
  );
}

function RangePicker({ value, onChange }: { value: TrendRange; onChange: (range: TrendRange) => void }) {
  return (
    <div className="inline-flex gap-0.5 rounded-md bg-muted p-[3px]" role="group" aria-label={t('range.label')}>
      {TREND_RANGES.map((range) => (
        <button
          key={range}
          type="button"
          aria-pressed={value === range}
          aria-label={t(`range.${range}.long` as MessageKey)}
          onClick={() => onChange(range)}
          className={cn(
            'h-9 min-w-10 rounded px-2.5 text-[13px] font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring',
            value === range && 'bg-background font-bold shadow-sm ring-1 ring-border',
          )}
        >
          {t(`range.${range}.short` as MessageKey)}
        </button>
      ))}
    </div>
  );
}

function ZoomControls({
  level,
  pxPerDay,
  onStep,
  className,
}: {
  level: TrendLevel;
  pxPerDay: number;
  onStep: (direction: 1 | -1) => void;
  className?: string;
}) {
  return (
    <div className={cn('flex items-center gap-1', className)} role="group" aria-label={t('trend.zoom')}>
      <Button
        variant="outline"
        size="icon"
        className="h-10 w-10"
        aria-label={t('trend.zoomOut')}
        title={t('trend.zoomOut')}
        aria-disabled={pxPerDay <= MIN_PX_PER_DAY || undefined}
        onClick={() => pxPerDay > MIN_PX_PER_DAY && onStep(-1)}
      >
        <Minus aria-hidden="true" />
      </Button>
      <span className="min-w-14 text-center text-xs text-muted-foreground" aria-live="polite">
        {t(`trend.level.${level}` as MessageKey)}
      </span>
      <Button
        variant="outline"
        size="icon"
        className="h-10 w-10"
        aria-label={t('trend.zoomIn')}
        title={t('trend.zoomIn')}
        aria-disabled={pxPerDay >= MAX_PX_PER_DAY || undefined}
        onClick={() => pxPerDay < MAX_PX_PER_DAY && onStep(1)}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  );
}

/** The period a point stands for, as the tooltip and the keyboard line name it. */
export function pointName(p: TrendPoint, level: TrendLevel): string {
  return level === 'day'
    ? format(p.date, 'd MMM yyyy')
    : level === 'week'
      ? t('trend.weekOf', { date: format(p.start, 'd MMM yyyy') })
      : level === 'month'
        ? format(p.start, 'MMM yyyy')
        : format(p.start, 'yyyy');
}

export function TrendTooltip({ active, payload, level }: { active?: boolean; payload?: { payload: TrendPoint }[]; level: TrendLevel }) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  const name = pointName(p, level);
  return (
    <div className="rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
      <div className="text-muted-foreground">
        {name}
        {level !== 'day' && p.inProgress ? ` (${t('trend.toDate')})` : ''}
      </div>
      <Money paise={p.totalBalance} className="block text-sm font-semibold" />
      {level !== 'day' && (
        <div className="text-muted-foreground">{t('trend.closing', { date: format(p.date, 'd MMM yyyy') })}</div>
      )}
    </div>
  );
}

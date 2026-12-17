/**
 * One color per category, shared by the category ring and the trend card's
 * split lines, so a category reads the same in both. Every color has a
 * contrast of at least 3.28 to 1 against the card in light (#ffffff) and dark
 * (#0f0f0f) themes. The hues step 126 degrees from one category to the next,
 * and the lightness alternates, so categories next to each other differ.
 * Color never carries meaning alone: each split line also has a dash pattern
 * and a marker shape, a pair no other category shares, repeated in its legend
 * and tooltip keys, and the legend and tooltips name every line.
 */
import type { CategoryKey } from '@/lib/database.types';
import { CATEGORIES } from '@/lib/categories';

const PALETTE = [
  '#ec5555',
  '#0d7618',
  '#8f76f0',
  '#ae4213',
  '#129e4a',
  '#8a2ce8',
  '#be7b15',
  '#0d7354',
  '#cd52ec',
  '#70660c',
  '#119999',
  '#b514a5',
  '#799310',
  '#106c93',
  '#eb47a9',
  '#3f720d',
  '#4688ea',
  '#c5164b',
  '#2e9e12',
  '#4151ea',
] as const;

export const CATEGORY_COLORS: Readonly<Record<CategoryKey, string>> = Object.fromEntries(
  CATEGORIES.map((category, i) => [category, PALETTE[i % PALETTE.length]]),
) as Record<CategoryKey, string>;

export function categoryColor(category: CategoryKey): string {
  return CATEGORY_COLORS[category];
}

/**
 * Dash patterns for the split lines, as SVG stroke-dasharray values, and marker
 * shapes. The dash steps with every category and the marker with every fourth,
 * so all 20 categories get a different pair and palette neighbours never share
 * a dash.
 */
const DASHES = ['', '7 3', '2 3', '10 3 2 3'] as const;
export const MARKERS = ['circle', 'square', 'triangle', 'diamond', 'cross'] as const;
export type MarkerShape = (typeof MARKERS)[number];

export const CATEGORY_DASHES: Readonly<Record<CategoryKey, string>> = Object.fromEntries(
  CATEGORIES.map((category, i) => [category, DASHES[i % DASHES.length]]),
) as Record<CategoryKey, string>;

export const CATEGORY_MARKERS: Readonly<Record<CategoryKey, MarkerShape>> = Object.fromEntries(
  CATEGORIES.map((category, i) => [category, MARKERS[Math.floor(i / DASHES.length) % MARKERS.length]]),
) as Record<CategoryKey, MarkerShape>;

export function categoryMarker(category: CategoryKey): MarkerShape {
  return CATEGORY_MARKERS[category];
}

export function categoryDash(category: CategoryKey): string | undefined {
  return CATEGORY_DASHES[category] || undefined;
}

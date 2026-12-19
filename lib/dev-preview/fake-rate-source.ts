/**
 * DEV ONLY. Stands in for lib/fx/rate-source.ts under `npm run dev:preview`
 * (next.config.ts aliases it in), so the preview never calls the real rate
 * service. Rates are made up: one per working day, none on a Saturday or a
 * Sunday, as the ECB publishes. It fails while the fake is offline, or when
 * the preview turns on the rate failure knob.
 */
import type { UsdInrResult } from '@/lib/fx/frankfurter';
import { previewFake } from '@/lib/dev-preview/fake-browser-client';
import { previewRateOn } from '@/lib/dev-preview/preview-data';

export type { UsdInrRate, UsdInrResult } from '@/lib/fx/frankfurter';

export async function getUsdInrRate(day: string): Promise<UsdInrResult> {
  const state = previewFake().snapshot();
  await new Promise((r) => setTimeout(r, Math.min(state.latencyMs ?? 0, 1500) || 150));
  if (state.offline) return { kind: 'failed', reason: 'network' };
  if ((state.failRpc ?? []).includes('fx_rate')) return { kind: 'failed', reason: 'http' };
  const rate = previewRateOn(day);
  return rate ? { kind: 'ok', rate } : { kind: 'none' };
}

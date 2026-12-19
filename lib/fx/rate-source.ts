/**
 * Where the app gets the USD to INR rate. The screens call this, never the
 * adapter directly, so `npm run dev:preview` can swap in made-up rates
 * (lib/dev-preview/fake-rate-source.ts, aliased in next.config.ts). A build
 * never does.
 */
import { fetchUsdInrOnOrBefore, type UsdInrResult } from '@/lib/fx/frankfurter';

export type { UsdInrRate, UsdInrResult } from '@/lib/fx/frankfurter';

/** The ECB USD to INR rate for `day`, or the last one published before it. */
export function getUsdInrRate(day: string): Promise<UsdInrResult> {
  return fetchUsdInrOnOrBefore(day);
}

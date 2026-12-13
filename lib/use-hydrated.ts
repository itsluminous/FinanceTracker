import { useSyncExternalStore } from 'react';

const noSubscribe = () => () => {};

/**
 * False while the static export is prerendered and during hydration, true in
 * the browser after that. The prerender has no Supabase client, so a page that
 * decides on the client before this is true would export the "not set up"
 * screen, and the first browser render would not match it.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

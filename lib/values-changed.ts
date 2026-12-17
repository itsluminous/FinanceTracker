/**
 * A same-page signal that the signed-in person saved values outside the page
 * that shows them (a typed balance in Refresh balances or Settings), so Home
 * and Member detail read the totals again. It carries no data.
 */
const EVENT = 'pf:values-changed';

export function notifyValuesChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(EVENT));
}

/** Calls `listener` on each signal. Returns the function that stops it. */
export function onValuesChanged(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/**
 * One page at a time can hold changes that are not saved yet. That page sets
 * a guard here, and anything that leaves the page without a link (the menu's
 * Log out and the refresh dialog's add by hand button) asks through leaveThen
 * first. Links are caught by the page itself.
 */
type Guard = (go: () => void) => void;

let current: Guard | null = null;

/** Set the guard. Returns a function that clears it, if it is still this one. */
export function setLeaveGuard(guard: Guard): () => void {
  current = guard;
  return () => {
    if (current === guard) current = null;
  };
}

/** Run go now, or after the page's guard lets it. */
export function leaveThen(go: () => void): void {
  if (current) current(go);
  else go();
}

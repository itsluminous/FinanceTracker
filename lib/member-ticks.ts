/**
 * Which members a person left out of Home, remembered on this device.
 *
 * Only member ids are stored, never a name or an amount. The list holds the
 * members that are NOT ticked, so a member who joins later starts ticked,
 * as everyone does by default. This file is the one place app code writes to
 * localStorage (__tests__/removals.test.ts holds it to that).
 */
const KEY_PREFIX = 'pf-home-unticked:';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function keyFor(familyId: string): string {
  return `${KEY_PREFIX}${familyId}`;
}

/** The ids left out in this family on this device. Anything unreadable reads as none left out. */
export function readUnticked(familyId: string, storage: Storage | undefined = globalThis.localStorage): Set<string> {
  try {
    const raw = storage?.getItem(keyFor(familyId));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string' && UUID.test(id)));
  } catch {
    return new Set();
  }
}

/** Save the ids left out. An empty set removes the key. Storage that is blocked is ignored. */
export function writeUnticked(
  familyId: string,
  unticked: ReadonlySet<string>,
  storage: Storage | undefined = globalThis.localStorage,
): void {
  try {
    const ids = [...unticked].filter((id) => UUID.test(id)).sort();
    if (ids.length === 0) storage?.removeItem(keyFor(familyId));
    else storage?.setItem(keyFor(familyId), JSON.stringify(ids));
  } catch {
    // Storage is blocked or full. The ticks then last only for this visit.
  }
}

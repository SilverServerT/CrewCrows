import type { Crew } from "./crews";

/**
 * The app's crew list, held outside React state so callbacks can read the
 * latest crews without changing identity on every crew change. Changes made
 * before the next render build on each other instead of on a stale list.
 * `publish` receives every new list (render state + storage).
 */
export function createCrewList(publish: (crews: Crew[]) => void) {
  let crews: Crew[] = [];
  const replace = (next: Crew[]): void => {
    crews = next;
    publish(next);
  };
  return {
    current: (): Crew[] => crews,
    /** Begin from the stored crews; nothing changed, so nothing is published. */
    start: (stored: Crew[]): void => {
      crews = stored;
    },
    replace,
    /** Replace one crew by id; a crew no longer in the list stays gone. */
    update: (next: Crew): void => {
      replace(crews.map((c) => (c.id === next.id ? next : c)));
    },
  };
}

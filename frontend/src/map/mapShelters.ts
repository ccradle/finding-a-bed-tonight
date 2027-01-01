/**
 * Which results may be drawn on the map (location-and-map L7, shelter-map spec).
 *
 * A DV shelter is never drawn. The server already sends no coordinates for one; this
 * also refuses by the flag, so a future change to the response cannot put one on the map.
 * A shelter without coordinates is simply not drawn. Nothing is returned about either,
 * so the map has nothing with which to mark an absence.
 */
export interface MapShelter {
  id: string;
  name: string;
  openBeds: number;
  latitude: number;
  longitude: number;
}

interface ResultLike {
  shelterId: string;
  shelterName: string;
  latitude?: number | null;
  longitude?: number | null;
  dvShelter: boolean;
}

function isCoordinate(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}

export function mapShelters<T extends ResultLike>(results: readonly T[], openBeds: (r: T) => number): MapShelter[] {
  const drawn: MapShelter[] = [];
  for (const r of results) {
    if (r.dvShelter) continue;
    if (!isCoordinate(r.latitude, 90) || !isCoordinate(r.longitude, 180)) continue;
    if (r.latitude === 0 && r.longitude === 0) continue; // an unset pair, not a place
    drawn.push({ id: r.shelterId, name: r.shelterName, openBeds: Math.max(0, openBeds(r)), latitude: r.latitude, longitude: r.longitude });
  }
  return drawn;
}

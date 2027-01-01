import { describe, expect, it } from 'vitest';
import { mapShelters } from './mapShelters';

const beds = (r: { beds: number }) => r.beds;
const base = { shelterId: 's1', shelterName: 'Oak Street Shelter', latitude: 35.78, longitude: -78.64, dvShelter: false, beds: 4 };

describe('which results may be drawn on the map (OpenSpec location-and-map, shelter-map)', () => {
  it('draws a shelter with coordinates, carrying its name and open beds', () => {
    expect(mapShelters([base], beds)).toEqual([
      { id: 's1', name: 'Oak Street Shelter', openBeds: 4, latitude: 35.78, longitude: -78.64 },
    ]);
  });

  it('never draws a DV shelter, even if coordinates were somehow sent for it', () => {
    expect(mapShelters([{ ...base, dvShelter: true }], beds)).toEqual([]);
    expect(mapShelters([{ ...base, dvShelter: true, latitude: null, longitude: null }], beds)).toEqual([]);
  });

  it('returns nothing about a shelter it does not draw: no placeholder and no count', () => {
    const drawn = mapShelters([base, { ...base, shelterId: 'dv', shelterName: 'Hidden', dvShelter: true }], beds);
    expect(drawn).toHaveLength(1);
    expect(JSON.stringify(drawn)).not.toContain('Hidden');
    expect(JSON.stringify(drawn)).not.toContain('dv');
  });

  it('does not draw a shelter without usable coordinates', () => {
    for (const pair of [
      { latitude: null, longitude: null }, { latitude: undefined, longitude: -78.6 }, { latitude: 35.7, longitude: null },
      { latitude: 0, longitude: 0 }, { latitude: 91, longitude: -78.6 }, { latitude: 35.7, longitude: 181 },
      { latitude: Number.NaN, longitude: -78.6 }, { latitude: '35.7' as unknown as number, longitude: -78.6 },
    ]) {
      expect(mapShelters([{ ...base, ...pair }], beds)).toEqual([]);
    }
  });

  it('never shows fewer than zero open beds', () => {
    expect(mapShelters([{ ...base, beds: -2 }], beds)[0].openBeds).toBe(0);
  });
});

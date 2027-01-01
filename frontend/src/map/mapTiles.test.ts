import { describe, expect, it } from 'vitest';
import { parseTileInfo } from './mapTiles';

describe('where the site says its map data is (OpenSpec location-and-map L7)', () => {
  it('accepts a file under /tiles/ on this site', () => {
    expect(parseTileInfo({ file: '/tiles/20261231/nc.pmtiles', maxZoom: 13, build: '20261231' }))
      .toEqual({ file: '/tiles/20261231/nc.pmtiles', maxZoom: 13, build: '20261231' });
  });

  it('refuses anything that would make the map ask another host or another path', () => {
    for (const file of [
      'https://tiles.example.org/nc.pmtiles', '//tiles.example.org/nc.pmtiles', 'http://localhost/tiles/nc.pmtiles',
      '/tiles/../api/v1/shelters.pmtiles', '/tiles/a/../../x.pmtiles', '/api/v1/x.pmtiles', 'tiles/nc.pmtiles',
      '/tiles/nc.pmtiles?x=1', '/tiles/nc.pmtiles#x', '/tiles/nc.mbtiles', '/tiles/.pmtiles/', '/tiles/a b.pmtiles',
      '/tiles/\\evil.pmtiles', '', 7, null,
    ]) {
      expect(parseTileInfo({ file, maxZoom: 13, build: 'b' }), String(file)).toBeNull();
    }
  });

  it('refuses a zoom that is not a whole number from 1 to 15', () => {
    for (const maxZoom of [0, 16, 12.5, '13', null, undefined, Number.NaN]) {
      expect(parseTileInfo({ file: '/tiles/nc.pmtiles', maxZoom, build: 'b' }), String(maxZoom)).toBeNull();
    }
  });

  it('refuses what is not an object, such as the app page a server answers every path with', () => {
    for (const value of ['<!doctype html>', 12, null, undefined, []]) expect(parseTileInfo(value)).toBeNull();
  });

  it('drops a build name it does not like and keeps the rest', () => {
    expect(parseTileInfo({ file: '/tiles/nc.pmtiles', maxZoom: 13, build: '<script>' }))
      .toEqual({ file: '/tiles/nc.pmtiles', maxZoom: 13, build: '' });
  });
});

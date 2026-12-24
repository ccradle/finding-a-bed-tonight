import { afterEach, describe, expect, it, vi } from 'vitest';
import { askDeviceLocation, roundForSearch } from './deviceLocation';

afterEach(() => vi.unstubAllGlobals());

describe('device location for a search (OpenSpec location-and-map L4)', () => {
  it('rounds to three decimal places', () => {
    expect(roundForSearch(35.595058)).toBe(35.595);
    expect(roundForSearch(-82.551487)).toBe(-82.551);
    expect(roundForSearch(-0.0004)).toBe(-0);
  });

  it('gives the rounded position, and asks for a rough fix', async () => {
    const getCurrentPosition = vi.fn((...args: [(p: unknown) => void, unknown?, unknown?]) => args[0]({ coords: { latitude: 35.595058, longitude: -82.551487 } }));
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition } });

    expect(await askDeviceLocation()).toEqual({ latitude: 35.595, longitude: -82.551 });
    expect(getCurrentPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: false });
  });

  it('gives null when refused, and when the browser has no geolocation', async () => {
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: (_ok: unknown, no: (e: unknown) => void) => no({ code: 1 }) } });
    expect(await askDeviceLocation()).toBeNull();
    vi.stubGlobal('navigator', {});
    expect(await askDeviceLocation()).toBeNull();
  });
});

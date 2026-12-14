import { describe, expect, it } from 'vitest';
import { directionsUrl, formatAddress } from './directionsUrl';

/**
 * #63 — Directions link must prefer the street address over raw GPS
 * coordinates, fall back to coordinates only when no address exists, and
 * never produce a URL for DV shelters.
 *
 * Backend contract checked while writing these tests:
 * DvAddressRedactionHelper.redactAddress() nulls addressStreet/City/State/Zip
 * AND latitude/longitude in the same ShelterResponse, so a redacted DV
 * shelter arrives with neither. The frontend still short-circuits on
 * dvShelter because OutreachSearch hides directions for every DV shelter
 * regardless of the caller's redaction policy (FVPSA warm-handoff rule).
 */
describe('directionsUrl', () => {
  const fullAddress = {
    addressStreet: '123 Main St',
    addressCity: 'Asheville',
    addressState: 'NC',
    addressZip: '28801',
    latitude: 35.5951,
    longitude: -82.5515,
    dvShelter: false,
  };

  it('uses the full street address as the query when present, ignoring coordinates', () => {
    expect(directionsUrl(fullAddress)).toBe(
      `https://maps.google.com/?q=${encodeURIComponent('123 Main St, Asheville, NC, 28801')}`,
    );
  });

  it('uses a partial address (street + city only) rather than coordinates', () => {
    const url = directionsUrl({ ...fullAddress, addressState: null, addressZip: '' });
    expect(url).toBe(`https://maps.google.com/?q=${encodeURIComponent('123 Main St, Asheville')}`);
  });

  it('URL-encodes address characters such as # and &', () => {
    const url = directionsUrl({ ...fullAddress, addressStreet: '45 Oak & Elm Ave #2' });
    expect(url).toContain(encodeURIComponent('45 Oak & Elm Ave #2'));
    expect(url).not.toContain('&');
    expect(url).not.toContain('#');
  });

  it('falls back to latitude,longitude when every address field is missing', () => {
    const url = directionsUrl({
      addressStreet: null, addressCity: null, addressState: null, addressZip: null,
      latitude: 35.5951, longitude: -82.5515, dvShelter: false,
    });
    expect(url).toBe('https://maps.google.com/?q=35.5951,-82.5515');
  });

  it('falls back to coordinates when address fields are whitespace-only', () => {
    const url = directionsUrl({
      addressStreet: '  ', addressCity: '', latitude: 1.5, longitude: -2.5, dvShelter: false,
    });
    expect(url).toBe('https://maps.google.com/?q=1.5,-2.5');
  });

  it('does not treat 0,0 as missing coordinates', () => {
    expect(directionsUrl({ latitude: 0, longitude: 0 })).toBe('https://maps.google.com/?q=0,0');
  });

  it('returns null when neither address nor coordinates exist', () => {
    expect(directionsUrl({ dvShelter: false })).toBeNull();
    expect(directionsUrl({
      addressStreet: null, addressCity: null, addressState: null, addressZip: null,
      latitude: null, longitude: null, dvShelter: false,
    })).toBeNull();
  });

  it('returns null when only one coordinate is present', () => {
    expect(directionsUrl({ latitude: 35.5, longitude: null })).toBeNull();
    expect(directionsUrl({ latitude: null, longitude: -82.5 })).toBeNull();
    expect(directionsUrl({ latitude: Number.NaN, longitude: -82.5 })).toBeNull();
  });

  it('DV shelter with backend-redacted location (address and coordinates both null) returns null', () => {
    expect(directionsUrl({
      addressStreet: null, addressCity: null, addressState: null, addressZip: null,
      latitude: null, longitude: null, dvShelter: true,
    })).toBeNull();
  });

  it('DV shelter whose address is visible to this caller still returns null (frontend never shows DV directions)', () => {
    expect(directionsUrl({ ...fullAddress, dvShelter: true })).toBeNull();
  });

  it('DV shelter with only coordinates leaked never produces a coordinate URL', () => {
    expect(directionsUrl({ latitude: 35.5951, longitude: -82.5515, dvShelter: true })).toBeNull();
  });
});

describe('formatAddress', () => {
  it('joins present parts with commas and skips blank ones', () => {
    expect(formatAddress({ addressStreet: '1 A St', addressCity: '', addressState: 'NC', addressZip: null }))
      .toBe('1 A St, NC');
  });

  it('returns null when every part is blank', () => {
    expect(formatAddress({})).toBeNull();
  });
});

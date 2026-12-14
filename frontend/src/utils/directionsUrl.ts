/**
 * Build a maps "directions" URL for a shelter (#63).
 *
 * Preference order:
 *   1. Street address (street, city, state, zip) when any part is present.
 *      Users should land on the building, not on a GPS pin that may sit in
 *      a parking lot or on the wrong side of the block.
 *   2. latitude/longitude, only when no address text exists at all.
 *   3. null when neither is available, or when the shelter is a DV shelter.
 *
 * DV posture (FVPSA): the backend's DvAddressRedactionHelper.redactAddress()
 * nulls addressStreet/City/State/Zip AND latitude/longitude together when the
 * caller is not allowed to see the location, so a redacted response would
 * already yield null here. The frontend additionally never renders directions
 * for any DV shelter, even for users the policy allows to see the address,
 * because the address is shared verbally during warm handoff only. This helper
 * keeps that invariant by returning null for every DV shelter.
 */
export interface DirectionsShelter {
  addressStreet?: string | null;
  addressCity?: string | null;
  addressState?: string | null;
  addressZip?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  dvShelter?: boolean | null;
}

const MAPS_BASE = 'https://maps.google.com/?q=';

function nonBlank(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Comma-joined address text, or null when every part is blank. */
export function formatAddress(shelter: DirectionsShelter): string | null {
  const parts = [shelter.addressStreet, shelter.addressCity, shelter.addressState, shelter.addressZip]
    .map(nonBlank)
    .filter((p): p is string => p !== null);
  return parts.length > 0 ? parts.join(', ') : null;
}

export function directionsUrl(shelter: DirectionsShelter): string | null {
  if (shelter.dvShelter) return null;

  const address = formatAddress(shelter);
  if (address) return `${MAPS_BASE}${encodeURIComponent(address)}`;

  const { latitude, longitude } = shelter;
  if (typeof latitude === 'number' && Number.isFinite(latitude)
      && typeof longitude === 'number' && Number.isFinite(longitude)) {
    return `${MAPS_BASE}${latitude},${longitude}`;
  }

  return null;
}

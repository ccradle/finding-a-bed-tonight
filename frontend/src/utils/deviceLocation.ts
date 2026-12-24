/**
 * The device's position for a bed search (OpenSpec location-and-map L4, L5).
 *
 * Asked for only when the user presses the control. Rounded to three decimal places (about
 * 110 m) before it leaves this file, so the server is never sent the exact spot. The caller
 * holds the result in memory; nothing here writes to storage.
 */
export interface RoundedPosition { latitude: number; longitude: number }

export function roundForSearch(degrees: number): number {
  return Math.round(degrees * 1000) / 1000;
}

/** Resolves with the rounded position, or null when it is refused, unavailable or times out. */
export function askDeviceLocation(timeoutMs = 10_000): Promise<RoundedPosition | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({
        latitude: roundForSearch(pos.coords.latitude),
        longitude: roundForSearch(pos.coords.longitude),
      }),
      () => resolve(null),
      // a rough fix is all a "near" search needs; a cached one up to a minute old will do
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 60_000 },
    );
  });
}

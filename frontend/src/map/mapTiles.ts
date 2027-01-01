/**
 * Where the site's own map data is, if this deployment has any (location-and-map L7).
 *
 * The site serves one PMTiles file from its own origin and says where it is in
 * /tiles/current.json. A deployment without that file has no map: the search page
 * then offers no map control at all. Nothing here ever names another host.
 */
export interface TileInfo {
  /** Same-origin path of the PMTiles file, under /tiles/. */
  file: string;
  /** Highest zoom the file holds; the map may be viewed a little closer than this. */
  maxZoom: number;
  /** The data build, shown nowhere, used to tell one file from the next. */
  build: string;
}

const STORAGE_KEY = 'fabt.map.tiles';
const FILE_PATTERN = /^\/tiles\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*\.pmtiles$/;

/** Accepts only a same-origin path under /tiles/, so a bad file can never point the map elsewhere. */
export function parseTileInfo(value: unknown): TileInfo | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.file !== 'string' || !FILE_PATTERN.test(v.file) || v.file.includes('..')) return null;
  if (typeof v.maxZoom !== 'number' || !Number.isInteger(v.maxZoom) || v.maxZoom < 1 || v.maxZoom > 15) return null;
  const build = typeof v.build === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(v.build) ? v.build : '';
  return { file: v.file, maxZoom: v.maxZoom, build };
}

/** What the last successful check found. Lets the control show, disabled, when the app starts offline. */
export function rememberedTileInfo(): TileInfo | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? parseTileInfo(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/**
 * Asks the site whether it has map data. Resolves to null when it has none; rejects when the
 * question could not be asked (offline, server error), so the caller keeps what it knew.
 */
export async function fetchTileInfo(signal?: AbortSignal): Promise<TileInfo | null> {
  const response = await fetch('/tiles/current.json', { signal, cache: 'no-cache', credentials: 'omit' });
  if (response.status === 404) {
    forget();
    return null;
  }
  if (!response.ok) throw new Error(`tiles: ${response.status}`);
  let info: TileInfo | null = null;
  try {
    info = parseTileInfo(await response.json());
  } catch {
    info = null; // not JSON: a server that answers every path with the app's page has no map
  }
  if (info) {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(info)); } catch { /* private mode */ }
  } else {
    forget();
  }
  return info;
}

function forget() {
  try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* private mode */ }
}

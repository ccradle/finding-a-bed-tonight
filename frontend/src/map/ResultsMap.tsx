import { Component, Suspense, lazy, useEffect, useMemo, useState, type ReactNode } from 'react';
import { FormattedMessage, useIntl } from 'react-intl';
import { color } from '../theme/colors';
import { text, weight } from '../theme/typography';
import { fetchTileInfo, rememberedTileInfo, type TileInfo } from './mapTiles';
import type { MapShelter } from './mapShelters';

// The map and its two libraries are a chunk of their own, fetched on the first press of "Map".
const ShelterMap = lazy(() => import('./ShelterMap'));

/** A map that cannot be loaded or drawn says so; the list under it is unaffected. */
class MapErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: Error) { console.error('The map failed:', error); }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function usePrefersDark(): boolean {
  const [dark, setDark] = useState(() => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) return;
    const onChange = (event: MediaQueryListEvent) => setDark(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return dark;
}

interface ResultsMapProps {
  shelters: MapShelter[];
  onOpen: (shelterId: string) => void;
  isOnline: boolean;
}

/**
 * The "Map" control over the results, and the map once asked for (location-and-map L7).
 *
 * Shown only where the site has map data. Offline it is disabled and says why. The map is
 * kept mounted after its first opening, because drawing it again costs more than hiding it.
 */
export function ResultsMap({ shelters, onOpen, isOnline }: ResultsMapProps) {
  const intl = useIntl();
  const dark = usePrefersDark();
  const [tiles, setTiles] = useState<TileInfo | null>(() => rememberedTileInfo());
  const [open, setOpen] = useState(false);
  const [everOpened, setEverOpened] = useState(false);

  useEffect(() => {
    if (!isOnline) return;
    const controller = new AbortController();
    fetchTileInfo(controller.signal).then(setTiles).catch(() => { /* keep what was known */ });
    return () => controller.abort();
  }, [isOnline]);

  const labelFor = useMemo(
    () => (shelter: MapShelter) => intl.formatMessage({ id: 'search.map.marker' }, { name: shelter.name, beds: shelter.openBeds }),
    [intl],
  );

  // The page hands over a new array on every render. The map redraws its markers, and a
  // marker loses keyboard focus when redrawn, so the same shelters keep the same array.
  const signature = shelters.map((s) => `${s.id}:${s.openBeds}:${s.latitude}:${s.longitude}:${s.name}`).join('|');
  const [kept, setKept] = useState<{ signature: string; shelters: MapShelter[] }>({ signature, shelters });
  if (kept.signature !== signature) setKept({ signature, shelters });
  const stableShelters = kept.signature === signature ? kept.shelters : shelters;

  if (!tiles) return null;

  const showing = open && isOnline;
  const failed = (
    <p role="alert" data-testid="map-failed" style={{ margin: '8px 0 0', fontSize: text.sm, color: color.textSecondary }}>
      <FormattedMessage id="search.map.failed" />
    </p>
  );

  return (
    <div style={{ marginBottom: 12 }}>
      <button
        type="button"
        data-testid="map-toggle"
        aria-pressed={showing}
        aria-describedby={isOnline ? undefined : 'map-offline-note'}
        disabled={!isOnline}
        onClick={() => { setOpen(!open); setEverOpened(true); }}
        style={{
          minHeight: 44, padding: '8px 16px', borderRadius: 10, fontSize: text.base, fontWeight: weight.semibold,
          border: `2px solid ${color.border}`, cursor: isOnline ? 'pointer' : 'not-allowed',
          backgroundColor: showing ? color.bgHighlight : color.bg, color: isOnline ? color.text : color.textMuted,
        }}
      >
        <FormattedMessage id={showing ? 'search.map.hide' : 'search.map.show'} />
      </button>
      {!isOnline && (
        <p id="map-offline-note" data-testid="map-offline-note" style={{ margin: '6px 0 0', fontSize: text.sm, color: color.textSecondary }}>
          <FormattedMessage id="search.map.offline" />
        </p>
      )}
      {everOpened && isOnline && (
        <div style={{ display: showing ? 'block' : 'none', marginTop: 10 }}>
          <p style={{ margin: '0 0 6px', fontSize: text.sm, color: color.textSecondary }}>
            <FormattedMessage id="search.map.hint" />
          </p>
          <MapErrorBoundary fallback={failed}>
            <Suspense fallback={<p role="status" data-testid="map-loading" style={{ margin: 0, fontSize: text.sm, color: color.textSecondary }}><FormattedMessage id="search.map.loading" /></p>}>
              <ShelterMap
                tiles={tiles}
                shelters={stableShelters}
                labelFor={labelFor}
                onOpen={onOpen}
                regionLabel={intl.formatMessage({ id: 'search.map.region' })}
                dark={dark}
                visible={showing}
              />
            </Suspense>
          </MapErrorBoundary>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { leafletLayer } from 'protomaps-leaflet';
import type { TileInfo } from './mapTiles';
import type { MapShelter } from './mapShelters';
import './shelterMap.css';

/**
 * The results on a map, drawn from the site's own tile file (location-and-map L7).
 *
 * Loaded only when the map is asked for: this file and the two map libraries are their
 * own chunk. Every request it makes is to this origin. The list beside it is complete
 * without it; each marker opens the same card the list does.
 */
interface ShelterMapProps {
  tiles: TileInfo;
  shelters: MapShelter[];
  /** Text name of a marker: the shelter's name and its open beds. */
  labelFor: (shelter: MapShelter) => string;
  onOpen: (shelterId: string) => void;
  regionLabel: string;
  dark: boolean;
  /** False while the map is kept mounted but hidden. */
  visible: boolean;
}

/** North Carolina, used until there are shelters to frame. */
const DEFAULT_CENTER: L.LatLngTuple = [35.55, -79.4];
const DEFAULT_ZOOM = 7;
/** How much closer than the file's own detail the map may be viewed. */
const OVERZOOM = 2;

/**
 * A pin that carries the open-bed count as text and a shape that differs when there are
 * none, so it does not rely on colour. Built from a number only: no shelter text is put
 * into markup.
 */
function pinIcon(openBeds: number): L.DivIcon {
  const count = openBeds > 99 ? '99+' : String(Math.trunc(openBeds));
  const none = openBeds <= 0;
  const shape = none
    ? '<rect x="7" y="7" width="30" height="30" rx="4" class="fabt-pin-shape"/>'
    : '<circle cx="22" cy="22" r="16" class="fabt-pin-shape"/>';
  return L.divIcon({
    className: `fabt-pin ${none ? 'fabt-pin-none' : 'fabt-pin-open'}`,
    html: `<svg viewBox="0 0 44 44" width="44" height="44" aria-hidden="true" focusable="false">${shape}<text x="22" y="27" text-anchor="middle" class="fabt-pin-text">${count}</text></svg>`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  });
}

export default function ShelterMap({ tiles, shelters, labelFor, onOpen, regionLabel, dark, visible }: ShelterMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseRef = useRef<L.Layer | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const framedRef = useRef<string>('');
  const onOpenRef = useRef(onOpen);
  const labelForRef = useRef(labelFor);
  useEffect(() => { onOpenRef.current = onOpen; labelForRef.current = labelFor; });

  // The map itself: once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const map = L.map(container, {
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      minZoom: 5,
      maxZoom: tiles.maxZoom + OVERZOOM,
      attributionControl: false,
    });
    L.control.attribution({ prefix: false }).addTo(map).addAttribution(
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>'
      + ' · <a href="https://protomaps.com" target="_blank" rel="noopener noreferrer">Protomaps</a>',
    );
    markersRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      baseRef.current = null;
      markersRef.current = null;
      framedRef.current = '';
    };
  }, [tiles.maxZoom]);

  // The base layer: the site's own file, light or dark with the app.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseRef.current) map.removeLayer(baseRef.current);
    const layer = leafletLayer({
      url: tiles.file,
      flavor: dark ? 'dark' : 'light',
      lang: 'en',
      maxDataZoom: tiles.maxZoom,
    }) as unknown as L.Layer;
    layer.addTo(map);
    baseRef.current = layer;
  }, [tiles.file, tiles.maxZoom, dark]);

  // The markers: the shelters given, nothing else.
  useEffect(() => {
    const map = mapRef.current;
    const group = markersRef.current;
    if (!map || !group) return;
    group.clearLayers();
    for (const shelter of shelters) {
      const label = labelForRef.current(shelter);
      const marker = L.marker([shelter.latitude, shelter.longitude], {
        icon: pinIcon(shelter.openBeds),
        keyboard: true,
        title: label,
        alt: label,
        riseOnHover: true,
      });
      marker.on('click', () => onOpenRef.current(shelter.id));
      marker.addTo(group);
      const element = marker.getElement();
      if (element) {
        element.setAttribute('aria-label', label);
        element.setAttribute('data-testid', `map-marker-${shelter.id}`);
        // Leaflet gives a marker the role of a button and a place in the tab order, but only
        // a marker with a popup answers to the keyboard. These have none, so answer here.
        element.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
            event.preventDefault();
            onOpenRef.current(shelter.id);
          }
        });
      }
    }
    // Frame the shelters when the set of them changes, not on every refresh of their counts.
    const key = shelters.map((s) => s.id).sort().join(',');
    if (key !== framedRef.current && shelters.length > 0) {
      framedRef.current = key;
      const bounds = L.latLngBounds(shelters.map((s) => [s.latitude, s.longitude] as L.LatLngTuple));
      map.fitBounds(bounds.pad(0.2), { maxZoom: Math.min(14, tiles.maxZoom + 1), animate: false });
    }
  }, [shelters, tiles.maxZoom]);

  // A map shown again after being hidden has to measure itself again.
  useEffect(() => {
    if (visible) mapRef.current?.invalidateSize();
  }, [visible]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label={regionLabel}
      data-testid="shelter-map"
      data-marker-count={shelters.length}
      className="fabt-map"
    />
  );
}

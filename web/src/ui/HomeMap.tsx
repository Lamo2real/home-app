import { useEffect, useRef, useState } from 'react';
import { HOME_ZOOM, roundCoord } from '../lib/geocode';
import { COARSE_QUERY, matchesNow } from './media';

/** OpenStreetMap's own tiles (allowed by the site's img-src). */
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
/** Plain text (a tiny link would be a sub-48 px target): the credit OpenStreetMap asks for. */
const TILE_ATTRIBUTION = '© OpenStreetMap contributors';
/** How far one arrow-key press moves the pin, in screen pixels. Shift moves further. */
const NUDGE_PX = 6;

/**
 * On a touch screen one finger scrolls the page, never the map: the map moves with two fingers
 * (pinch), and a tap or a drag of the pin still places the home. A mouse drags the map as usual.
 */
export function touchFirst(): boolean {
  return matchesNow(COARSE_QUERY);
}

type LeafletNS = typeof import('leaflet');

/** Leaflet and its stylesheet come from the app's own bundle (no CDN), loaded the first time a map shows. */
let leaflet: Promise<LeafletNS> | null = null;
export function loadLeaflet(): Promise<LeafletNS> {
  leaflet ??= Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]).then(([m]) => ((m as { default?: LeafletNS }).default ?? m) as LeafletNS);
  return leaflet;
}

export type Pin = { lat: number; lon: number };

/**
 * The map in Settings → Sun and weather: OpenStreetMap tiles around the home and one big pin the owner
 * drags (or moves by tapping the map, or with the arrow keys when the pin has focus) onto the exact
 * building. It asks OpenStreetMap's server as soon as it is drawn, so it is drawn only after a press
 * (LocationSettings). `view` changes when the map should jump (a search result was picked); dragging doesn't.
 */
export function HomeMap({ pin, view, onPin }: { pin: Pin; view: number; onPin: (p: Pin) => void }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import('leaflet').Map | null>(null);
  const markerRef = useRef<import('leaflet').Marker | null>(null);
  const onPinRef = useRef(onPin);
  onPinRef.current = onPin;
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [touch] = useState(touchFirst);

  useEffect(() => {
    let cancelled = false;
    let map: import('leaflet').Map | null = null;
    loadLeaflet().then((L) => {
      if (cancelled || !hostRef.current) return;
      const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      map = L.map(hostRef.current, {
        center: [pin.lat, pin.lon], zoom: HOME_ZOOM, maxZoom: 19, minZoom: 3,
        // Tiles appear at once (no fade): steady under a frozen test clock, and calmer.
        zoomAnimation: !reduced, fadeAnimation: false, markerZoomAnimation: !reduced,
        attributionControl: false, tapTolerance: 20,
        // The page scrolls past the map: the mouse wheel never zooms it (the + and − buttons do),
        // and on a phone one finger scrolls the page while two fingers move and zoom the map.
        scrollWheelZoom: false, dragging: !touchFirst(), touchZoom: true,
      });
      L.control.attribution({ prefix: false }).addAttribution(TILE_ATTRIBUTION).addTo(map);
      L.tileLayer(TILE_URL, { maxZoom: 19, crossOrigin: false }).addTo(map);
      const icon = L.divIcon({
        className: 'home-pin', iconSize: [48, 56], iconAnchor: [24, 52],
        html: '<svg viewBox="0 0 48 56" aria-hidden="true"><path d="M24 54c-1.4 0-16-17.3-16-30a16 16 0 0 1 32 0c0 12.7-14.6 30-16 30z"/><circle cx="24" cy="24" r="6"/></svg>',
      });
      const marker = L.marker([pin.lat, pin.lon], { icon, draggable: true, autoPan: true, keyboard: true, title: 'Your home. Drag me onto your building.', alt: 'Your home' }).addTo(map);
      const report = () => { const p = marker.getLatLng(); onPinRef.current({ lat: roundCoord(p.lat), lon: roundCoord(p.lng) }); };
      marker.on('dragend', report);
      map.on('click', (e: import('leaflet').LeafletMouseEvent) => { marker.setLatLng(e.latlng); report(); });
      const el = marker.getElement();
      if (el) {
        el.setAttribute('aria-label', 'Your home. Use the arrow keys to move it.');
        el.setAttribute('role', 'button');
        el.addEventListener('keydown', (e) => {
          const step = e.shiftKey ? NUDGE_PX * 4 : NUDGE_PX;
          const d = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[e.key] as [number, number] | undefined;
          if (!d || !map) return;
          e.preventDefault();
          e.stopPropagation();
          const at = map.latLngToContainerPoint(marker.getLatLng()).add(L.point(d[0], d[1]));
          marker.setLatLng(map.containerPointToLatLng(at));
          report();
        });
      }
      mapRef.current = map;
      markerRef.current = marker;
      setReady(true);
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
    // The map is made once; `pin` and `view` are followed below.
  }, []);

  // The pin follows the parent (a picked result, Undo); the map jumps there only when `view` changes.
  useEffect(() => {
    const m = markerRef.current;
    if (!m) return;
    const cur = m.getLatLng();
    if (roundCoord(cur.lat) !== pin.lat || roundCoord(cur.lng) !== pin.lon) m.setLatLng([pin.lat, pin.lon]);
  }, [pin.lat, pin.lon, ready]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !view) return;
    map.setView([pin.lat, pin.lon], HOME_ZOOM, { animate: false });
    // Only when asked to centre again (`view`), not on every pin move.
  }, [view, ready]);

  return (
    <div className="home-map-wrap">
      <div className="home-map" ref={hostRef} role="application" aria-label="Map of your home. Drag the pin, or press the map, to put it on your building." />
      {touch && !failed && <p className="home-map-hint">Use two fingers to move the map.</p>}
      {failed && <p className="home-map-failed">The map couldn’t load. You can still type the two numbers below.</p>}
    </div>
  );
}

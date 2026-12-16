/**
 * The map in Settings → Your building (docs/BUILDING.md "Settings → Your building"): the photo from above, the
 * buildings Find my building found (tap one to choose it), and your rooms on top, which you can drag into place.
 */
import { useEffect, useRef, useState } from 'react';
import type { Building, LayoutRoom, Site } from '../../../shared/contract';
import { IMAGERY_CREDIT, IMAGERY_URL, OUTLINE_CREDIT } from '../lib/aerial';
import { fromEnu, planToEnu, toEnu, type BuildingCandidate, type P2 } from '../lib/building';
import { HOME_ZOOM } from '../lib/geocode';
import { loadLeaflet, touchFirst } from './HomeMap';

type L = typeof import('leaflet');
type LatLng = [number, number];

export type BuildingMapProps = {
  site: Site;
  /** The buildings found, metres around the site; null before Find my building. */
  candidates: BuildingCandidate[] | null;
  pickedId: string | null;
  /** The building being placed and the north it is placed by. */
  draft: { building: Building; northDeg: number } | null;
  rooms: LayoutRoom[];
  /** The photo from above (not in the demo: its buildings are made up). */
  photo: boolean;
  onPick: (osmId: string) => void;
  /** The home dragged on the map, by metres east and north. */
  onMoveHome: (east: number, north: number) => void;
};

/**
 * The map in Settings → Your building (docs/BUILDING.md): the photo from above around the home, the buildings
 * found (tap one to pick it) and the home's rooms in the accent colour, which a mouse or one finger drags into
 * place. Keyboard and screen readers use the buttons under the map instead.
 */
export function BuildingMap({ site, candidates, pickedId, draft, rooms, photo, onPick, onMoveHome }: BuildingMapProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<{ L: L; map: import('leaflet').Map } | null>(null);
  const [failed, setFailed] = useState(false);
  const [touch] = useState(touchFirst);
  const handlers = useRef({ onPick, onMoveHome });
  handlers.current = { onPick, onMoveHome };
  const latLng = (enu: P2): LatLng => { const p = fromEnu(enu, site); return [p.lat, p.lon]; };

  useEffect(() => {
    let cancelled = false;
    let made: import('leaflet').Map | null = null;
    loadLeaflet().then((Lf) => {
      if (cancelled || !hostRef.current) return;
      const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      made = Lf.map(hostRef.current, {
        center: [site.lat, site.lon], zoom: HOME_ZOOM, maxZoom: 19, minZoom: 15,
        zoomAnimation: !reduced, fadeAnimation: false, attributionControl: false,
        scrollWheelZoom: false, dragging: !touchFirst(), touchZoom: true,
      });
      Lf.control.attribution({ prefix: false }).addAttribution(photo ? `${IMAGERY_CREDIT} · ${OUTLINE_CREDIT}` : 'Made-up buildings (demo)').addTo(made);
      if (photo) Lf.tileLayer(IMAGERY_URL, { maxZoom: 19, crossOrigin: false }).addTo(made);
      setMap({ L: Lf, map: made });
    }).catch((e: unknown) => { console.warn('The building map did not load.', e); if (!cancelled) setFailed(true); });
    return () => { cancelled = true; made?.remove(); setMap(null); };
    // The map is made once for the screen; its place is the saved site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The buildings found: each a tappable outline, the picked one in the accent colour.
  useEffect(() => {
    if (!map || !candidates) return;
    const group = map.L.layerGroup().addTo(map.map);
    for (const c of candidates) {
      const picked = c.osmId === pickedId;
      const shape = map.L.polygon([c.ring.map(latLng), ...c.holes.map((h) => h.map(latLng))], {
        className: 'bmap-building', color: picked ? '#f2b35c' : '#ffffff', weight: picked ? 3 : 2, fillOpacity: picked ? 0.12 : 0.06,
      }).addTo(group);
      shape.on('click', () => handlers.current.onPick(c.osmId));
    }
    return () => { group.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, candidates, pickedId]);

  // A new answer from the map: show every building found, not just the pin's middle.
  useEffect(() => {
    if (!map || !candidates?.length) return;
    const all = candidates.flatMap((c) => c.ring.map(latLng));
    map.map.fitBounds(all, { padding: [24, 24], maxZoom: 19, animate: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, candidates]);

  // The home's rooms (and a saved outline while nothing is found yet), made once and moved with the draft below:
  // remaking them on every move would drop the finger mid-drag.
  const shapes = useRef<{ outline: import('leaflet').Polygon | null; rooms: { room: LayoutRoom; shape: import('leaflet').Polygon }[] } | null>(null);
  const placed = !!draft;
  useEffect(() => {
    if (!map || !placed) return;
    const group = map.L.layerGroup().addTo(map.map);
    const outline = candidates ? null : map.L.polygon([], {
      className: 'bmap-building', color: '#f2b35c', weight: 3, fillOpacity: 0.12, interactive: false,
    }).addTo(group);
    const homeRooms = rooms.filter((r) => (r.polygon?.length ?? 0) >= 3).map((room) => ({
      room,
      shape: map.L.polygon([], { className: 'bmap-home', color: '#f2b35c', weight: 1.5, fillColor: '#f2b35c', fillOpacity: 0.55 }).addTo(group),
    }));
    shapes.current = { outline, rooms: homeRooms };
    const offs = homeRooms.map(({ shape }) => dragHome(shape.getElement() as SVGElement | undefined));
    return () => { for (const off of offs) off?.(); group.remove(); shapes.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, placed, rooms, candidates]);

  useEffect(() => {
    const s = shapes.current;
    if (!s || !draft) return;
    const { building, northDeg } = draft;
    const on = (p: P2) => latLng(planToEnu(p, northDeg, building.origin));
    s.outline?.setLatLngs([building.footprint.map(on), ...(building.holes ?? []).map((h) => h.map(on))]);
    for (const { room, shape } of s.rooms) shape.setLatLngs(room.polygon.map(on));
  });

  /** One finger or the mouse on a room drags the whole home; the map holds still meanwhile. */
  function dragHome(el: SVGElement | undefined): (() => void) | undefined {
    if (!el || !map) return undefined;
    let last: P2 | null = null;
    const at = (e: PointerEvent): P2 => { const p = map.map.mouseEventToLatLng(e); return toEnu(p.lat, p.lng, site); };
    const down = (e: PointerEvent) => {
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      map.map.dragging.disable();
      last = at(e);
    };
    const move = (e: PointerEvent) => {
      if (!last) return;
      const now = at(e);
      handlers.current.onMoveHome(now[0] - last[0], now[1] - last[1]);
      last = now;
    };
    const up = (e: PointerEvent) => {
      if (!last) return;
      last = null;
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (!touchFirst()) map.map.dragging.enable();
    };
    const events = [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up]] as const;
    for (const [name, fn] of events) el.addEventListener(name, fn);
    return () => { for (const [name, fn] of events) el.removeEventListener(name, fn); };
  }

  return (
    <div className="home-map-wrap">
      <div className="home-map bmap" ref={hostRef} role="application" aria-label="Map of the buildings around your home. Tap your building, then drag your home into place." />
      {touch && !failed && <p className="home-map-hint">Use two fingers to move the map.</p>}
      {failed && <p className="home-map-failed">The map couldn’t load. You can still use the buttons below.</p>}
    </div>
  );
}

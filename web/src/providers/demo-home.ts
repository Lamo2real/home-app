/**
 * The pretend home's v1.29 side (providers/demo.ts; docs/INSTALL-AND-SETTINGS.md): gradient lamps and effects, a Hue
 * zone, scenes and a timed scene of the Hue app, switches and sensors, a few shortcuts and automations. All made up.
 */
import type {
  Automation, AutomationState, Device, HomeLayout, HomePrefs, HomeState, HueSceneDetail, Light, LightTarget, MoodResult,
  Site, XY,
} from '../../../shared/contract';
import { emptyPrefs } from '../lib/prefs';
import { sunTimes } from '../lib/sun';

const NAMES: Record<string, [string, string]> = {
  'demo-living-ceiling': ['Ceiling', 'ceiling_round'],
  'demo-living-arc': ['Arc lamp', 'floor_shade'],
  'demo-living-reading': ['Reading lamp', 'floor_lantern'],
  'demo-living-tv': ['TV backlight', 'hue_lightstrip_tv'],
  'demo-dining-pendant': ['Table pendant', 'pendant_round'],
  'demo-kitchen-ceiling': ['Ceiling', 'ceiling_square'],
  'demo-kitchen-strip': ['Under-cabinet', 'hue_lightstrip'],
  'demo-hall-ceiling': ['Ceiling', 'ceiling_round'],
  'demo-hall-entry': ['Entry spot', 'recessed_ceiling'],
  'demo-bedroom-ceiling': ['Ceiling', 'ceiling_round'],
  'demo-bedroom-left': ['Bedside left', 'table_shade'],
  'demo-bedroom-right': ['Bedside right', 'table_shade'],
  'demo-office-ceiling': ['Ceiling', 'ceiling_round'],
  'demo-office-desk': ['Desk lamp', 'table_wash'],
  'demo-bath-ceiling': ['Ceiling', 'recessed_ceiling'],
};

const COLOR = new Set(['demo-living-tv', 'demo-kitchen-strip', 'demo-living-arc', 'demo-office-desk']);
/** Older white lamps: warm to cool is narrower, so a screen can say how far they go. */
const NARROW = new Set(['demo-bedroom-left', 'demo-bedroom-right', 'demo-bath-ceiling']);
const GRADIENT = new Set(['demo-living-tv', 'demo-kitchen-strip']);
export const DEMO_EFFECTS = ['candle', 'fire', 'prism', 'sparkle', 'opal', 'glisten', 'underwater', 'cosmos', 'sunbeam', 'enchant'];

function lampExtras(id: string, color: boolean): Partial<Light> {
  return {
    deviceId: `dev-${id}`,
    connectivity: 'connected',
    mirekRange: NARROW.has(id) ? [153, 454] : [153, 500],
    effects: color ? [...DEMO_EFFECTS] : ['candle', 'sparkle'],
    effect: null,
    effectColour: true,
    timedEffects: ['sunrise', 'sunset'],
    powerUp: { preset: 'safety' },
    ...(GRADIENT.has(id)
      ? { gradient: { points: [], mode: 'interpolated_palette', modes: ['interpolated_palette', 'interpolated_palette_mirrored', 'random_pixelated', 'segmented_palette'], maxPoints: 5 } }
      : {}),
  };
}

const CORNER = ['demo-living-arc', 'demo-living-reading', 'demo-living-tv'];

export function demoHome(layout: HomeLayout): HomeState {
  const lights: Light[] = layout.fixtures
    .filter((f) => f.hueLightId)
    .map((f) => {
      const id = f.hueLightId!;
      const [name, archetype] = NAMES[id] ?? ['Light', 'classic_bulb'];
      const color = COLOR.has(id);
      const evening = f.roomId === 'living' || f.roomId === 'dining';
      return {
        id, name, archetype, roomId: f.roomId,
        on: evening,
        // A lamp that is off remembers how bright it was, as a real one does: switched on, its room lights up.
        brightness: evening ? 55 : 60,
        mirek: 400, xy: null, colorMode: 'ct',
        supports: { dimming: true, ct: true, color },
        reachable: true,
        mirekRange: [153, 500],
        ...lampExtras(id, color),
      } satisfies Light;
    });
  return {
    source: 'demo',
    bridge: { id: 'demo-bridge', name: 'Demo bridge' },
    rooms: layout.rooms.map((r) => ({
      id: r.id, name: r.name, archetype: r.archetype,
      lightIds: lights.filter((l) => l.roomId === r.id).map((l) => l.id),
      groupedLightId: `grp-${r.id}`,
    })),
    lights,
    hueZones: [{ id: 'demo-zone-corner', name: 'Sofa corner', archetype: 'living_room', lightIds: CORNER.filter((id) => lights.some((l) => l.id === id)), groupedLightId: 'grp-demo-zone-corner' }],
    allGroupedLightId: 'grp-all',
    hueScenes: demoHueScenes().map(({ lights: _l, palette: _p, ...s }) => s),
    smartScenes: [{ id: 'demo-natural', name: 'Natural light', roomId: 'living', zoneId: null, active: false }],
    fetchedAt: new Date().toISOString(),
  };
}

const PINK: XY = { x: 0.3833, y: 0.1591 }, BLUE: XY = { x: 0.1691, y: 0.0441 }, GREEN: XY = { x: 0.17, y: 0.7 }, AMBER: XY = { x: 0.5267, y: 0.4133 };

/** The scenes "saved on the pretend bridge". */
export function demoHueScenes(): HueSceneDetail[] {
  const lit = (ids: string[], t: LightTarget) => Object.fromEntries(ids.map((id) => [id, { ...t }]));
  const living = ['demo-living-ceiling', ...CORNER];
  return [
    { id: 'demo-hs-relax', name: 'Relax', roomId: 'living', dynamic: false, status: 'inactive', lights: lit(living, { on: true, brightness: 45, mirek: 447 }), palette: [] },
    {
      id: 'demo-hs-aurora', name: 'Northern lights', roomId: 'living', dynamic: true, speed: 0.5, autoDynamic: false, status: 'inactive', palette: [GREEN, BLUE, PINK],
      lights: { 'demo-living-ceiling': { on: false }, 'demo-living-arc': { on: true, brightness: 50, xy: GREEN }, 'demo-living-reading': { on: true, brightness: 20, mirek: 400 }, 'demo-living-tv': { on: true, brightness: 60, gradient: { points: [GREEN, BLUE, PINK], mode: 'interpolated_palette' } } },
    },
    { id: 'demo-hs-night', name: 'Nightlight', roomId: 'bedroom', dynamic: false, status: 'inactive', palette: [], lights: lit(['demo-bedroom-left', 'demo-bedroom-right'], { on: true, brightness: 2, mirek: 454 }) },
    { id: 'demo-hs-sunset', name: 'Sunset corner', roomId: null, zoneId: 'demo-zone-corner', dynamic: true, speed: 0.3, autoDynamic: true, status: 'inactive', palette: [AMBER, PINK], lights: lit(CORNER, { on: true, brightness: 40, xy: AMBER }) },
  ];
}

// ---------- switches and sensors ----------

const device = (d: Pick<Device, 'id' | 'name' | 'category' | 'archetype' | 'roomId' | 'productName' | 'modelId'> & Partial<Device>): Device => ({
  lightIds: [], manufacturer: 'Demo', firmware: '2.77.45', connectivity: 'connected', update: 'no_update', ...d,
});

/** The devices with no light: the lamps' own are made from the lamps (providers/demo.ts). */
export function demoAccessories(): Device[] {
  return [
    device({ id: 'demo-dimmer', name: 'Hall dimmer', category: 'switch', archetype: 'unknown_archetype', roomId: 'hall', productName: 'Dimmer switch', modelId: 'DEMO-DIM', buttons: 4, battery: { level: 82, state: 'normal' }, zigbeeAddress: '00:00:00:00:00:00:02:01' }),
    device({ id: 'demo-dial', name: 'Sofa dial', category: 'switch', archetype: 'unknown_archetype', roomId: 'living', productName: 'Tap dial switch', modelId: 'DEMO-DIAL', buttons: 4, battery: { level: 9, state: 'low' }, zigbeeAddress: '00:00:00:00:00:00:02:02' }),
    device({ id: 'demo-module', name: 'Kitchen wall switch', category: 'switch', archetype: 'unknown_archetype', roomId: 'kitchen', productName: 'Wall switch module', modelId: 'DEMO-WALL', buttons: 2, battery: { level: 100, state: 'normal' }, zigbeeAddress: '00:00:00:00:00:00:02:03' }),
    device({ id: 'demo-motion-hall', name: 'Hall sensor', category: 'sensor', archetype: 'unknown_archetype', roomId: 'hall', productName: 'Motion sensor', modelId: 'DEMO-MOTION', motion: { enabled: true, sensitivity: 2, maxSensitivity: 4 }, battery: { level: 64, state: 'normal' }, zigbeeAddress: '00:00:00:00:00:00:03:01' }),
    device({ id: 'demo-motion-bath', name: 'Bathroom sensor', category: 'sensor', archetype: 'unknown_archetype', roomId: 'bath', productName: 'Motion sensor', modelId: 'DEMO-MOTION', motion: { enabled: false, sensitivity: 1, maxSensitivity: 2 }, battery: { level: 3, state: 'critical' }, connectivity: 'connectivity_issue', zigbeeAddress: '00:00:00:00:00:00:03:02' }),
    device({ id: 'demo-bridge-device', name: 'Demo bridge', category: 'bridge', archetype: 'bridge_v2', roomId: null, productName: 'Hue Bridge', modelId: 'DEMO-BRIDGE', update: 'ready_to_install' }),
  ];
}

// ---------- Lumen's own, already there ----------

export function demoPrefs(): HomePrefs {
  return {
    ...emptyPrefs(),
    version: 1,
    shortcuts: [
      { id: 'demo-cosy', name: 'Living room 40 % 2700 K', pinned: true, action: { type: 'set', groupId: 'living', on: true, brightness: 40, kelvin: 2700 } },
      { id: 'demo-bedtime', name: 'Bedtime', pinned: true, action: { type: 'scene', sceneId: 'night' } },
    ],
    zones: [{ id: 'z_00000000000000d1', name: 'Reading spots', archetype: 'other', lightIds: ['demo-living-reading', 'demo-bedroom-left'] }],
  };
}

const EVERY_DAY = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export function demoAutomations(timeZone: string): Automation[] {
  return [
    {
      id: 'demo-wake', name: 'School mornings', enabled: false, timeZone, targets: { groupIds: ['bedroom'], lightIds: [] },
      kind: 'wake', time: { at: 'clock', time: '07:00' }, days: ['mon', 'tue', 'wed', 'thu', 'fri'], fadeMin: 20, brightness: 80, mirek: 300,
    },
    {
      id: 'demo-sunset', name: 'Lights at sunset', enabled: true, timeZone, targets: { groupIds: ['living'], lightIds: [] },
      kind: 'schedule', time: { at: 'sunset', offsetMin: -15 }, days: [...EVERY_DAY], fadeMin: 10, look: { kind: 'state', state: { on: true, brightness: 50, mirek: 400 } },
    },
    {
      id: 'demo-day', name: 'Office daylight', enabled: false, timeZone, targets: { groupIds: ['office'], lightIds: [] },
      kind: 'day', days: [...EVERY_DAY], slots: [
        { time: { at: 'clock', time: '08:00' }, fadeMin: 30, look: { kind: 'state', state: { on: true, brightness: 100, mirek: 233 } } },
        { time: { at: 'sunset', offsetMin: 0 }, fadeMin: 30, look: { kind: 'state', state: { on: true, brightness: 60, mirek: 370 } } },
      ],
    },
  ];
}

export const demoBridgeAutomations = () => [{ id: 'demo-bridge-night', name: 'Hall night light', enabled: true, status: 'running' }];

/**
 * When the pretend home would run it next, by this device's clock (no worker runs in the demo); null when it is off,
 * a timer, or its sun time does not happen.
 */
export function demoNextAt(a: Automation, now: Date, site: Site | null): string | null {
  if (!a.enabled || a.kind === 'timer') return null;
  const times = a.kind === 'day' ? a.slots.map((s) => s.time) : [a.time];
  const days = a.days.length ? a.days : EVERY_DAY;
  for (let ahead = 0; ahead <= 7; ahead++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, 12);
    if (!days.includes(EVERY_DAY[(day.getDay() + 6) % 7]!)) continue;
    const at = times.flatMap((t) => {
      if (t.at === 'clock') {
        const [h, m] = t.time.split(':').map(Number);
        return [new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime()];
      }
      const sun = site && sunTimes(day, site.lat, site.lon)[t.at];
      return sun ? [sun.getTime() + t.offsetMin * 60_000] : [];
    }).filter((x) => x > now.getTime());
    if (at.length) return new Date(Math.min(...at)).toISOString();
  }
  return null;
}

export const idleState = (id: string): AutomationState => ({ id, running: false, nextAt: null, endsAt: null, lastRunAt: null, lastError: null });

/** The demo's one idea for any words: no model is asked. */
export function demoMood(): MoodResult {
  return {
    say: 'A sample idea: warm and low, like a fire at the end of the day. The demo does not ask the AI.',
    scene: { id: 'mood-demo', name: 'Warm evening', builtIn: false, swatch: '#ffb35c', default: { on: true, brightness: 35, mirek: 420 } },
    automation: null,
  };
}

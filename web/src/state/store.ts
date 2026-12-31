/**
 * The single app store (CONTRACT.md §2 HomeState, §5 HomeLayout, §4 Scenes): status, home, layout, scenes,
 * polling and the Hue-busy retry (CONTRACT.md "v1.6"), and undo history (docs/LAYOUT-EDITOR.md).
 * v1.29 (docs/HUE.md): groups, the pacing of group commands, shortcuts and undo of a lamp change; prefs, automations,
 * devices, rooms and moods are each kept by a file of their own next to this one.
 */
import { useRef, useSyncExternalStore } from 'react';
import type {
  AppScene, AutomationsResponse, Building, CommandResult, Device, Fixture, FixtureKind, GroupId, HomeLayout, HomePrefs, HomeState,
  Light, LightCommand, LightTarget, MeResponse, MoodJob, SceneRecall, Site, SkyResponse, TimeOfDay, Wall, ReadyScene, XY,
} from '../../../shared/contract';
import { cleanBuilding } from '../lib/building';
import { bulbsOf, lampOf } from '../lib/bulbs';
import { kelvinToLampMirek, kelvinToRgb, rgbToXy } from '../lib/color';
import { fixtureKindForArchetype } from '../lib/catalog';
import demoLayout from '../engine/demo-layout.json';
import { allScenes } from '../lib/ready-scenes';
import { fitTarget, intendedHome, matches, planScene, toCommand } from '../lib/scenes';
import { allGroups, compress, groupByGroupedLight, groupById, oneGroup, type Group } from '../lib/groups';
import { draggedGroup, lampState, planBack, planLook, REASONS, type Look } from '../lib/looks';
import { emptyPrefs, setReadyScene } from '../lib/prefs';
import { shortcutById, shortcutPlan } from '../lib/shortcuts';
import { clamp } from '../lib/math';
import { backInRoom, joinInPlan, partInPlan, whyNotJoin } from '../lib/join-lamps';
import { matchRooms, moveToRoom, placeLights, unlinkedCopy } from '../lib/placement';
import { replaceable, roomsFromHue, swapsHome } from '../lib/rooms-from-hue';
import {
  addBulb, cleanFixture, nameFixture, oneLampEach, removeBulb, elementExists, emptyLayout, followPiece, gatherLamps, History, JOIN_TOLERANCE, moveFixture as moveLayoutFixture, normalizeNorth,
  setBuilding, setFixtureHeight, setFixtureRotation, setSite, settleLamps, standLamp, updateRoom, validLatitude, validLongitude, wallMount, withStreetAnswer, withWindowIds,
  type ElementRef, type Point,
} from '../lib/layout-edit';
import type { Provider } from '../providers/types';
import { ProviderError } from '../providers/types';
import { SKY_REFRESH_MS, SUN_STEP_MS } from './live';
import { AutomationsKeeper } from './automations';
import { DevicesKeeper } from './devices';
import type { Host, LoadStatus } from './host';
import { MoodKeeper } from './mood';
import { NOT_REACHED_TEXT, PrefsKeeper } from './prefs';
import { BridgeKeeper } from './rooms';
import { PlaceKeeper, type PlacePack, type PlaceState, type PlaceStep } from '../lib/place';
import type { PlaceParcel } from '../lib/place-file';
import { playSound } from '../lib/sound';
import { fit, newClashes, REACH, tidy } from '../lib/fit';
import { NO_SETUP, readSetup, type SetupKept, type StepId } from '../lib/setup';
import { readItem, writeItem } from '../lib/storage';
import { TIMEOUT_TEXT } from '../lib/timeout';
import { notePassed, noteServerAnswer, sayStreetYes, streetYes, wasPassed } from '../lib/street-yes';
import { dropUnsent, forgetUnsent, keepUnsent, readUnsent, type Kept, type Unsent } from '../lib/unsent';

/** 'hue_busy': Hue said "too many requests" before the home ever loaded; the app tries again by itself. */
type Status = 'booting' | 'signed_out' | 'unlinked' | 'ready' | 'error' | 'hue_busy';
type Selection = { kind: 'light'; id: string } | null;
type Pending = { target: LightTarget; since: number };
/** The owner's choice of sky in the 3D home: the real one, or one of the fixed moods. Null: not chosen yet. */
type SkyPref = 'live' | 'preset' | null;
/** Where the weather for Live stands: 'unavailable' keeps showing the last good answer, if any. */
export type SkyStatus = 'idle' | 'loading' | 'ok' | 'unavailable' | 'no_site';

export type AppState = {
  status: Status;
  mode: 'demo' | 'hue';
  message: string | null;          // last problem, phrased for the owner
  me: MeResponse | null;
  layout: HomeLayout;
  home: HomeState | null;
  pending: Record<string, Pending>;
  failed: Record<string, string>;  // lightId -> reason
  handSet: Readonly<Record<string, number>>;  // lightId -> when it was last set from this screen (lib/daylight.ts)
  customScenes: AppScene[];
  /** v1.29: Lumen's own order, hiding, zones, folders and shortcuts (`store.prefs`). Empty until read. */
  prefs: HomePrefs;
  prefsStatus: LoadStatus;
  /** `store.devices`: null until asked for. */
  devices: Device[] | null;
  devicesStatus: LoadStatus;
  /** `store.automations`: null until asked for. */
  automations: AutomationsResponse | null;
  automationsStatus: LoadStatus;
  /** `store.mood`: the idea being made or shown. */
  mood: MoodJob | null;
  /** The last change to lamps can be taken back (`undoLamps`): when it was made, and to how many. */
  lampUndo: { at: number; lamps: number } | null;
  selection: Selection;
  focusRoom: string | null;        // layout room id
  /** The fixed mood shown when Live is off (or has no site to work from). */
  timeOfDay: TimeOfDay;
  /** Live or a fixed mood, as the owner chose (kept on this device). */
  skyPref: SkyPref;
  /** The last weather from `GET /api/sky` for the site; null until one arrives. */
  sky: SkyResponse | null;
  skyStatus: SkyStatus;
  /** The sun's clock (ms): moved on every 30 s while Live runs, so the sun moves in small steps. */
  now: number;
  editMode: boolean;
  /** Element selected on the Plan (docs/LAYOUT-EDITOR.md). */
  planSelection: ElementRef | null;
  /** The "Scan a lamp" sheet is open (docs/HUE.md "Scan a lamp"). */
  scanning: boolean;
  /** A scanned lamp the Plan is to show (it has a place) or to place next, as `kind`. The Plan takes it, once. */
  lampForPlan: { lightId: string; kind?: FixtureKind } | null;
  /** Said when a change to the plan was refused or moved so nothing ends inside a wall or another thing. `n` counts up. */
  planNote: { words: string; ref: ElementRef | null; n: number } | null;
  layoutHistory: { canUndo: boolean; canRedo: boolean };
  /** A save of the floor plan did not work, and the server still does not have it: the Plan says so. */
  notSaved: boolean;
  lastSync: number | null;
  online: boolean;
  /**
   * The owner turned or confirmed the Plan's compass for this home (kept on this device). North 0
   * is also the starting value, so this is how a home whose north really is 0° shows "all set".
   */
  northConfirmed: boolean;
  /** Getting started (docs/GETTING-STARTED.md): what was skipped, put away or tried, kept per person on this device. */
  setup: SetupKept;
  /** Lamps the owner put away from the "not on your plan" note, kept per person on this device. */
  lampsAway: string[];
  /** The bridge was connected on this device before, and Hue's side no longer lets Lumen in. */
  lampsLost: boolean;
  /** The Hue Bridge did not answer at the start: the owner may open Lumen without the lamps and connect again. */
  bridgeSilent: boolean;
  /**
   * Hue is busy (rate limited) or the API served its last good snapshot (`stale`): the home stays on
   * screen with a quiet note, and polling slows down until Hue answers again.
   */
  hueBusy: boolean;
  /**
   * What the real building and the street around the home look like (docs/PLACE.md), or null: not loaded yet, or none
   * was added. It comes after the home shows and may never come; `placeStatus` says where that stands.
   */
  place: PlacePack | null;
  placeStatus: PlaceState['placeStatus'];
};

const CONFIRM_TIMEOUT = 4000;
/** Poll every this many ms normally, and while a command waits for the lamp to confirm it. */
export const POLL_MS = 5000;
const DEMO_POLL_MS = 3000;
const PENDING_POLL_MS = 1500;
/** A poll older than this when the app comes back is taken for lost. */
const OLD_POLL_MS = 4000;
/** While Hue is busy, polls slow down: doubling from POLL_MS up to this. */
const BUSY_POLL_MAX_MS = 60_000;
/** The longest wait the API's `retryInSeconds` can ask for: its back-off ceiling, so a bad value can't stop polling. */
const BUSY_HINT_MAX_MS = 5 * 60_000;
/** Hue busy before the first load: try again after 3 s, 6 s, 12 s … up to 60 s. */
const BUSY_RETRY_FIRST_MS = 3000;
const BUSY_RETRY_MAX_MS = 60_000;
/** A lamp or room switched on comes on at least this bright (0..100), so "on" is never dark. */
const MIN_ON_BRIGHTNESS = 30;
/** Fades, ms: one lamp switched, a slider move, a whole room switched. */
const TOGGLE_TRANSITION_MS = 300;
const SLIDER_TRANSITION_MS = 200;
const ROOM_TRANSITION_MS = 400;
/** Slider moves are sent at most this often. */
const SLIDER_THROTTLE_MS = 150;
/** Hue takes about one group command a second (CONTRACT "v1.29 Pacing"): a held slider sends a group no oftener. */
export const GROUP_GAP_MS = 1000;
/** Slider moves of one lamp or group closer together than this are one change to undo. */
export const UNDO_GESTURE_MS = 2000;
/** Layout edits are saved this long after the last one. */
const SAVE_DEBOUNCE_MS = 800;
/** A save that did not get through is tried again after 5 s, 10 s, 20 s … up to a minute, and when the internet is back. */
const SAVE_RETRY_FIRST_MS = 5000;
const SAVE_RETRY_MAX_MS = 60_000;
/** Other devices saved first this many times in a row: wait a little instead of racing them. */
const MAX_CLASHES = 5;
/** Copies sent without an answer: this many are remembered, and this many of those are kept on the device too. */
const MAX_COPIES = 20;
const KEPT_COPIES = 3;
/** A press that could not go out this long after it was made is not sent: somebody may have used the lamp since. */
const STALE_PRESS_MS = 10_000;
/** Signing out waits this long for a last try at saving the floor plan. */
const SIGN_OUT_SAVE_MS = 4000;
export const NOT_SAVED_TEXT = 'Your floor plan is not saved yet. Lumen keeps trying by itself.';
/** A home swapped whole met one drawn elsewhere (`mergeLayouts`). */
export const NOT_PUT_TEXT = 'Your plan was changed on another device, so that change was not made. This is the newest plan.';
/** What the owner is told stays this long, or until Dismiss. */
export const MESSAGE_MS = 10_000;

/** Hue (or the API on its behalf) said "too many requests". The day's AI ideas used up is a 429 too, but not Hue's. */
function isRateLimited(e: unknown): boolean {
  return e instanceof ProviderError && (e.code === 'hue_rate_limited' || (e.status === 429 && e.code !== 'mood_daily_limit'));
}

/**
 * What the boot screen and the toast say when loading the home failed: plain words, never a status
 * number. The API's own messages are already plain sentences (CONTRACT.md §7); a gateway error with no
 * body (`http_<status>`, hue-api.ts) and anything that is not a ProviderError get a sentence of ours.
 */
export function errorText(e: unknown): string {
  if (!(e instanceof ProviderError)) return 'Something went wrong. Try again.';
  if (e.code === 'hue_unavailable') return 'Your Hue Bridge isn’t answering. Check it has power and internet, then try again.';
  if (e.code === 'internal_error' || (e.code.startsWith('http_') && e.status >= 500)) {
    return 'Lumen isn’t answering right now. Try again in a moment.';
  }
  if (e.code.startsWith('http_')) return 'Something went wrong. Try again.';
  return e.message || 'Something went wrong. Try again.';
}

/** localStorage key of the owner's sky choice: 'live', or the fixed mood picked (a TimeOfDay). */
export const SKY_PREF_KEY = 'lumen.sky';
/** After a failed weather fetch, try again this much later (ms). */
export const SKY_RETRY_MS = 60_000;

/** Live is what the owner picked, or (never having picked) the default once the home has a location. */
export function liveSelected(s: Pick<AppState, 'skyPref' | 'layout'>): boolean {
  return s.skyPref === 'live' || (s.skyPref === null && !!s.layout.site);
}

/** Live is picked and can run: the home has a location. Otherwise the fixed mood shows. */
export function liveActive(s: Pick<AppState, 'skyPref' | 'layout'>): boolean {
  return liveSelected(s) && !!s.layout.site;
}

/** The weather is asked for per ~1 km (2 decimals), like the API does: a key per place. */
export const skyKey = (site: Site) => `${site.lat.toFixed(2)},${site.lon.toFixed(2)}`;

const finiteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const CONDITIONS = new Set(['clear', 'partly_cloudy', 'overcast', 'fog', 'rain', 'snow', 'thunder']);

/** A `GET /api/sky` answer the light model can use, or null when it is not one. */
export function cleanSky(v: unknown): SkyResponse | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (!finiteNum(o.cloudCover) || !finiteNum(o.directRadiation) || !finiteNum(o.diffuseRadiation)) return null;
  if (typeof o.condition !== 'string' || !CONDITIONS.has(o.condition)) return null;
  const fetchedAt = typeof o.fetchedAt === 'string' && !Number.isNaN(Date.parse(o.fetchedAt)) ? o.fetchedAt : null;
  if (!fetchedAt) return null;
  return {
    cloudCover: Math.min(100, Math.max(0, o.cloudCover)),
    directRadiation: Math.max(0, o.directRadiation),
    diffuseRadiation: Math.max(0, o.diffuseRadiation),
    isDay: o.isDay === true,
    condition: o.condition as SkyResponse['condition'],
    fetchedAt,
    stale: o.stale === true,
  };
}

/**
 * A layout's `site` the app can use: finite coordinates in range and a finite north (normalised to
 * [0, 360)), and nothing else (no other field rides along). Undefined when it is not one.
 */
export function cleanSite(v: unknown): Site | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (!validLatitude(o.lat) || !validLongitude(o.lon) || !finiteNum(o.northDeg)) return undefined;
  return { lat: o.lat, lon: o.lon, northDeg: normalizeNorth(o.northDeg) };
}

/** A layout from the provider with its `site` checked (see cleanSite): a broken site is dropped. */
export function withCleanSite(layout: HomeLayout): HomeLayout {
  if (!('site' in layout)) return layout;
  const site = cleanSite(layout.site);
  const { site: _raw, ...rest } = layout;
  return site ? { ...rest, site } : rest;
}

/** A layout from the provider with its `building` checked (lib/building cleanBuilding): a broken one is dropped. */
export function withCleanBuilding(layout: HomeLayout): HomeLayout {
  if (!('building' in layout)) return layout;
  const building = cleanBuilding(layout.building);
  const { building: _raw, ...rest } = layout;
  return building ? { ...rest, building } : rest;
}

const TIMES_OF_DAY: readonly TimeOfDay[] = ['sunrise', 'afternoon', 'sunset', 'blue_hour', 'night'];

/** The sky choice kept on this device: Live, a fixed mood, or nothing chosen yet. */
export function readSkyPref(): { pref: SkyPref; timeOfDay: TimeOfDay | null } {
  const v = readItem(SKY_PREF_KEY);
  if (v === 'live') return { pref: 'live', timeOfDay: null };
  if (TIMES_OF_DAY.includes(v as TimeOfDay)) return { pref: 'preset', timeOfDay: v as TimeOfDay };
  return { pref: null, timeOfDay: null };
}

const writeSkyPref = (v: 'live' | TimeOfDay) => writeItem(SKY_PREF_KEY, v);
/** localStorage prefix of "north was confirmed", per home (the signed-in account, or the demo). */
export const NORTH_SET_KEY = 'lumen.northSet';

const readFlag = (key: string) => readItem(key) === '1';
const writeFlag = (key: string, on: boolean) => writeItem(key, on ? '1' : null);

/** localStorage prefix of the Hue light ids auto-placement has seen, per bridge. */
const OFFERED_KEY = 'lumen.hue.offered';
/** localStorage prefixes, per person: the bridge was connected here once; lamps put away from the note. */
const HAD_HUE_KEY = 'lumen.hue.had';
const AWAY_KEY = 'lumen.lamps.away';

const readIds = (key: string): string[] => {
  try {
    const ids: unknown = JSON.parse(readItem(key) ?? '[]');
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  } catch { return []; }
};

/** A slider target waiting to be sent: one command, the lights it should move to `expected`. */
type SliderEntry = { target: LightCommand['target']; command: LightTarget; expected: Map<string, LightTarget>; at: number; again?: boolean };

/** A request to these lamps, on its way or (not `sent` yet) waiting for the one before it, with the commands it will send. */
type Flight = { lamps: Set<string>; sent: boolean; done: Promise<unknown>; commands: LightCommand[] };

/** Does the newer command say everything the older one does, so that the older one need not be sent at all? */
const covers = (newer: LightCommand | undefined, older: LightCommand) => !!newer && (newer.on === false || (
  (older.on === undefined || newer.on !== undefined) && (older.brightness === undefined || newer.brightness !== undefined)
  && ((older.mirek === undefined && !older.xy) || newer.mirek !== undefined || !!newer.xy)
  && (!older.gradient || !!newer.gradient || !!newer.xy || newer.mirek !== undefined) && (!older.effect || !!newer.effect)
  && !older.timedEffect));

/** Does this new target replace a slider move still waiting? Only a plain "on" does not: it leaves the brightness alone. */
const replaces = (t: LightTarget | undefined) => !!t && (!t.on || Object.keys(t).length > 1);

/**
 * `newer` with what `older` asked of the same lamp and `newer` says nothing about: how bright, its colour or white,
 * what moves. The newer value wins; a colour, a white and stripes take each other's place. `newer` itself when nothing
 * is added.
 */
function withKept(newer: LightTarget, older: LightTarget | undefined): LightTarget {
  if (!newer.on || !older?.on) return newer;
  const more: Partial<LightTarget> = {};
  if (newer.brightness === undefined && older.brightness !== undefined) more.brightness = older.brightness;
  if (newer.mirek === undefined && !newer.xy && !newer.gradient && (!newer.effect || newer.effect.name === 'no_effect')) {
    if (older.gradient) more.gradient = older.gradient;
    else if (older.xy) more.xy = older.xy;
    else if (older.mirek !== undefined) more.mirek = older.mirek;
    if (!newer.effect && older.effect) more.effect = older.effect;
  }
  return Object.keys(more).length ? { ...newer, ...more } : newer;
}

/** A plain switch on (CONTRACT.md "v1.35"): a lamp Automatic has comes on in the light for now. */
const asFollow = (c: LightCommand): LightCommand => (c.on ? { ...c, follow: true } : c);
/** Says "on" and nothing about how bright or what colour. */
const bareOn = (t: object) => (t as { on?: boolean }).on === true && Object.values(t).filter((v) => v !== undefined).length === 1;
/** Does a slider move ask for a light of its own? */
const wantsLight = (t: LightTarget) => t.brightness !== undefined || t.mirek !== undefined || !!t.xy || !!t.gradient || !!t.effect;

/**
 * Why a whole send failed, as a per-lamp reason (the request never reached the bridge,
 * so "the bridge refused" would be wrong). Null when the session or link ended instead.
 */
function sendFailureReason(e: unknown): string | null {
  if (!(e instanceof ProviderError)) return 'unavailable';
  if (e.code === 'signed_out' || e.code === 'hue_not_linked' || e.code === 'hue_client_not_configured') return null;
  if (e.code === 'network' || e.code === 'timeout') return 'offline';
  if (e.code === 'hue_rate_limited' || e.status === 429) return 'busy';
  if (e.status >= 400 && e.status < 500) return 'rejected';
  return 'unavailable';
}

/**
 * Stable JSON (sorted keys), so equal values compare equal whatever order their keys were set in.
 * Absent (undefined) and null stay different: a lamp's `shade: null` ("no shade") is a change from
 * an absent shade (the built-in one).
 */
function canon(v: unknown): string {
  if (v === undefined) return 'undefined';
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** A short fingerprint of what a layout holds (not its version): equal for equal plans (cyrb53). */
function print(layout: HomeLayout): string {
  const text = canon({ ...layout, version: 0 });
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

/** The emails box is not ticked, so the API keeps this account's home closed (CONTRACT v1.17 "The gate"). */
const isClosed = (me: MeResponse | null) => !!me?.consent && !me.consent.subscribed && !me.consent.exempt;

/**
 * Will asking again give the same "no"? True for our API's answer about the plan itself, not for trouble on the way:
 * a session to renew (401), or a page that is not in our error shape (`http_<status>`: a gateway, a Wi-Fi sign-in).
 */
const isFinal = (e: unknown) => e instanceof ProviderError && e.status >= 400 && e.status < 500
  && ![401, 408, 429].includes(e.status) && !e.code.startsWith('http_');

/** What only the device that made it can have put in a plan: each room, piece and lamp by id, each wall by its ends. */
const marks = (l: HomeLayout) => new Set([
  ...[...l.rooms, ...l.furniture, ...l.fixtures].map((x) => x.id),
  ...l.walls.map((w) => canon([w.a, w.b])),
]);

/** Is every change `copy` made to what `saved` already had (the name, a moved piece, a deleted wall) in `theirs`? */
function shows(saved: HomeLayout, copy: HomeLayout, theirs: HomeLayout): boolean {
  const had = marks(saved);
  const old = <T extends Keyed>(items: T[]) => items.filter((x) => had.has(x.id));
  const changes = {
    ...copy, rooms: old(copy.rooms), furniture: old(copy.furniture), fixtures: old(copy.fixtures),
    walls: copy.walls.filter((w) => had.has(canon([w.a, w.b]))),
  };
  return print(rebaseLayout(saved, changes, theirs)) === print(rebaseLayout(saved, saved, theirs));
}

/**
 * A copy sent without an answer that got through, and was changed by another device since: theirs holds something only
 * that copy had. The changes made here are then told apart from it, not from the older copy (`saved`), so a wall added
 * and then made thicker over there stays one wall. Null on any doubt, for what the copy had is not sent again: two
 * devices can draw the same wall, so its other changes must be in theirs too, and the server's version must have moved
 * twice (that save, then theirs). The oldest copy that explains it.
 * `spent`: a copy's marks that had left this window before without the rest of it (kept here, another window can have
 * saved them), so finding them in theirs says nothing about this copy.
 */
function landed(saved: HomeLayout | null, copies: HomeLayout[], theirs: HomeLayout, spent: (copy: HomeLayout) => string[] | undefined): HomeLayout | null {
  if (!saved || theirs.version < saved.version + 2) return null;
  const had = marks(saved);
  const there = marks(theirs);
  const added = copies.map((copy) => ({ copy, new: [...marks(copy)].filter((m) => !had.has(m)) }));
  const proven = added.flatMap((a) => a.new.filter((m) => there.has(m)));
  if (!proven.length) return null;
  return added.find((a) => proven.every((m) => a.new.includes(m)) && proven.some((m) => !spent(a.copy)?.includes(m))
    && shows(saved, a.copy, theirs))?.copy ?? null;
}

type Keyed = { id: string };

/**
 * `there` (the server's copy of one item) with every field this device changed since `was` set to `mine`'s value,
 * field by field: a field not changed here keeps the server's value. `skip` leaves a field to the caller.
 */
function applyLocalChanges<T extends object>(there: T, was: T | undefined, mine: T, skip?: (key: string) => boolean): T {
  const out = { ...there } as Record<string, unknown>;
  const m = mine as Record<string, unknown>;
  const w = (was ?? {}) as Record<string, unknown>;
  for (const key of new Set([...Object.keys(w), ...Object.keys(m)])) {
    if (skip?.(key) || canon(m[key]) === canon(w[key])) continue;
    if (m[key] === undefined) delete out[key]; else out[key] = structuredClone(m[key]);
  }
  return out as T;
}

/**
 * Three-way merge of one id'd collection: what `local` deleted, added or changed since `base`
 * is applied to `next` (the server's copy), field by field, so the other device's edits to other
 * fields and other items survive. An item the other device deleted stays deleted, even if it
 * was changed here. `added` can adjust an item added here before it joins (never drops it).
 */
function mergeById<T extends Keyed>(
  base: T[] | undefined, local: T[], next: T[],
  opts: { skipField?: (key: string) => boolean; added?: (item: T) => T } = {},
): { items: T[]; changed: { item: T; before: T | undefined }[] } {
  const baseById = new Map((base ?? []).map((x) => [x.id, x]));
  const localIds = new Set(local.map((x) => x.id));
  // Deleted here: gone from the server's copy too.
  let items = base ? next.filter((x) => !(baseById.has(x.id) && !localIds.has(x.id))) : next.slice();
  const changed: { item: T; before: T | undefined }[] = [];
  for (const item of local) {
    const before = baseById.get(item.id);
    if (before && canon(before) === canon(item)) continue; // untouched here
    const i = items.findIndex((x) => x.id === item.id);
    if (i >= 0) {
      items = items.slice();
      items[i] = applyLocalChanges(items[i]!, before, item, opts.skipField);
      changed.push({ item, before });
    } else if (!before) {
      const copy = structuredClone(item);
      items = [...items, opts.added ? opts.added(copy) : copy]; // added here
      changed.push({ item, before });
    }
  }
  return { items, changed };
}

const sameEnds = (x: Wall, y: Wall) =>
  Math.hypot(x.a[0] - y.a[0], x.a[1] - y.a[1]) <= JOIN_TOLERANCE && Math.hypot(x.b[0] - y.b[0], x.b[1] - y.b[1]) <= JOIN_TOLERANCE;
/**
 * Could `y` be `x` after one edit? Every single edit keeps an end where it was (dragging the
 * other end, length, angle, thickness, height, doors) or keeps length and direction (moving it).
 */
const editedFrom = (x: Wall, y: Wall) =>
  [x.a, x.b].some((p) => [y.a, y.b].some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= JOIN_TOLERANCE))
  || Math.hypot((x.b[0] - x.a[0]) - (y.b[0] - y.a[0]), (x.b[1] - x.a[1]) - (y.b[1] - y.a[1])) <= JOIN_TOLERANCE;

/**
 * Walls have no ids, so a wall is matched by its content, then by where it stands. What this
 * device changed since `base` is applied to `next` (the server's copy) in place, field by field:
 * moving a wall here while the other device put a door in it gives one wall, moved, with the
 * door, at the index it had. A wall deleted here goes; one added here is appended; one the other
 * device deleted (or moved too) stays as the other device left it.
 */
function mergeWalls(base: Wall[] | undefined, local: Wall[], next: Wall[]): Wall[] {
  if (!base) {
    // No common copy: keep the server's walls and add the ones it doesn't have.
    const have = new Map<string, number>();
    for (const w of next) have.set(canon(w), (have.get(canon(w)) ?? 0) + 1);
    const out = next.slice();
    for (const w of local) {
      const k = canon(w);
      const n = have.get(k) ?? 0;
      if (n > 0) have.set(k, n - 1); else out.push(structuredClone(w));
    }
    return out;
  }
  const baseKeys = base.map(canon), localKeys = local.map(canon), nextKeys = next.map(canon);
  // Pair each base wall with the local wall that is still the same (same index first).
  const usedLocal = new Set<number>();
  const kept = base.map((_, i) => {
    if (localKeys[i] === baseKeys[i] && !usedLocal.has(i)) { usedLocal.add(i); return true; }
    return false;
  });
  base.forEach((_, i) => {
    if (kept[i]) return;
    const j = localKeys.findIndex((k, x) => !usedLocal.has(x) && k === baseKeys[i]);
    if (j >= 0) { usedLocal.add(j); kept[i] = true; }
  });
  const added = local.map((_, j) => j).filter((j) => !usedLocal.has(j));
  // A base wall gone here was deleted, or changed into one of the added walls that it could have
  // become in one edit: the one at its index first (edits keep a wall's index), else any.
  const pairedLocal = new Set<number>();
  const changedTo = new Map<number, number>();
  base.forEach((bw, i) => {
    if (kept[i]) return;
    const same = added.includes(i) && !pairedLocal.has(i) && editedFrom(bw, local[i]!) ? i : -1;
    const j = same >= 0 ? same : added.find((x) => !pairedLocal.has(x) && editedFrom(bw, local[x]!)) ?? -1;
    if (j >= 0) { pairedLocal.add(j); changedTo.set(i, j); }
  });

  const out: (Wall | null)[] = next.slice();
  const usedNext = new Set<number>();
  base.forEach((bw, i) => {
    if (kept[i]) return;
    // The server's copy of this wall: unchanged there, else changed there but still in place.
    let at = nextKeys.findIndex((k, x) => !usedNext.has(x) && out[x] && k === baseKeys[i]);
    if (at < 0) at = next.findIndex((w, x) => !usedNext.has(x) && out[x] && sameEnds(w, bw));
    if (at < 0) return; // the other device deleted or moved it: its change stands
    usedNext.add(at);
    const j = changedTo.get(i);
    if (j === undefined) { out[at] = null; return; } // deleted here
    out[at] = applyLocalChanges(next[at]!, bw, local[j]!);
  });
  const result = out.filter((w): w is Wall => w !== null);
  // Added here. The server may have it already (a save that got through while its answer was lost): once is enough.
  const theirs = nextKeys.filter((_, x) => !usedNext.has(x));
  for (const k of baseKeys) { const x = theirs.indexOf(k); if (x >= 0) theirs.splice(x, 1); }
  for (const j of added) {
    if (pairedLocal.has(j)) continue;
    const x = theirs.indexOf(localKeys[j]!);
    if (x >= 0) theirs.splice(x, 1); else result.push(structuredClone(local[j]!));
  }
  return result;
}

const withoutAnswer = (b: Building | undefined) => b && { ...b, streetOk: undefined };

/**
 * The answer about the street (CONTRACT v1.32) is merged apart from the rest of the building, so saying it never puts an
 * older building back: one said here since `base` counts, else the server's.
 */
function keepStreetAnswer(next: HomeLayout, base: HomeLayout | null, local: HomeLayout, fresh: HomeLayout): void {
  const id = next.building?.osmId;
  if (!next.building || !id) return;
  const of = (l: HomeLayout | null) => (l?.building?.osmId === id ? l.building.streetOk : undefined);
  const mine = of(local), ok = base && mine !== undefined && mine !== of(base) ? mine : of(fresh) ?? mine;
  if (ok === next.building.streetOk) return;
  next.building = { ...next.building };
  if (ok === undefined) delete next.building.streetOk; else next.building.streetOk = ok;
}

/**
 * Re-applies what changed locally since `base` (the last copy the server had) onto `fresh`
 * (what the server has now), so a genuine conflict keeps both devices' edits: additions and
 * deletions of walls, rooms, furniture and lamps, and changed fields of each. A Hue light shown
 * by a lamp on the server is not taken over by a lamp linked here (a lamp added here is still
 * added, unlinked, unless the app itself made it for that light); a Hue room linked here is taken
 * from any other model room.
 */
export function rebaseLayout(base: HomeLayout | null, local: HomeLayout, fresh: HomeLayout): HomeLayout {
  const next = structuredClone(fresh);
  if (base) {
    if (local.name !== base.name) next.name = local.name;
    if (local.placeholder !== base.placeholder) next.placeholder = local.placeholder;
    // The site as a whole: the location and north are set together (Settings, the Plan's compass).
    if (canon(local.site) !== canon(base.site)) {
      if (local.site) next.site = structuredClone(local.site); else delete next.site;
    }
    // The building as a whole too: it is placed together with north (docs/BUILDING.md).
    if (canon(withoutAnswer(local.building)) !== canon(withoutAnswer(base.building))) {
      if (local.building) next.building = structuredClone(local.building); else delete next.building;
    }
  } else {
    if (local.site && !fresh.site) next.site = structuredClone(local.site);
    if (local.building && !fresh.building) next.building = structuredClone(local.building);
  }
  keepStreetAnswer(next, base, local, fresh);
  next.walls = mergeWalls(base?.walls, local.walls, next.walls);
  next.furniture = mergeById(base?.furniture, local.furniture, next.furniture).items;

  // Lamps: links are applied after every other change, and only to a light no other lamp shows.
  // A lamp added here joins (with its exact place); its link follows below, if the light is free. Not one the app made
  // for a Hue light the server already shows: two devices placing the same lamp make one, not two on one spot.
  const theirIds = new Set(next.fixtures.map((f) => f.id));
  const shown = new Set(next.fixtures.map((f) => f.hueLightId));
  const had = new Set(base?.fixtures.map((f) => f.id));
  const made = local.fixtures.filter((f) => !had.has(f.id) && !theirIds.has(f.id) && !!f.hueLightId && shown.has(f.hueLightId)
    && f.id.startsWith(`f-${f.hueLightId.slice(0, 8)}-`));
  const mine = local.fixtures.filter((f) => !made.includes(f));
  const fixtures = mergeById(base?.fixtures, mine, next.fixtures, {
    skipField: (k) => k === 'hueLightId',
    added: (f) => (({ hueLightId: _d, ...rest }) => rest)(f),
  });
  let fx = fixtures.items;
  const relinks = fixtures.changed.filter(({ item, before }) => (before?.hueLightId ?? null) !== (item.hueLightId ?? null));
  for (const { item } of relinks.filter(({ item }) => !item.hueLightId)) {
    fx = fx.map((x) => (x.id === item.id && x.hueLightId ? (({ hueLightId: _d, ...rest }) => rest)(x) : x));
  }
  for (const { item } of relinks.filter(({ item }) => item.hueLightId)) {
    if (fx.some((x) => x.id !== item.id && x.hueLightId === item.hueLightId)) continue;
    fx = fx.map((x) => (x.id === item.id ? { ...x, hueLightId: item.hueLightId } : x));
  }
  // A kind changed on one device and a field set on the other can meet in one lamp: drop what its
  // kind does not use (or that is out of range), so the merged layout always saves (CONTRACT v1.5).
  next.fixtures = oneLampEach(fx.map(cleanFixture));

  // Rooms: a Hue room linked here is unlinked from every other model room.
  const rooms = mergeById(base?.rooms, local.rooms, next.rooms);
  let rs = rooms.items;
  for (const { item, before } of rooms.changed) {
    if (!item.hueRoomId || (before?.hueRoomId ?? null) === item.hueRoomId) continue;
    rs = rs.map((r) => (r.id !== item.id && r.hueRoomId === item.hueRoomId ? (({ hueRoomId: _d, ...rest }) => rest)(r) : r));
  }
  next.rooms = rs;
  // A table moved on one device with a lamp put on it on the other: the lamp follows the table from where it was on
  // the side that put the lamp there. With the table gone it stands on what is under it, never in the air.
  const were = new Map(base?.fixtures.map((x) => [x.id, x]));
  const mineNow = new Map(local.fixtures.map((x) => [x.id, x]));
  const theirsNow = new Map(fresh.fixtures.map((x) => [x.id, x]));
  const spot = (x: Fixture) => canon([x.position, x.standsOn]);
  next.fixtures = next.fixtures.map((x) => {
    const here = mineNow.get(x.id), was = were.get(x.id);
    const byMe = !!here && (!was || spot(here) !== spot(was));
    const on = (byMe ? here : theirsNow.get(x.id))?.standsOn;
    if (on === undefined || x.kind !== 'table_lamp') return x;
    if (!next.furniture.some((f) => f.id === on)) return standLamp(next, x);
    const from = (byMe ? local : fresh).furniture.find((f) => f.id === on);
    return from ? followPiece(next, { ...x, standsOn: on }, from) : x;
  });
  return settleLamps(next);
}

/** The same walls, rooms, furniture and lamps: nothing drawn differs. */
const sameDrawing = (a: HomeLayout, b: HomeLayout) =>
  canon([a.walls, a.rooms, a.furniture, a.fixtures]) === canon([b.walls, b.rooms, b.furniture, b.fixtures]);

/**
 * `rebaseLayout`, but a home swapped whole (from the Hue rooms, or its Undo) is never mixed with one the other device
 * drew: then `theirs` itself comes back, and the change made here is dropped (docs/LAYOUT-EDITOR.md "A home from your
 * Hue rooms").
 */
function mergeLayouts(base: HomeLayout | null, local: HomeLayout, theirs: HomeLayout): HomeLayout {
  const merged = rebaseLayout(base, local, theirs);
  if (!base || !swapsHome(base, local)) return merged;
  if (!replaceable(theirs) && !sameDrawing(theirs, base)) return theirs;
  const { walls, rooms, furniture, fixtures } = structuredClone(local);
  return { ...merged, walls, rooms, furniture, fixtures };
}

/** Same layout content (a save only changes the version, keeping every part). */
function sameContent(a: HomeLayout, b: HomeLayout): boolean {
  return a === b || (a.rooms === b.rooms && a.walls === b.walls && a.fixtures === b.fixtures
    && a.furniture === b.furniture && a.name === b.name && a.placeholder === b.placeholder && a.site === b.site
    && a.building === b.building);
}

function defaultTimeOfDay(d = new Date()): TimeOfDay {
  const h = d.getHours() + d.getMinutes() / 60;
  if (h >= 5 && h < 8) return 'sunrise';
  if (h >= 8 && h < 17) return 'afternoon';
  if (h >= 17 && h < 19.5) return 'sunset';
  if (h >= 19.5 && h < 21) return 'blue_hour';
  return 'night';
}

export class Store {
  private state: AppState;
  private listeners = new Set<() => void>();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private inflight: Promise<boolean> | null = null;
  /** When the poll on its way was asked for, and its number: one given up on may still answer, and is not listened to. */
  private inflightAt = 0;
  private poll = 0;
  private booting: Promise<void> | null = null;
  /** True once the server's layout was read (or it had none): the layout is the owner's own. Nothing is saved before. */
  private ownLayout = false;
  /** Target of each failed command: the failure holds until a report matches it (CONTRACT §3). */
  private leaving = false;
  private failedTargets: Record<string, LightTarget> = {};
  /** Newest slider target per command target; at most one slider request is in flight. */
  private sliderQueue = new Map<string, SliderEntry>();
  private sliderTimer: ReturnType<typeof setTimeout> | null = null;
  private sliderInFlight = false;
  /** Requests to the lamps, in the order they were asked for: two about the same lamp never overtake each other. */
  private flights = new Set<Flight>();
  /** When a request to each lamp last ended: the lamp gets its 4 seconds to report back from there. */
  private answeredAt = new Map<string, number>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** A drag is open (`editLayout`), and whether it now holds something where it may not be left. */
  private dragged = false;
  private holdSave = false;
  /** The save on its way, if any; `saveAgain` when the layout changed meanwhile. */
  private saving: Promise<void> | null = null;
  private saveAgain = false;
  /** The server does not have the layout as it is on screen. */
  private unsaved = false;
  /** The server said no to the layout as it is: only another change is worth sending. */
  private refused = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryMs = 0;
  /**
   * `print` of each copy sent without an answer, since the last answer, and the first of those copies themselves (not
   * one sent with no internet, which cannot have arrived). Later copies are left out, never earlier ones (`landed`).
   */
  private tried: string[] = [];
  private copies: HomeLayout[] = [];
  /** Each mark of a plan that left this window (kept here or sent): all the marks of the first one that had it. */
  private firstLeft = new Map<string, Set<string>>();
  /** For a copy in `copies`: its marks that can't show it arrived (`landed`). */
  private spent = new WeakMap<HomeLayout, string[]>();
  /** What this device keeps of the unsaved layout, as written. */
  private kept: Kept | null = null;
  /** Other windows' copies whose changes this one holds: they go once that is written here, or the server has it. */
  private merged: Kept[] = [];
  /** The layout as the server last confirmed it; local edits are rebased from here on a conflict. */
  private savedLayout: HomeLayout | null = null;
  /** Undo history of layout edits; anything else that changes the layout is carried into it. */
  private history: History;
  private visible = document.visibilityState === 'visible';
  /** Hue light ids auto-placement has already seen, per bridge (also kept in localStorage). */
  private offered = new Map<string, Set<string>>();
  /** While a lamp is being scanned: the lamps there were before. */
  private holding: ReadonlySet<string> | null = null;
  /** Lamps that turned up during a scan: their owner places them, never auto-placement. */
  private byHand = new Set<string>();
  /** Live: the 30 s sun step and the weather refresh, running only while visible and in use. */
  private liveRunning = false;
  private sunTimer: ReturnType<typeof setInterval> | null = null;
  private skyTimer: ReturnType<typeof setTimeout> | null = null;
  private skyInFlight = false;
  /** The place (2 decimals) the weather in state is for, and when it may be asked for again. */
  private skyFor: string | null = null;
  private skyNextAt = 0;
  private syncingLive = false;
  /** Polling gap while Hue is busy (0: not busy). */
  private busyPollMs = 0;
  /** Hue busy before the first load: the automatic retry, and the gap before the next one. */
  private busyRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private busyRetryMs = 0;
  private places: PlaceKeeper;
  /** v1.29, each with its slice of the state: what screens call. */
  readonly prefs: PrefsKeeper;
  readonly devices: DevicesKeeper;
  readonly automations: AutomationsKeeper;
  readonly rooms: BridgeKeeper;
  readonly mood: MoodKeeper;
  /** When a group last heard a command, and the wait for its next turn. */
  private groupSentAt = -Infinity;
  private groupTimer: ReturnType<typeof setTimeout> | null = null;
  /** What the lamps of the last change showed before it, in memory only (O4). */
  private lastChange: { key: string | null; at: number; before: Map<string, LightTarget> } | null = null;
  /** Where the message on screen comes from: a failed poll (the next good poll takes it away), a plan not saved (a good save does), or something else. */
  private messageFrom: 'poll' | 'save' | null = null;
  private messageTimer: ReturnType<typeof setTimeout> | null = null;

  /** False once the device is signed in as somebody else, or as nobody (auth/auth.ts `follow`). */
  private stillHere: () => boolean;

  constructor(public provider: Provider, opts: { status?: Status; stillHere?: () => boolean } = {}) {
    this.stillHere = opts.stillHere ?? (() => true);
    const chosen = readSkyPref();
    this.places = new PlaceKeeper(provider, () => (this.state.status === 'signed_out' ? null : this.state.me), (s) => this.set(s));
    this.state = {
      status: opts.status ?? 'booting',
      mode: provider.kind,
      message: null,
      me: null,
      layout: structuredClone(demoLayout) as HomeLayout,
      home: null,
      pending: {},
      failed: {},
      handSet: {},
      customScenes: [],
      prefs: emptyPrefs(),
      prefsStatus: 'idle',
      devices: null,
      devicesStatus: 'idle',
      automations: null,
      automationsStatus: 'idle',
      mood: null,
      lampUndo: null,
      selection: null,
      focusRoom: null,
      timeOfDay: chosen.timeOfDay ?? defaultTimeOfDay(),
      skyPref: chosen.pref,
      sky: null,
      skyStatus: 'idle',
      now: Date.now(),
      editMode: false,
      planSelection: null,
      scanning: false,
      lampForPlan: null,
      planNote: null,
      layoutHistory: { canUndo: false, canRedo: false },
      notSaved: false,
      lastSync: null,
      online: navigator.onLine,
      northConfirmed: false,
      setup: NO_SETUP,
      lampsAway: [],
      lampsLost: false,
      bridgeSilent: false,
      hueBusy: false,
      ...this.places.start,
    };
    this.history = new History(this.state.layout);
    const host: Host = {
      provider,
      get: () => this.state,
      set: (patch) => this.set(patch),
      failed: (e) => this.failedAsk(e),
      refused: (message) => this.refuse(() => this.say(message)),
      reread: () => this.reread(),
    };
    this.prefs = new PrefsKeeper(host);
    this.devices = new DevicesKeeper(host);
    this.automations = new AutomationsKeeper(host);
    this.rooms = new BridgeKeeper(host);
    this.mood = new MoodKeeper(host);
    if (this.state.status === 'signed_out') void this.places.forget();
  }

  get = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  private set(patch: Partial<AppState>) {
    const was = this.state;
    this.state = { ...this.state, ...patch };
    // A new problem shown to the owner (the toast) is an error: one sound per new message.
    const s = this.state;
    if (s.message && s.message !== was.message && (s.status === 'ready' || s.status === 'unlinked')) playSound('error');
    const left = s.status === 'signed_out' && was.status !== 'signed_out';
    if (left) void this.places.forget();
    this.listeners.forEach((l) => l());
    this.syncLive();
    if (left) this.forgetHome();
  }

  /**
   * Tells the owner something. What a failed poll says stands until a poll works again, and never takes the place of
   * something else that is still there to be read; anything else goes by itself after a while.
   */
  private say(message: string, from: 'poll' | 'save' | null = null) {
    const standing = this.state.message;
    if (from === 'poll' && standing && standing !== message && this.messageFrom !== 'poll') return;
    if (this.messageTimer) { clearTimeout(this.messageTimer); this.messageTimer = null; }
    this.messageFrom = from;
    if (from === null) {
      this.messageTimer = setTimeout(() => {
        this.messageTimer = null;
        if (this.state.message !== message || (this.state.status !== 'ready' && this.state.status !== 'unlinked')) return;
        // Underneath it: a floor plan still not saved is said again.
        if (this.retryTimer) this.say(NOT_SAVED_TEXT, 'save'); else this.set({ message: null });
      }, MESSAGE_MS);
    }
    this.set({ message });
  }

  private sceneList: { ready: HomePrefs['readyScenes']; own: AppScene[]; all: AppScene[] } | null = null;
  /** Every scene there is to pick (lib/ready-scenes.ts `allScenes`): the same list until one of them changes. */
  get scenes(): AppScene[] {
    const { prefs: { readyScenes: ready }, customScenes: own } = this.state;
    if (this.sceneList?.ready !== ready || this.sceneList.own !== own) this.sceneList = { ready, own, all: allScenes(ready, own) };
    return this.sceneList.all;
  }

  /** Changes a ready-made scene (null: as new). Automations that carry a copy of it are saved again, as for one of the owner's. */
  async changeReadyScene(id: string, change: ReadyScene | null): Promise<boolean> {
    const ok = await this.prefs.edit(setReadyScene(id, change));
    const scene = ok ? this.scenes.find((s) => s.id === id) : undefined;
    if (scene) void this.automations.sceneChanged(scene);
    return ok;
  }

  /** A room, Hue zone, Lumen zone or 'home'. */
  group(id: GroupId): Group | undefined { return this.state.home ? groupById(this.state.home, this.state.prefs, id) : undefined; }

  // ---------- lifecycle ----------

  /** Called by the sign-in screen once Cognito has issued tokens. */
  signedIn() {
    this.set({ status: 'booting', message: null });
    void this.boot();
  }

  /** Back to the sign-in screen (session ended or user asked to switch account). */
  signedOut() {
    this.stopBusyRetry();
    this.set({ status: 'signed_out' });
  }

  /** Loads everything and goes 'ready'. Calls made while a boot is running share it. */
  boot(): Promise<void> {
    if (this.state.status === 'signed_out') return Promise.resolve();
    return this.booting ??= this.runBoot().finally(() => { this.booting = null; });
  }

  /** "Try again" on the error screen: back to the splash (so it can't be pressed twice), then boot. */
  retry(): Promise<void> {
    this.stopBusyRetry();
    this.set({ status: 'booting', message: null });
    return this.boot();
  }

  private stopBusyRetry() {
    if (this.busyRetryTimer) { clearTimeout(this.busyRetryTimer); this.busyRetryTimer = null; }
  }

  /** Hue busy before the home ever loaded: a calm screen, and another go by itself (3 s, 6 s, 12 s … 60 s). */
  private waitForHue() {
    this.stopBusyRetry();
    this.busyRetryMs = this.busyRetryMs ? Math.min(this.busyRetryMs * 2, BUSY_RETRY_MAX_MS) : BUSY_RETRY_FIRST_MS;
    this.set({ status: 'hue_busy', message: null });
    this.busyRetryTimer = setTimeout(() => {
      this.busyRetryTimer = null;
      if (this.state.status === 'hue_busy') void this.boot();
    }, this.busyRetryMs);
  }

  private async runBoot() {
    try {
      const me = await this.provider.me();
      if (this.state.me && this.state.me.user.sub !== me.user.sub) this.forgetLayout(); // somebody else's
      this.set({ me, northConfirmed: readFlag(this.northKey(me)), setup: readSetup(readItem(this.setupKey(me))), lampsAway: readIds(this.personKey(AWAY_KEY, me)) });
      const hue = this.provider.kind === 'hue';
      const linked = !hue || me.hue.linked;
      // The emails box is not ticked yet: the API keeps the home closed (CONTRACT v1.17), and nothing is made up instead.
      if (hue && isClosed(me)) { this.enterUnlinked(); return; }
      await this.saving; // a save on its way ends first, so what is read next is not from before it
      // The plan is the owner's with or without Hue. Scenes set lamps: without Hue the page opens without them too.
      const [loaded, scenes] = await Promise.all([
        this.readLayout(), linked ? this.provider.listScenes() : this.provider.listScenes().catch(() => this.state.customScenes),
      ]);
      // Changes the server never got, from this visit or kept on this device: they go on top of what it has.
      const [kept, ...others] = hue && !this.unsaved ? readUnsent(me.user.sub) : [];
      if (kept) this.kept = kept.kept;
      const unsent = this.unsaved ? { base: this.savedLayout, layout: this.state.layout, tried: this.tried, copies: this.copies } : kept;
      let layout = unsent ? this.bringBack(unsent, loaded) : loaded;
      let dropped = !!unsent && !!loaded && layout === loaded;
      // Changed in two windows: the other one's changes go on top too.
      for (const o of others) {
        const from = (loaded && landed(o.base, o.copies, loaded, (c) => o.spent?.[o.copies.indexOf(c)])) ?? o.base;
        const theirCopy = withCleanBuilding(withCleanSite(o.layout));
        const merged = mergeLayouts(from, theirCopy, layout!);
        dropped ||= merged === layout;
        layout = merged;
        this.leaves(theirCopy);
      }
      // Nothing saved yet: start from the demo geometry without its links, once. A later boot
      // keeps the lamps already placed this session instead of stripping them again. Every window
      // gets its id (docs/WINDOW-VIEWS.md "Window ids"), saved below when it is new.
      const initial = withWindowIds(layout
        ?? (this.provider.kind === 'demo' || this.ownLayout ? this.state.layout : unlinkedCopy(this.state.layout)));
      if (this.provider.kind === 'hue') this.ownLayout = true;
      // Nothing on the server yet: the starting copy is the base a conflict is rebased from, so
      // only what this device changed on top of it wins over another device's first save.
      this.savedLayout = loaded ?? this.savedLayout ?? initial;
      this.set({ layout: initial, customScenes: scenes });
      this.merged.push(...others.map((o) => o.kept));
      this.resetHistory();
      // What was brought back can still be taken back: one change the API refuses would otherwise stay for good.
      if (unsent && loaded && print(initial) !== print(loaded)) {
        this.history.reset(withWindowIds(loaded));
        this.history.push(initial);
        this.set({ layoutHistory: { canUndo: true, canRedo: false } });
      }
      // Store the starting layout so later loads find one (debounced: a first placement joins it). Without Hue the
      // sample is only stored once it is changed.
      if (unsent ? !loaded || print(initial) !== print(loaded) : hue && initial !== layout && (loaded || linked)) {
        this.queueLayoutSave();
        if (others.length) this.keepOnDevice(); // one copy that holds them all, in place of theirs
      } else {
        this.settled();
        if (loaded) this.passStreetYes();
      }
      if (!linked) {
        this.enterUnlinked(true);
        if (dropped) this.say(NOT_PUT_TEXT);
        return;
      }
      // A failed first fetch leaves the status fail() chose (error, unlinked, signed_out).
      if (!(await this.refresh())) return;
      this.stopBusyRetry();
      this.busyRetryMs = 0;
      if (hue) writeFlag(this.personKey(HAD_HUE_KEY), true);
      this.set({ status: 'ready', message: null, lampsLost: false, bridgeSilent: false });
      if (dropped) this.say(NOT_PUT_TEXT);
      this.schedule();
      void this.prefs.load();
      void this.loadPlace();
    } catch (e) {
      this.fail(e);
    }
  }

  /**
   * Signed in, no bridge: nothing of the demo home may show, and nothing polls. `gone`: the link to Hue is what is
   * missing, so where it was there before, the owner is told the lamps were disconnected.
   */
  private enterUnlinked(gone = false) {
    if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = null; }
    const layout = this.ownLayout ? this.state.layout : unlinkedCopy(this.state.layout);
    this.failedTargets = {};
    // Settings reads the link from `me`: show "Connect", not a bridge that is gone.
    const me = this.state.me?.hue.linked ? { ...this.state.me, hue: { ...this.state.me.hue, linked: false } } : this.state.me;
    // What a poll said goes: no good poll can come any more to take it away.
    const message = this.messageFrom === 'poll' ? null : this.state.message;
    const lampsLost = gone && this.provider.kind === 'hue' && readFlag(this.personKey(HAD_HUE_KEY));
    this.forgetUndo();
    this.set({ status: 'unlinked', me, message, home: null, layout, selection: null, pending: {}, failed: {}, editMode: false, lampsLost, bridgeSilent: false });
  }

  /** The bridge did not answer at the start: open Lumen without the lamps, so My lights can connect them again. */
  openWithoutLamps() {
    if (this.state.status !== 'error') return;
    this.enterUnlinked();
    this.set({ message: null, bridgeSilent: true });
  }

  /** The owner disconnected the lamps here: that is no surprise to tell them about later. */
  forgetHadLamps() { writeFlag(this.personKey(HAD_HUE_KEY), false); }

  /** `from`: 'poll' when nobody asked for what failed. */
  private fail(e: unknown, from: 'poll' | null = null) {
    if (this.leaving) return;
    if (e instanceof ProviderError && e.code === 'signed_out') { this.set({ status: 'signed_out', message: e.message }); return; }
    if (e instanceof ProviderError && (e.code === 'hue_not_linked' || e.code === 'hue_client_not_configured')) { this.enterUnlinked(e.code === 'hue_not_linked'); return; }
    const { status } = this.state;
    // The emails were stopped somewhere else (docs/SIGNUP.md): `me` says so now, and the app asks for the tick.
    if (e instanceof ProviderError && e.code === 'consent_required' && status !== 'booting' && !isClosed(this.state.me)) {
      void this.refreshMe().then(() => { if (isClosed(this.state.me)) this.enterUnlinked(); else this.say(errorText(e), from); });
      return;
    }
    if (isRateLimited(e) && status !== 'unlinked') {
      // Never a dead end: a loaded home stays on screen with a quiet note; before that, a calm wait.
      if (status === 'ready') { this.slowDown(); this.set({ hueBusy: true }); }
      else this.waitForHue();
      return;
    }
    const message = errorText(e);
    // A page that is open stays open (a plan can be drawn before Hue is connected); only the start has an error screen.
    if (status === 'ready' || status === 'unlinked') this.say(message, from);
    else this.set({ status: 'error', message, bridgeSilent: e instanceof ProviderError && e.code === 'hue_unavailable' });
  }

  /** Something just asked for did not happen. A new message is heard by itself; the same one again, or none, is heard here. */
  private refuse(say: () => void) {
    const was = this.state.message;
    say();
    if (this.state.message === was) playSound('error');
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    // Leaving: a change still waiting goes out now (and is kept on this device first). Coming back: another try.
    if (visible) this.saveSoon(); else if (this.saveTimer) void this.saveLayoutNow();
    // Another device may have changed the order or a shortcut meanwhile.
    if (visible && this.state.status === 'ready') { this.refreshNow(); this.schedule(); void this.prefs.load(); }
    else if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = null; }
    // The yes to the street may have been given on another device while this one was away.
    const { building } = this.state.layout;
    if (visible && this.state.status === 'ready' && building?.osmId && building.streetOk === undefined) void this.readStreetAnswer().catch(() => {});
    this.syncLive();
  }

  setOnline(online: boolean) {
    if (!online && this.state.online && this.state.mode !== 'demo') playSound('error'); // the offline note, which the demo has none of
    this.set({ online });
    if (online && this.state.status === 'ready') this.refreshNow();
    if (online) this.saveSoon();
    if (online && this.state.status === 'error') void this.retry(); // the "Try again" button, pressed for them
  }

  private schedule() {
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (!this.visible || this.state.status !== 'ready') return;
    const busy = Object.keys(this.state.pending).length > 0;
    const every = this.busyPollMs || (busy ? PENDING_POLL_MS : this.provider.kind === 'demo' ? DEMO_POLL_MS : POLL_MS);
    this.pollTimer = setTimeout(async () => { await this.refresh(); this.schedule(); }, every);
  }

  /** Fetch the truth and reconcile pending commands against it. True when the fetch worked. */
  refresh(): Promise<boolean> {
    if (this.inflight) return this.inflight;
    this.inflightAt = Date.now();
    const asked = this.fetchAndReconcile(++this.poll).finally(() => { if (this.inflight === asked) this.inflight = null; });
    return this.inflight = asked;
  }

  /** Back in the app or online again: a poll from before that may never answer (lib/timeout.ts) is not waited for. */
  private refreshNow() {
    if (this.inflight && Date.now() - this.inflightAt > OLD_POLL_MS) { this.inflight = null; this.poll++; }
    void this.refresh();
  }

  private async fetchAndReconcile(poll: number): Promise<boolean> {
    try {
      const askedAt = Date.now();
      const home = await this.provider.fetchHome();
      if (poll !== this.poll) return false;
      if (this.state.status === 'unlinked' || this.state.status === 'signed_out') return false;
      if (home.stale) this.slowDown(home.retryInSeconds); else this.busyPollMs = 0;
      this.reconcile(home, askedAt);
      if (this.state.message && this.messageFrom === 'poll' && this.state.status === 'ready') this.set({ message: null });
      return true;
    } catch (e) {
      if (poll === this.poll) this.fail(e, 'poll');
      return false;
    }
  }

  /**
   * Hue is busy: poll half as often as last time (from POLL_MS, up to a minute), or when the API says
   * it will next ask Hue, if that is later (CONTRACT.md v1.6), up to its 5-minute back-off.
   */
  private slowDown(retryInSeconds?: number) {
    const doubled = this.busyPollMs ? this.busyPollMs * 2 : POLL_MS * 2;
    const hint = retryInSeconds && retryInSeconds > 0 ? Math.min(retryInSeconds * 1000, BUSY_HINT_MAX_MS) : 0;
    this.busyPollMs = Math.max(Math.min(doubled, BUSY_POLL_MAX_MS), hint);
  }

  /** `askedAt`: when this snapshot was asked for. A command sent after that is not in it yet, so the snapshot
   *  can't confirm it, even when it happens to match (a lamp switched off and quickly on again). */
  private reconcile(home: HomeState, askedAt = Infinity) {
    const now = Date.now();
    const pending = { ...this.state.pending };
    const failed = { ...this.state.failed };
    const targets = this.failedTargets;
    let timedOut = false;
    for (const l of home.lights) {
      const p = pending[l.id];
      if (p) {
        // Sent after this snapshot was asked for, or not sent yet: it says nothing about that command.
        if (p.since > askedAt || this.waiting(l.id)) { /* wait for the next one */ }
        else if (matches(l, p.target)) { delete pending[l.id]; delete failed[l.id]; delete targets[l.id]; }
        // A stale snapshot says nothing new about the lamp: wait for a fresh one before calling it failed.
        // Nor does the time count while the request is on its way: a scene over many lamps takes a while.
        else if (!home.stale && !this.onItsWay(l.id) && now - Math.max(p.since, this.answeredAt.get(l.id) ?? 0) > CONFIRM_TIMEOUT) {
          delete pending[l.id];
          failed[l.id] = l.reachable ? 'timeout' : 'unreachable';
          targets[l.id] = p.target;
          timedOut = true;
        }
      } else if (failed[l.id]) {
        // Only a report that matches the failed command clears it (CONTRACT §3). A failure with
        // no command behind it (the lamp just stopped answering) clears once it answers again.
        const t = targets[l.id];
        if (t ? matches(l, t) : l.reachable) { delete failed[l.id]; delete targets[l.id]; }
      }
      if (!l.reachable) failed[l.id] = 'unreachable';
      // Back online but the change never landed: it is still not confirmed.
      else if (failed[l.id] === 'unreachable') { if (targets[l.id]) failed[l.id] = 'timeout'; else delete failed[l.id]; }
    }
    let layout = this.state.layout;
    if (home.source === 'hue' || this.provider.fresh) {
      const placed = placeLights(layout, home, this.lightsToPlace(layout, home));
      if (placed.changed) { layout = placed.layout; this.queueLayoutSave(); }
    }
    // A command that never confirmed failed (CONTRACT §3). A confirmation plays nothing: the
    // success sound already played when the command was sent.
    if (timedOut) playSound('error');
    this.set({ home, pending, failed, layout, lastSync: now, hueBusy: home.stale === true });
  }

  /**
   * Which Hue lights auto-placement may give a lamp: every light while the layout is still the
   * starting copy; after the owner has edited it, only lights this bridge never reported before
   * (a bulb added since). A lamp the owner deleted or unlinked is never brought back: its light
   * waits in the Plan's lamp picker. Null: every light.
   */
  private lightsToPlace(layout: HomeLayout, home: HomeState): Set<string> | null {
    const key = `${OFFERED_KEY}.${home.bridge?.id ?? this.state.me?.hue.bridgeId ?? 'bridge'}`;
    let seen: Set<string> | null = this.offered.get(key) ?? null;
    if (!seen) {
      try {
        const raw = readItem(key);
        const ids: unknown = raw ? JSON.parse(raw) : null;
        if (Array.isArray(ids)) seen = new Set(ids.filter((x): x is string => typeof x === 'string'));
      } catch { /* unreadable: treated as never seen */ }
    }
    const ids = home.lights.map((l) => l.id);
    const all = new Set([...(seen ?? []), ...ids]);
    if (!seen || all.size !== seen.size) {
      this.offered.set(key, all);
      writeItem(key, JSON.stringify([...all]));
    }
    if (this.holding) for (const id of ids) if (!this.holding.has(id)) this.byHand.add(id);
    if (layout.placeholder) return this.byHand.size ? new Set(ids.filter((id) => !this.byHand.has(id))) : null;
    // First sight of this bridge on an edited layout: nothing is new, nothing is placed.
    return new Set(seen ? ids.filter((id) => !seen.has(id) && !this.byHand.has(id)) : []);
  }

  // ---------- commands ----------

  /** `followed`: lamps switched on plainly (`follow`), which is not setting them by hand. */
  private markPending(expected: Map<string, LightTarget>, followed: ReadonlySet<string> = new Set()) {
    const pending = { ...this.state.pending };
    const failed = { ...this.state.failed };
    const since = Date.now();
    const handSet = { ...this.state.handSet };
    for (const [id, target] of expected) {
      // A brightness, white, colour or effect asked for is the owner's; a plain switch off or on is not.
      const was = this.light(id)?.brightness ?? 0;
      if (!target.on || followed.has(id)) delete handSet[id];
      else if (target.mirek !== undefined || target.xy || target.gradient || target.effect
        || (target.brightness !== undefined && Math.abs(target.brightness - was) > 3)) handSet[id] = since;
      const before = pending[id]?.target;
      // Off keeps the brightness last asked for (never sent), so on again before the answer uses it, not the old report.
      // On keeps what was asked and this does not say (how bright, how warm): the screen never falls back to the old report.
      const next = !target.on && target.brightness === undefined && before?.brightness !== undefined
        ? { ...target, brightness: before.brightness } : withKept(target, before);
      if (next !== target) expected.set(id, next); // a failed send is matched by this very object
      pending[id] = { target: next, since }; delete failed[id]; delete this.failedTargets[id];
    }
    this.set({ pending, failed, handSet });
    this.schedule();
  }

  /** Automatic has these lamps again (all of them without `ids`). */
  forgetHandSet(ids?: readonly string[]) {
    const handSet = ids ? Object.fromEntries(Object.entries(this.state.handSet).filter(([id]) => !ids.includes(id))) : {};
    this.set({ handSet });
  }

  /**
   * Marks lights failed for a send that `expected` describes. A light whose pending target is no
   * longer the one sent (a newer slider move or command replaced it) is left alone.
   */
  private markFailed(ids: Iterable<string>, expected: Map<string, LightTarget>, reason: string | null) {
    const failed = { ...this.state.failed };
    const pending = { ...this.state.pending };
    let any = false;
    for (const id of ids) {
      const target = expected.get(id);
      if (!target || (pending[id] && pending[id].target !== target)) continue;
      delete pending[id];
      if (reason) { failed[id] = reason; this.failedTargets[id] = target; any = true; }
    }
    if (any) playSound('error');
    this.set({ failed, pending });
  }

  /** Per-command results: a refused command fails its lights at once, with the bridge's reason. */
  private applyResults(results: CommandResult[], expected: Map<string, LightTarget>) {
    for (const r of results) {
      if (r.ok) { if (r.lights) this.showGiven(r.lights, expected); continue; }
      const ids = r.target.type === 'light' ? [r.target.id]
        : this.lampsOfGroup(r.target.id);
      this.markFailed(ids, expected, r.error ?? 'rejected');
    }
  }

  /** What `follow` gave these lamps (CONTRACT.md "v1.35") is shown at once, unless something newer was asked. */
  private showGiven(lights: NonNullable<CommandResult['lights']>, expected: Map<string, LightTarget>) {
    const pending = { ...this.state.pending };
    for (const [id, given] of Object.entries(lights)) {
      const sent = expected.get(id);
      const p = pending[id];
      if (!sent?.on || p?.target !== sent) continue;
      const target: LightTarget = { on: true, ...given };
      expected.set(id, target);
      pending[id] = { target, since: p.since };
    }
    this.set({ pending });
  }

  /** The lamps these commands switch on plainly (`follow`). */
  private followed(commands: LightCommand[]): Set<string> {
    return new Set(commands.filter((c) => c.follow).flatMap((c) => this.lampsOf(c.target)));
  }

  /** The whole request failed: its lights fail with why (offline, busy...), and the owner is told. */
  private failSend(expected: Map<string, LightTarget>, e: unknown) {
    this.markFailed(expected.keys(), expected, sendFailureReason(e));
    this.fail(e);
  }

  /** `this.failed` of the keepers (state/host.ts): something asked for did not happen. */
  private failedAsk(e: unknown) {
    if (isRateLimited(e) && this.state.status === 'ready') {
      this.slowDown();
      this.set({ hueBusy: true });
      this.refuse(() => this.say('Hue is busy. Try again in a moment.'));
      return;
    }
    this.refuse(() => this.fail(e));
  }

  /** A poll asked for before a write says nothing about it: it is not waited for, nor listened to. */
  private async reread() {
    this.inflight = null;
    this.poll++;
    await this.refresh();
  }

  /** True when what was asked was taken (nothing to send counts); false when it was not (`deliver`). */
  private async run(commands: LightCommand[], expected: Map<string, LightTarget>) {
    if (!commands.length) return true;
    const all = this.withWaiting(commands, expected);
    this.dropSliders((id) => replaces(expected.get(id)));
    this.markPending(expected, this.followed(all));
    return (await this.deliver(all, expected)).ok;
  }

  /**
   * A slider move still waiting may say what this change does not (how bright, how warm): nothing the person set is
   * lost, so those words go along. Adds them to `expected` and returns the commands that say all of it.
   */
  private withWaiting(commands: LightCommand[], expected: Map<string, LightTarget>): LightCommand[] {
    const home = this.state.home;
    if (!home || !this.sliderQueue.size) return commands;
    const reached = new Set(commands.flatMap((c) => this.lampsOf(c.target)));
    const follow = this.followed(commands);
    let again = false;
    for (const [id, target] of expected) {
      // A plain "on" takes the words along too: a lamp that only dims gets no other from a warmth or colour move.
      if (!target.on) continue;
      let waiting: LightTarget | undefined;
      for (const q of this.sliderQueue.values()) {
        const later = q.expected.get(id);
        if (later) waiting = waiting ? withKept(later, waiting) : later;
      }
      if (!waiting) continue;
      // A light still waiting to be sent is the one wanted: the lamp is not given the light for now instead.
      if (wantsLight(waiting) && follow.delete(id)) again = true;
      const more = withKept(target, waiting);
      if (more !== target) expected.set(id, more);
      // A lamp left out as already there is only there on screen: its move has not gone.
      if (more !== target || !reached.has(id)) again = true;
    }
    if (!again) return commands;
    return compress([...expected].map(([id, t]) => {
      const c = toCommand({ type: 'light', id }, t, commands[0]!.transitionMs);
      return follow.has(id) ? asFollow(c) : c;
    }), home);
  }

  /** Every command taken. A refusal for lamps already known not to answer does not count while others were taken. */
  private taken(results: CommandResult[]) {
    const silent = (r: CommandResult) => this.lampsOf(r.target).every((id) => this.light(id)?.reachable === false);
    return !results.length || (results.some((r) => r.ok) && results.every((r) => r.ok || silent(r)));
  }

  /**
   * Sends commands in their turn, and marks what did not work. `at`: when they were asked for. `retry` is asked first
   * about each failure, and says true when it will send that target again by itself. `ok`: what was asked was taken
   * (`taken`); `results`: what came back for each command.
   */
  private async deliver(
    commands: LightCommand[], expected: Map<string, LightTarget>, at = Date.now(),
    retry?: (target: LightCommand['target'], reason: string | null) => boolean,
  ): Promise<{ ok: boolean; results: CommandResult[] }> {
    let late = false;
    this.supersede(commands);
    const lamps = new Set(expected.keys());
    for (const c of commands) for (const id of this.lampsOf(c.target)) lamps.add(id);
    try {
      const results = await this.inTurn(lamps, async (flight) => {
        if (!flight.commands.length) return []; // newer presses took all of it
        if (Date.now() - at > STALE_PRESS_MS) { late = true; this.markFailed(flight.lamps, expected, 'timeout'); return []; }
        // Hue takes one group command at a time: the lamps of any other group go one by one.
        const out = oneGroup(flight.commands, this.state.home, true);
        if (out.some((c) => c.target.type === 'grouped_light')) this.groupSentAt = Date.now();
        return this.provider.send(out);
      }, commands);
      this.applyResults(results.filter((r) => r.ok || !retry?.(r.target, r.error ?? null)), expected);
      return { ok: !late && this.taken(results), results };
    } catch (e) {
      const reason = sendFailureReason(e);
      const left = new Map(expected);
      for (const c of commands) {
        if (retry?.(c.target, reason)) for (const id of this.lampsOf(c.target)) left.delete(id);
      }
      if (left.size || !expected.size) this.failSend(left, e);
      return { ok: false, results: [] };
    }
  }

  /** A command no lamp's state can show (a blink, a sunset, stop): when it is refused, the owner is told why. */
  private async tell(command: LightCommand) {
    const no = (await this.deliver([command], new Map())).results.find((r) => !r.ok);
    if (no) this.refuse(() => this.say(REASONS[no.error ?? ''] ?? REASONS.rejected!));
  }

  private lampsOfGroup(groupedLightId: string): string[] {
    return (this.state.home && groupByGroupedLight(this.state.home, groupedLightId)?.lightIds) ?? [];
  }

  private lampsOf(target: LightCommand['target']): string[] {
    return target.type === 'light' ? [target.id] : this.lampsOfGroup(target.id);
  }

  /**
   * A newer press takes the place of what has not gone out yet, so one request at most waits for each lamp: every press
   * replayed one after another would keep a slow lamp switching long after the last one. A room's command goes on for
   * its other lamps, one by one.
   */
  private supersede(commands: LightCommand[]) {
    const told = new Map<string, LightCommand>();
    for (const c of commands) for (const id of this.lampsOf(c.target)) told.set(id, c);
    for (const f of this.flights) {
      if (f.sent) continue;
      f.commands = f.commands.flatMap((c) => {
        const ids = this.lampsOf(c.target);
        const rest = ids.filter((id) => !covers(told.get(id), c));
        if (rest.length === ids.length) return [c];
        for (const id of ids) if (!rest.includes(id)) f.lamps.delete(id);
        return rest.map((id) => {
          const one: LightCommand = { ...c, target: { type: 'light', id } };
          if (!this.light(id)?.supports.dimming) delete one.brightness;
          return one;
        });
      });
    }
  }

  /**
   * Runs `send` once every earlier request about one of these lamps has ended, so the last thing pressed is the last
   * thing a lamp hears. Requests about other lamps go side by side. Each one ends (the provider's time limits).
   */
  private inTurn<T>(lamps: Set<string>, send: (flight: Flight) => Promise<T>, commands: LightCommand[] = []): Promise<T> {
    const before = [...this.flights].filter((f) => [...lamps].some((id) => f.lamps.has(id))).map((f) => f.done);
    const flight: Flight = { lamps, sent: !before.length, done: Promise.resolve(), commands };
    this.flights.add(flight);
    const work = (async () => {
      try {
        if (before.length) { await Promise.all(before); flight.sent = true; }
        return await send(flight);
      } finally {
        this.flights.delete(flight);
        const now = Date.now();
        for (const id of flight.lamps) this.answeredAt.set(id, now);
      }
    })();
    flight.done = work.catch(() => undefined);
    return work;
  }

  /** A request to this lamp has not gone out yet. */
  private waiting(id: string) { return [...this.flights].some((f) => !f.sent && f.lamps.has(id)); }
  /** Something was asked of this lamp that has no answer yet. */
  private onItsWay(id: string) {
    return [...this.flights].some((f) => f.lamps.has(id)) || [...this.sliderQueue.values()].some((q) => q.expected.has(id));
  }

  /**
   * Forgets slider moves still waiting for these lamps: a newer press took their place, and sent late they would undo
   * it. A room's move goes on for its other lamps, one by one.
   */
  private dropSliders(gone: (lightId: string) => boolean) {
    for (const [key, q] of [...this.sliderQueue]) {
      const rest = [...q.expected].filter(([id]) => !gone(id));
      // A room's command also reaches the lamps it expects nothing of (a plug can't dim, but "on" switches it on).
      if (rest.length === q.expected.size && !(q.target.type === 'grouped_light' && this.lampsOfGroup(q.target.id).some(gone))) continue;
      this.sliderQueue.delete(key);
      for (const [id, t] of rest) {
        // A lamp with a move of its own in the queue moved after the room did: that one stands.
        if (!this.sliderQueue.has(`light:${id}`)) this.sliderQueue.set(`light:${id}`, { target: { type: 'light', id }, command: t, expected: new Map([[id, t]]), at: q.at });
      }
    }
  }

  light(id: string): Light | undefined { return this.state.home?.lights.find((l) => l.id === id); }

  /** What the light will be once it confirms: pending target, else reported state. */
  intended(id: string): LightTarget | null {
    const p = this.state.pending[id];
    if (p) return p.target;
    const l = this.light(id);
    if (!l) return null;
    // A gradient or a running effect is its colour: sending the reported one back would flatten it.
    const own = !!l.gradient?.points.length || (!!l.effect && l.effect.name !== 'no_effect');
    return { on: l.on, brightness: l.brightness, mirek: own ? undefined : l.mirek ?? undefined, xy: own ? undefined : l.xy ?? undefined };
  }

  /** On to off or off to on. A lamp Hue can't reach is left alone, with the error sound (PRODUCT.md: never pretend). */
  toggleLight(id: string) {
    if (this.light(id)?.reachable === false) { playSound('error'); return; }
    const t = this.intended(id);
    if (!t) return;
    // Off keeps the brightness it had (never sent), so on again before the answer comes back at that, not at the lowest.
    const was = t.brightness ?? this.light(id)?.brightness;
    const next: LightTarget = t.on ? { on: false, brightness: was } : { on: true, brightness: Math.max(was ?? 0, MIN_ON_BRIGHTNESS) };
    this.remember([id]);
    playSound('success'); // sent and accepted locally; the bridge's confirmation plays nothing
    void this.run([asFollow(toCommand({ type: 'light', id }, next, TOGGLE_TRANSITION_MS))], new Map([[id, next]]));
  }

  /**
   * Sliders call this on every move. Moves are sent at most every SLIDER_THROTTLE_MS, one request at a
   * time, newest value wins: requests can't overtake each other and leave a lamp at an old value.
   */
  adjustLight(id: string, patch: Partial<LightTarget>, gesture = `light:${id}`) {
    const l = this.light(id);
    if (!l) return;
    const base = this.intended(id) ?? { on: true };
    const target: LightTarget = { ...base, on: true, ...patch };
    if (patch.xy) delete target.mirek;
    if (patch.mirek !== undefined) delete target.xy;
    if (patch.xy || patch.mirek !== undefined) {
      delete target.gradient;
      // A colour asked for ends the effect running.
      if (!patch.effect && l.effect && l.effect.name !== 'no_effect') target.effect = { name: 'no_effect' };
    }
    if (patch.gradient) { delete target.mirek; delete target.xy; }
    if (target.mirek !== undefined && l.supports.ct) target.mirek = clamp(target.mirek, l.mirekRange[0], l.mirekRange[1]);
    this.remember([id], gesture);
    this.markPending(new Map([[id, target]]));
    this.queueSlider({ type: 'light', id }, target, new Map([[id, target]]));
  }

  /** The Hue lights of the lamp this one sits in that are known, the unreachable left out while another answers. */
  private bulbsWith(lightId: string): Light[] {
    const lamp = lampOf(this.state.layout.fixtures, lightId);
    const all = (lamp ? bulbsOf(lamp) : [lightId]).flatMap((id) => this.light(id) ?? []);
    const answering = all.filter((l) => l.reachable);
    return answering.length ? answering : all;
  }

  /**
   * The Hue room or zone with exactly the lights of this lamp, all of them answering: then one command says it to all at
   * the same moment. Without one the lights are told one after another (docs/HUE.md "Being gentle").
   */
  private lampGroup(lightId: string): Group | undefined {
    const home = this.state.home, lamp = lampOf(this.state.layout.fixtures, lightId);
    if (!home || !lamp?.bulbs?.length) return undefined;
    const ids = bulbsOf(lamp);
    if (!ids.every((id) => this.light(id)?.reachable)) return undefined;
    return allGroups(home).find((g) => g.kind !== 'home' && !!g.groupedLightId && g.lightIds.length === ids.length && ids.every((id) => g.lightIds.includes(id)));
  }

  /** One change for the whole lamp (docs/HUE.md "One lamp, several bulbs"): every bulb gets what it can do of it. */
  adjustLamp(lightId: string, patch: { brightness?: number; kelvin?: number; xy?: XY }) {
    const { brightness, kelvin, xy } = patch;
    const group = this.lampGroup(lightId);
    if (group && this.bulbsWith(lightId).every(({ supports: s }) => (brightness === undefined || s.dimming) && (kelvin === undefined || s.ct) && (!xy || s.color))) {
      this.setGroup(group.id, { ...patch, ...(brightness === undefined ? {} : { brightness: clamp(brightness, 1, 100) }) }, { slide: true });
      return;
    }
    for (const l of this.bulbsWith(lightId)) {
      const each: Partial<LightTarget> = {};
      if (brightness !== undefined && l.supports.dimming) each.brightness = clamp(brightness, 1, 100);
      if (kelvin !== undefined) {
        if (l.supports.ct) each.mirek = kelvinToLampMirek(kelvin, l.mirekRange);
        else if (l.supports.color) each.xy = rgbToXy(kelvinToRgb(kelvin)); // no whites of its own (Inspector.tsx)
      }
      if (xy && l.supports.color) each.xy = xy;
      this.adjustLight(l.id, each, `lamp:${lightId}`);
    }
  }

  /** The whole lamp's switch: any bulb on, all go off; else all come on. */
  toggleLamp(lightId: string) {
    const bulbs = this.bulbsWith(lightId);
    if (!bulbs.some((l) => l.reachable)) { playSound('error'); return; }
    const on = !bulbs.some((l) => this.intended(l.id)?.on);
    const group = this.lampGroup(lightId);
    if (group) { this.setRoomOn(group.id, on); return; }
    const expected = new Map<string, LightTarget>();
    for (const l of bulbs) {
      const was = this.intended(l.id)?.brightness ?? l.brightness;
      expected.set(l.id, on ? { on: true, brightness: Math.max(was, MIN_ON_BRIGHTNESS) } : { on: false, brightness: was });
    }
    this.remember(expected.keys());
    playSound('success');
    void this.run([...expected].map(([id, t]) => asFollow(toCommand({ type: 'light', id }, t, TOGGLE_TRANSITION_MS))), expected);
  }

  /** Puts a Hue light into this lamp, as one undo step (lib/layout-edit.ts `addBulb`). */
  addBulb(fixtureId: string, lightId: string): boolean {
    return this.editLayout((l) => addBulb(l, fixtureId, lightId), { trusted: true });
  }

  /** Takes it out again: a lamp of its own, in its room where the plan has it. */
  removeBulb(fixtureId: string, lightId: string): boolean {
    const home = this.state.home;
    return this.editLayout((l) => {
      const out = removeBulb(l, fixtureId, lightId), lamp = l.fixtures.find((f) => f.id === fixtureId);
      return home && lamp && out !== l ? backInRoom(out, home, lamp, [lightId]) : out;
    }, { trusted: true });
  }

  /**
   * Joins these lights into one lamp with a name, as one undo step, on the plan or not (lib/join-lamps.ts). `kind`
   * 'track': drawn as a rail with a spot for each. Null when it is done, else why not, in plain words.
   */
  joinLamps(lightIds: readonly string[], opts: { name: string; kind?: FixtureKind }): string | null {
    const home = this.state.home;
    if (!home) return NOT_REACHED_TEXT;
    const no = whyNotJoin(this.state.layout, home, lightIds);
    if (no) return no.why;
    return this.editLayout((l) => joinInPlan(l, home, lightIds, opts), { trusted: true }) ? null : 'These lamps are one lamp already.';
  }

  /** Takes a joined lamp apart: every light is a lamp of its own again. One undo step. */
  partLamps(fixtureId: string): boolean {
    const home = this.state.home;
    return !!home && this.editLayout((l) => partInPlan(l, home, fixtureId), { trusted: true });
  }

  /** The owner's own name for a joined lamp; an empty one takes it away. */
  nameLamp(fixtureId: string, name: string): boolean {
    return this.editLayout((l) => nameFixture(l, fixtureId, name), { trusted: true });
  }

  private queueSlider(target: LightCommand['target'], command: LightTarget, expected: Map<string, LightTarget>) {
    const key = `${target.type}:${target.id}`;
    this.sliderQueue.delete(key); // re-insert so the newest move is sent last
    // A room move supersedes queued moves of its own lights (they'd undo it).
    if (target.type === 'grouped_light') for (const id of expected.keys()) this.sliderQueue.delete(`light:${id}`);
    this.sliderQueue.set(key, { target, command, expected, at: Date.now() });
    if (!this.sliderInFlight) this.sliderTimer ??= setTimeout(() => void this.flushSliders(), SLIDER_THROTTLE_MS);
  }

  private async flushSliders() {
    this.sliderTimer = null;
    if (this.sliderInFlight || !this.sliderQueue.size) return;
    // A group's move waits for its turn (one a second); it stays queued, so the newest value is the one that goes.
    const wait = this.groupSentAt + GROUP_GAP_MS - Date.now();
    // A lamp moved after its room's waiting move goes after it, or the room would put it back.
    const held = new Set<string>();
    const queued = [...this.sliderQueue].filter(([, b]) => {
      const waits = wait > 0 && (b.target.type === 'grouped_light' || [...b.expected.keys()].some((id) => held.has(id)));
      if (waits) for (const id of b.expected.keys()) held.add(id);
      return !waits;
    });
    if (queued.length < this.sliderQueue.size) {
      this.groupTimer ??= setTimeout(() => {
        this.groupTimer = null;
        if (this.sliderTimer) clearTimeout(this.sliderTimer);
        void this.flushSliders();
      }, wait);
    }
    for (const [key] of queued) this.sliderQueue.delete(key);
    // A move that waited too long behind a hung request is not sent (STALE_PRESS_MS).
    const batch = queued.map(([, b]) => b).filter((b) => Date.now() - b.at <= STALE_PRESS_MS);
    for (const [, b] of queued) if (!batch.includes(b)) this.markFailed(b.expected.keys(), b.expected, 'timeout');
    if (!batch.length) return;
    const expected = new Map<string, LightTarget>();
    for (const b of batch) for (const [id, t] of b.expected) expected.set(id, t);
    this.sliderInFlight = true;
    await this.deliver(
      batch.map((b) => toCommand(b.target, b.command, SLIDER_TRANSITION_MS)), expected, Math.max(...batch.map((b) => b.at)),
      (target, reason) => this.sendAgain(batch, target, reason),
    );
    this.sliderInFlight = false;
    if (this.sliderQueue.size) this.sliderTimer ??= setTimeout(() => void this.flushSliders(), 0);
  }

  /**
   * The value a group's slider was left at is sent once more when Hue was busy or down. True when it will be: queued
   * again, or a newer move has taken its place.
   */
  private sendAgain(batch: SliderEntry[], target: LightCommand['target'], reason: string | null): boolean {
    const entry = batch.find((b) => b.target.type === 'grouped_light' && b.target.type === target.type && b.target.id === target.id);
    if (!entry || entry.again || (reason !== 'busy' && reason !== 'rate_limited' && reason !== 'unavailable')) return false;
    const key = `${target.type}:${target.id}`;
    if (this.sliderQueue.has(key)) return true;
    // Something pressed since (the room switched off, say) stands: the old value must not come after it.
    if (![...entry.expected].every(([id, t]) => this.state.pending[id]?.target === t)) return false;
    this.sliderQueue.set(key, { ...entry, again: true, at: Date.now() });
    return true;
  }

  /** `groupId`: a room, a Hue zone, a Lumen zone or 'home'. */
  setRoomOn(groupId: GroupId, on: boolean) {
    const group = this.group(groupId);
    if (!group) return;
    const expected = new Map<string, LightTarget>();
    for (const id of group.lightIds) {
      const prev = this.intended(id);
      expected.set(id, on ? { on: true, brightness: Math.max(prev?.brightness ?? this.light(id)?.brightness ?? 0, MIN_ON_BRIGHTNESS) } : { on: false });
    }
    const commands = (group.groupedLightId
      ? [toCommand({ type: 'grouped_light', id: group.groupedLightId }, on ? { on: true } : { on: false }, ROOM_TRANSITION_MS)]
      : [...expected].map(([id, t]) => toCommand({ type: 'light', id }, t, ROOM_TRANSITION_MS))).map(asFollow);
    // Grouped "on" keeps each bulb's last brightness; expect only on/off.
    for (const [id, t] of expected) expected.set(id, { on: t.on });
    if (!commands.length) return;
    this.remember(expected.keys());
    playSound('success');
    void this.run(commands, expected);
  }

  /** Room brightness while a slider moves: every lamp of the room that can dim, at exactly that level. */
  setRoomBrightness(groupId: GroupId, brightness: number) {
    if (this.group(groupId)?.lightIds.some((id) => this.light(id)?.supports.dimming)) this.setGroup(groupId, { brightness }, { slide: true });
  }

  /**
   * One look (percent, Kelvin or colour, exactly as asked) for every lamp of a group, each kept inside what it can do.
   * `slide`: a slider is being moved (paced, newest value wins); else a press, sent now.
   */
  setGroup(groupId: GroupId, look: Look, { slide = false } = {}) {
    const home = this.state.home;
    const group = this.group(groupId);
    if (!home || !group) return;
    const meant = slide ? draggedGroup(home, group, look) : group;
    const plan = planLook(home, meant, look, slide ? SLIDER_TRANSITION_MS : ROOM_TRANSITION_MS);
    const { expected } = plan;
    const commands = bareOn(look) ? plan.commands.map(asFollow) : plan.commands;
    if (!commands.length) return;
    this.remember(expected.keys(), slide ? `group:${groupId}` : null);
    if (!slide) { playSound('success'); void this.run(commands, expected); return; }
    const all = this.withWaiting(commands, expected);
    // This move says everything the waiting ones of its lamps did.
    this.dropSliders((id) => expected.has(id));
    this.markPending(expected);
    for (const { target, transitionMs: _, ...words } of all) {
      const lamps = this.lampsOf(target).filter((id) => expected.has(id));
      this.queueSlider(target, words as LightTarget, new Map(lamps.map((id) => [id, expected.get(id)!])));
    }
  }

  /** Several lamps, each to its own state, at once: a scene being tried, a gradient, an effect. */
  setLamps(targets: Record<string, LightTarget>) {
    const home = this.state.home;
    if (!home) return;
    const expected = new Map<string, LightTarget>();
    for (const [id, t] of Object.entries(targets)) {
      const l = this.light(id);
      if (l) expected.set(id, fitTarget(t, l));
    }
    if (!expected.size) return;
    this.remember(expected.keys());
    playSound('success');
    const commands = [...expected].map(([id, t]) => toCommand({ type: 'light', id }, t, ROOM_TRANSITION_MS));
    // Follow only when the press says "on" and nothing else, to every lamp of it.
    const plain = Object.values(targets).every(bareOn);
    void this.run(compress(plain ? commands.map(asFollow) : commands, home), expected);
  }

  /** The lamp breathes once, so the owner sees which one it is (never repeated). */
  identify(id: string) {
    if (this.light(id)?.reachable === false) { playSound('error'); return; }
    playSound('success');
    void this.tell({ target: { type: 'light', id }, alert: 'breathe' });
  }

  /** A slow sunrise or sunset on one lamp, or `no_effect` to stop it. */
  timedEffect(id: string, name: 'sunrise' | 'sunset' | 'no_effect', durationMs?: number) {
    if (!this.light(id)) return;
    if (name === 'sunrise') this.remember([id]);
    playSound('success');
    const command: LightCommand = { target: { type: 'light', id }, timedEffect: { name, ...(durationMs ? { durationMs } : {}) } };
    if (name === 'sunrise') void this.deliver([command], new Map([[id, { on: true }]]));
    else void this.tell(command);
  }

  applyScene(sceneId: string, groupId: GroupId | null = null) {
    const scene = this.scenes.find((s) => s.id === sceneId);
    if (scene) this.applySceneObject(scene, groupId);
  }

  /** Apply any scene or mode, saved or not (the mode editor's "Try it"). Lamps already there get no call. */
  applySceneObject(scene: AppScene, groupId: GroupId | null = null) {
    const home = this.state.home;
    if (!home) return;
    const lamps = groupId ? this.group(groupId)?.lightIds : home.lights;
    if (!lamps?.length) { this.refuse(() => this.say(home.lights.length ? 'There are no lamps here yet. Add some in Rooms.' : 'There are no lamps yet. Find new lamps in Settings, My lights.')); return; }
    const { commands, expected } = planScene(scene, home, groupId, intendedHome(home, this.state.pending), this.state.prefs.zones);
    if (scene.timeOfDay && (!groupId || groupId === 'home')) this.set({ timeOfDay: scene.timeOfDay });
    this.remember(expected.keys());
    playSound('success');
    void this.run(commands, expected);
  }

  /** `recall`: play a dynamic scene, stop it, or set its speed and brightness. False when it was not done. */
  async recallHueScene(id: string, recall?: SceneRecall): Promise<boolean> {
    playSound('success');
    // The scene decides about its lamps now: slider moves still waiting are dropped, and nothing asked before is expected.
    const home = this.state.home;
    const scene = home?.hueScenes.find((x) => x.id === id);
    const zone = scene?.zoneId ? home?.hueZones?.find((z) => z.id === scene.zoneId) : undefined;
    const inRoom = home?.lights.filter((l) => (zone ? zone.lightIds.includes(l.id) : l.roomId === (scene?.roomId ?? null))) ?? [];
    const lamps = new Set((inRoom.length ? inRoom : home?.lights ?? []).map((l) => l.id));
    const before = this.lastChange;
    this.remember(lamps);
    const made = this.lastChange === before ? null : this.lastChange;
    this.dropSliders((x) => lamps.has(x));
    const set = Date.now();
    this.set({
      pending: Object.fromEntries(Object.entries(this.state.pending).filter(([x]) => !lamps.has(x))),
      handSet: { ...this.state.handSet, ...Object.fromEntries([...lamps].map((x) => [x, set])) },
    });
    const at = Date.now();
    try {
      await this.inTurn(lamps, () => {
        if (Date.now() - at > STALE_PRESS_MS) throw new ProviderError('timeout', TIMEOUT_TEXT);
        return recall ? this.provider.recallHueScene(id, recall) : this.provider.recallHueScene(id);
      });
      await this.reread();
      return true;
    } catch (e) {
      // Nothing changed, so there is nothing to take back.
      if (made && this.lastChange === made) this.forgetUndo();
      // Something the owner just asked for did not happen: say so, not only the quiet "behind" note.
      if (isRateLimited(e) && this.state.status === 'ready') { this.slowDown(); this.set({ hueBusy: true }); this.say('Hue is busy. Try that scene again in a moment.'); return false; }
      this.refuse(() => this.fail(e));
      return false;
    }
  }

  // ---------- shortcuts ----------

  /**
   * One tap (O2, O3): what the shortcut says, on the lamps. True once it was taken; false when it could not be asked or
   * was refused. `fresh`: the page was brought back after a while, so the lamps are read again first.
   */
  async runShortcut(id: string, { fresh = false } = {}): Promise<boolean> {
    if (this.state.prefsStatus !== 'ok') await this.prefs.load();
    // Never a built-in in place of the owner's own button that could not be read.
    if (this.state.prefsStatus !== 'ok') { this.refuse(() => this.say(NOT_REACHED_TEXT)); return false; }
    if (fresh) await this.reread();
    const home = this.state.home;
    if (!home || this.state.status !== 'ready') return false;
    const shortcut = shortcutById(this.state.prefs.shortcuts, id);
    if (!shortcut) { this.refuse(() => this.say('That button is not there any more.')); return false; }
    const plan = shortcutPlan(shortcut.action, { home, zones: this.state.prefs.zones, scenes: this.scenes }, intendedHome(home, this.state.pending));
    if (!plan) { this.refuse(() => this.say('What that button sets is not there any more.')); return false; }
    if ('hueSceneId' in plan) return this.recallHueScene(plan.hueSceneId);
    const before = this.lastChange;
    this.remember(plan.expected.keys());
    const made = this.lastChange === before ? null : this.lastChange;
    playSound('success');
    const a = shortcut.action;
    const plain = a.type === 'set' && bareOn({ on: a.on, brightness: a.brightness, kelvin: a.kelvin, xy: a.xy });
    const ok = await this.run(plain ? plan.commands.map(asFollow) : plan.commands, plan.expected);
    // Nothing of it took: there is nothing to take back.
    if (!ok && made && this.lastChange === made && [...plan.expected.keys()].every((lamp) => this.state.failed[lamp])) this.forgetUndo();
    return ok;
  }

  // ---------- undo of a lamp change (O4) ----------

  /** Keeps what these lamps show before a change. Moves of one slider (`key`) are one change. */
  private remember(ids: Iterable<string>, key: string | null = null) {
    const now = Date.now();
    const same = !!key && this.lastChange?.key === key && now - this.lastChange.at < UNDO_GESTURE_MS;
    const before = same ? this.lastChange!.before : new Map<string, LightTarget>();
    for (const id of ids) {
      const l = this.light(id);
      if (l?.reachable && !before.has(id)) before.set(id, lampState(l, this.state.pending[id]?.target));
    }
    if (!before.size) return;
    this.lastChange = { key, at: now, before };
    this.set({ lampUndo: { at: now, lamps: before.size } });
  }

  /** Puts the lamps of the last change back as they were. */
  undoLamps() {
    const home = this.state.home;
    const last = this.lastChange;
    if (!home || !last) return;
    const { commands, expected } = planBack(last.before, home, intendedHome(home, this.state.pending), ROOM_TRANSITION_MS);
    this.forgetUndo();
    if (!commands.length) return;
    this.dropSliders((id) => expected.has(id));
    playSound('success');
    void this.run(commands, expected);
  }

  forgetUndo() {
    this.lastChange = null;
    if (this.state.lampUndo) this.set({ lampUndo: null });
  }

  // ---------- model ----------

  select(selection: Selection) { this.set({ selection }); }
  setFocusRoom(focusRoom: string | null) { this.set({ focusRoom }); }
  /** A fixed mood, chosen by the owner: Live stays off (on this device) until chosen again. */
  setTimeOfDay(timeOfDay: TimeOfDay) {
    writeSkyPref(timeOfDay);
    playSound('success');
    this.set({ timeOfDay, skyPref: 'preset' });
  }

  /** Live: the real sun and weather over the home (docs/LIVE-SUN.md). Remembered on this device. */
  setLive() {
    writeSkyPref('live');
    playSound('success');
    this.set({ skyPref: 'live', now: Date.now() });
  }

  /** Where the home is: one undoable layout edit, saved and synced like any other. */
  setSite(site: Partial<Site> | null): boolean {
    const hadNorth = this.state.northConfirmed;
    const hadSite = !!this.state.layout.site;
    const changed = this.editLayout((l) => setSite(l, site));
    if (!changed) return changed;
    if (!hadSite && this.state.layout.site && this.state.skyPref !== 'live') {
      // "Saved. The sun now follows your home.": a home that just got its location turns Live on,
      // even when a fixed mood was previewed before (docs/TIME-AND-LOCATION.md §2).
      writeSkyPref('live');
      this.set({ skyPref: 'live', now: Date.now() });
    }
    if (site === null) {
      // Forgetting where the home is forgets north with it, and Undo brings both back.
      this.northBeforeForget = hadNorth;
      if (hadNorth) this.setNorthConfirmed(false);
    } else {
      this.northBeforeForget = false;
    }
    return changed;
  }

  /**
   * The building the home is in, placed with `northDeg` (Settings → Your building): one undoable edit. Placing it
   * turns north, so north counts as set; a building put there by itself (`northSet: false`) says nothing about north.
   * `null` forgets the building.
   */
  setBuilding(building: Building | null, northDeg?: number, { northSet = true } = {}): boolean {
    const changed = this.editLayout((l) => setBuilding(l, building, northDeg));
    if (changed && building && northSet) this.confirmNorth();
    return changed;
  }

  /**
   * The owner's yes to asking the map for the street round this building, or its taking back (docs/STREET.md "From the
   * map"): kept with the home, so every device has it (CONTRACT v1.32), and on this device. Never an undo step.
   */
  sayStreet(osmId: string, yes: boolean): void {
    if (this.provider.kind === 'demo') return;
    sayStreetYes(yes ? osmId : null);
    notePassed(osmId);
    this.answerStreet(osmId, yes);
  }

  private answerStreet(osmId: string, yes: boolean) {
    if (withStreetAnswer(this.state.layout, osmId, yes) === this.state.layout) return;
    this.anchorHistory();
    this.history.map((step) => withStreetAnswer(step, osmId, yes));
    this.applyLayout({ ...this.history.present, version: this.state.layout.version }, !this.holdSave);
  }

  /** What the press for the street needs of this home (lib/street-ask.ts). */
  streetHome(osmId: string, site: { lat: number; lon: number }) {
    return { kept: () => this.sayStreet(osmId, true), still: () => this.streetStill(osmId, site) };
  }

  /**
   * Before the map is asked again by itself: whether the home, here and on the server just now, still wants the street
   * round this building at this place. It throws when the server cannot be read.
   */
  async streetStill(osmId: string, site: { lat: number; lon: number }): Promise<boolean> {
    const here = () => { const { building: b, site: s } = this.state.layout; return b?.osmId === osmId && b.streetOk !== false && s?.lat === site.lat && s.lon === site.lon; };
    if (!here()) return false;
    const fresh = await this.readStreetAnswer();
    if (fresh && !this.unsaved && fresh.building?.osmId !== osmId) return false;
    return here();
  }

  /** The answer another device gave since this one read the home is taken, unless something was said here meanwhile. */
  private async readStreetAnswer(): Promise<HomeLayout | null> {
    if (this.provider.kind !== 'hue') return null;
    const fresh = await this.provider.getLayout();
    noteServerAnswer(fresh);
    const id = fresh?.building?.osmId, said = fresh?.building?.streetOk;
    const of = (l: HomeLayout | null) => (l?.building && l.building.osmId === id ? l.building.streetOk : undefined);
    if (!id || said === undefined || this.state.layout.building?.osmId !== id || said === of(this.state.layout) || of(this.state.layout) !== of(this.savedLayout)) return fresh;
    if (!said) sayStreetYes(null);
    this.anchorHistory();
    this.history.map((step) => withStreetAnswer(step, id, said));
    if (this.savedLayout) this.savedLayout = withStreetAnswer(this.savedLayout, id, said);
    this.set({ layout: { ...this.history.present, version: this.state.layout.version } });
    return fresh;
  }

  /**
   * A yes this device was given before the home kept it goes to the home, once: over the copy the server just gave, and
   * only that copy. Another device's newer one refuses it (the version), and the next visit looks again.
   */
  private passStreetYes() {
    const { layout } = this.state, id = layout.building?.osmId;
    if (this.provider.kind !== 'hue' || layout.placeholder || this.unsaved || this.saving || !id
      || layout.building!.streetOk !== undefined || !streetYes(id) || wasPassed(id)) return;
    const sent = withStreetAnswer(layout, id, true);
    this.saving = this.provider.saveLayout(sent).then((saved) => {
      notePassed(id);
      noteServerAnswer(saved);
      this.savedLayout = { ...sent, version: saved.version };
      this.set({ layout: { ...this.state.layout, version: saved.version } });
      // Said otherwise meanwhile (taken back): that stands.
      if (this.state.layout.building?.streetOk === undefined) {
        this.anchorHistory();
        this.history.map((step) => withStreetAnswer(step, id, true));
        this.set({ layout: { ...this.history.present, version: saved.version } });
      }
    }, (e: unknown) => { console.warn('Lumen: the yes to the street stays on this device for now', e); }).finally(() => {
      this.saving = null;
      if (this.saveAgain) { this.saveAgain = false; void this.saveLayoutNow(); }
    });
  }

  /** Whether north was set when the home's location was last forgotten (so Undo can bring it back). */
  private northBeforeForget = false;

  /** Keeps "all set" in step when Undo/Redo brings the home's location back or takes it away. */
  private syncNorthWithSite(hadSite: boolean) {
    const hasSite = !!this.state.layout.site;
    if (!hadSite && hasSite && this.northBeforeForget && !this.state.northConfirmed) {
      this.setNorthConfirmed(true);
    } else if (hadSite && !hasSite && this.state.northConfirmed) {
      this.northBeforeForget = true;
      this.setNorthConfirmed(false);
    }
  }

  /** The key "north was confirmed" is kept under, for this home. */
  private northKey(me = this.state.me): string {
    return `${NORTH_SET_KEY}.${this.provider.kind === 'demo' ? 'demo' : me?.user.sub ?? 'home'}`;
  }

  // ---------- getting started ----------

  private setupKey(me = this.state.me): string {
    return this.personKey('lumen.setup', me);
  }

  /** A key of this device's storage for the person signed in (or the demo). */
  private personKey(prefix: string, me = this.state.me): string {
    return `${prefix}.${this.provider.kind === 'demo' ? 'demo' : me?.user.sub ?? 'home'}`;
  }

  // ---------- lamps and rooms (docs/LAYOUT-EDITOR.md "Lamps that are not on the plan") ----------

  /** "Not now" on the note about lamps that are not on the plan: it stays away for these lamps. */
  putAwayLamps(ids: readonly string[]) {
    const lampsAway = [...new Set([...this.state.lampsAway, ...ids])];
    writeItem(this.personKey(AWAY_KEY), JSON.stringify(lampsAway));
    this.set({ lampsAway });
  }

  /**
   * "Put them in their rooms": the one press that brings back a lamp the owner deleted or unlinked (placing by itself
   * never does). One undo step. `missing`: Hue rooms that are not on the plan, whose lamps stay off it.
   */
  putLampsInRooms(ids: readonly string[]): { done: boolean; missing: string[] } {
    const home = this.state.home;
    if (!home) return { done: false, missing: [] };
    const only = new Set(ids);
    const matched = matchRooms(this.state.layout, home);
    const missing = home.rooms.filter((r) => !matched.has(r.id) && home.lights.some((l) => l.roomId === r.id && only.has(l.id))).map((r) => r.name);
    const done = this.editLayout((l) => {
      const placed = placeLights(l, home, only);
      return placed.changed ? { ...placed.layout, placeholder: false } : l;
    // The app places these itself, in clear spots (lib/placement.ts): one crowded room must not refuse them all.
    }, { trusted: true });
    return { done, missing };
  }

  /** "Move it to the Living room": lamps drawn in the wrong room go into the right one, all in one undo step (lib/placement.ts `moveToRoom`). */
  moveLampsToRooms(moves: readonly { fixtureId: string; roomId: string }[]): boolean {
    const done = this.editLayout((l) => moves.reduce((now, m) => moveToRoom(now, m.fixtureId, m.roomId), l), { trusted: true });
    playSound(done ? 'success' : 'error');
    return done;
  }

  /**
   * A lamp just found was given its Hue room (docs/HUE.md "Finding new lamps"): where the plan had already put it in
   * another room, it goes to that room. A lamp shape that was there before stays where it is, without the lamp.
   */
  followLampRoom(lightId: string, hueRoomId: string) {
    const home = this.state.home;
    const room = home && matchRooms(this.state.layout, home).get(hueRoomId);
    if (!home || !room) return;
    const moved = { ...home, lights: home.lights.map((x) => (x.id === lightId ? { ...x, roomId: hueRoomId } : x)) };
    this.editLayout((l) => {
      const at = l.fixtures.find((f) => f.hueLightId === lightId);
      // A lamp with several bulbs stays: one of them changing its Hue room does not move it.
      if (!at || at.bulbs || at.roomId === room.id) return l;
      // placeLights names the lamps it makes "f-<lamp>-...": only one of those is taken away.
      const made = at.id.startsWith(`f-${lightId.slice(0, 8)}-`);
      const fixtures = l.fixtures.flatMap((f) => {
        if (f !== at) return [f];
        const { hueLightId: _, ...shape } = f;
        return made ? [] : [shape];
      });
      return placeLights({ ...l, fixtures }, moved, new Set([lightId])).layout;
    }, { trusted: true });
  }

  /**
   * "Use my Hue rooms": the example (or an empty) home gives way to one drawn from the Hue rooms, in one undo step. Never
   * over a plan the owner made, on this device or another: the server's copy is read first. Where the home is, and its
   * building, stay.
   */
  async makeRoomsFromHue(tall: boolean): Promise<boolean> {
    const home = this.state.home;
    if (!home || !replaceable(this.state.layout, home)) return false;
    if (this.unsaved) await this.saveLayoutNow();
    let theirs: HomeLayout | null;
    try { theirs = await this.readLayout(); } catch (e) { this.refuse(() => this.say(errorText(e))); return false; }
    if (theirs && !replaceable(theirs)) {
      // Drawn on another device since this window read it: that is shown, and left as it is.
      if (!this.unsaved) {
        this.savedLayout = theirs;
        this.set({ layout: withWindowIds(theirs), planSelection: null });
        this.resetHistory();
      }
      this.refuse(() => this.say(NOT_PUT_TEXT));
      return false;
    }
    return this.editLayout((l) => {
      const made = replaceable(l, home) ? roomsFromHue(home, { tall, name: l.name }) : null;
      return made ? { ...made, ...(l.site ? { site: l.site } : {}), ...(l.building ? { building: l.building } : {}) } : l;
    }, { trusted: true });
  }

  private keepSetup(patch: Partial<SetupKept>) {
    const next = { ...this.state.setup, ...patch };
    if (next.hidden === this.state.setup.hidden && next.skipped.join() === this.state.setup.skipped.join()) return;
    writeItem(this.setupKey(), JSON.stringify(next));
    this.set({ setup: next });
  }

  /** "Skip this step": it counts as passed, and can be brought back from the list. */
  skipSetupStep(id: StepId, skip = true) {
    const rest = this.state.setup.skipped.filter((x) => x !== id);
    this.keepSetup({ skipped: skip ? [...rest, id] : rest });
  }

  /** Put the checklist away (the chip and the first stop), or bring it back from Settings. */
  hideSetup(hidden: boolean) { this.keepSetup({ hidden }); }

  /** The pretend bridge in a new person's demo was connected: read who we are again. */
  async refreshMe() {
    try { this.set({ me: await this.provider.me() }); } catch { /* the next boot reads it */ }
  }

  /** Stops the emails, and with them Lumen: `me` says so, and the app goes to the tick screen (docs/SIGNUP.md). */
  async stopEmails() {
    // The answer says it: asking `me` again could fail, and leave the person on a screen that no longer works.
    const { consent } = await this.provider.stopEmails!();
    if (this.state.me) this.set({ me: { ...this.state.me, consent } });
    if (isClosed(this.state.me)) this.enterUnlinked();
  }

  /**
   * Delete my account is on its way. The API turns the account off as its first step, so what a poll says meanwhile
   * ("turned off") must not take the person from the question they are answering.
   */
  setLeaving(on: boolean) { this.leaving = on; }

  /** The owner turned or confirmed the compass: north is set, even when it is 0°. */
  confirmNorth() {
    if (!this.state.northConfirmed) this.setNorthConfirmed(true);
  }

  private setNorthConfirmed(on: boolean) {
    writeFlag(this.northKey(), on);
    this.set({ northConfirmed: on });
  }

  // ---------- the place pack (docs/PLACE.md) ----------

  /** Asks for the home's place pack: when the home shows, and again when its card in Settings opens. Never throws. */
  loadPlace() { return this.places.load(); }

  /** Sends a new place pack (lib/place-file reads it) in place of the one before. Throws when that did not work. */
  addPlace(parcel: PlaceParcel, onStep: (s: PlaceStep) => void, signal: AbortSignal) { return this.places.add(parcel, onStep, signal); }

  /** Deletes the place pack everywhere. Throws when that did not work. */
  removePlace() { return this.places.remove(); }

  /** A picture `place.files` names, as a `blob:` link that works until `place` changes. Null when it can't be had now. */
  placePicture(name: string) { return this.places.picture(name); }

  /**
   * Before a sign-out: nothing of the place, or of a floor plan that is not saved, stays on this device. The plan gets
   * one last try at being saved first.
   */
  async forgetPlace() {
    if (this.unsaved && !this.refused) {
      // The newest change too: one made while a save is on its way goes after it.
      const all = async () => { await this.saveLayoutNow(); while (this.saving) await this.saving; };
      await Promise.race([all(), new Promise((r) => { setTimeout(r, SIGN_OUT_SAVE_MS); })]);
    }
    this.unsaved = false;
    this.settled();
    forgetUnsent();
    await this.places.forget();
  }

  // ---------- live sky ----------

  /**
   * Starts or stops Live's clocks to match the state: the sun steps every 30 s and the weather is
   * asked for every 10 minutes, only while the app is visible, signed in and Live has a site.
   */
  private syncLive() {
    if (this.syncingLive) return;
    this.syncingLive = true;
    try {
      const s = this.state;
      const run = this.visible && (s.status === 'ready' || s.status === 'unlinked') && liveActive(s);
      if (run && !this.liveRunning) {
        this.liveRunning = true;
        this.sunTimer = setInterval(() => this.set({ now: Date.now() }), SUN_STEP_MS);
        // Back from the background (or just switched on): the sun moves to where it is now.
        this.set({ now: Date.now() });
      } else if (!run && this.liveRunning) {
        this.liveRunning = false;
        if (this.sunTimer) { clearInterval(this.sunTimer); this.sunTimer = null; }
        if (this.skyTimer) { clearTimeout(this.skyTimer); this.skyTimer = null; }
      }
      if (run) this.maybeFetchSky();
    } finally {
      this.syncingLive = false;
    }
  }

  /** Asks for the weather when it is due, and keeps one timer for the next time it will be. */
  private maybeFetchSky() {
    const site = this.state.layout.site;
    if (!site) return;
    const key = skyKey(site);
    if (key !== this.skyFor) {
      // Another place: the weather in hand is for somewhere else.
      this.skyFor = key;
      this.skyNextAt = 0;
      if (this.state.sky || this.state.skyStatus !== 'idle') this.set({ sky: null, skyStatus: 'idle' });
    }
    // The API reads the site from the saved layout: a site set here is asked about once it is saved.
    if (this.skyInFlight || this.saveTimer || this.saving) return;
    const wait = this.skyNextAt - Date.now();
    if (wait > 0) {
      this.skyTimer ??= setTimeout(() => { this.skyTimer = null; this.syncLive(); }, wait);
      return;
    }
    if (this.skyTimer) { clearTimeout(this.skyTimer); this.skyTimer = null; }
    void this.fetchSky(key);
  }

  private async fetchSky(key: string) {
    this.skyInFlight = true;
    let next = SKY_RETRY_MS;
    if (!this.state.sky) this.set({ skyStatus: 'loading' });
    try {
      const raw = await this.provider.getSky();
      if (key !== this.skyFor) { next = 0; return; } // moved meanwhile: ask again for the new place
      if (raw === null) {
        this.set({ sky: null, skyStatus: 'no_site' });
        return;
      }
      const sky = cleanSky(raw);
      if (!sky) { this.set({ skyStatus: 'unavailable' }); return; }
      next = SKY_REFRESH_MS;
      this.set({ sky, skyStatus: 'ok' });
    } catch (e) {
      if (e instanceof ProviderError && e.code === 'signed_out') { this.fail(e); return; }
      // Keep the last good weather: the light stays as it was rather than jumping to a clear sky.
      if (key === this.skyFor) this.set({ skyStatus: 'unavailable' });
    } finally {
      this.skyInFlight = false;
      this.skyNextAt = Date.now() + next;
      this.syncLive();
    }
  }

  /** Ask for the weather again now (the readout's retry). */
  refreshSky() {
    this.skyNextAt = 0;
    this.syncLive();
  }
  setEditMode(editMode: boolean) { this.set({ editMode }); }
  dismissMessage() { this.set({ message: null }); }

  /** Layout room shown for a Hue room (and back). */
  layoutRoomFor(hueRoomId: string): string | null {
    const home = this.state.home;
    if (!home) return null;
    return matchRooms(this.state.layout, home).get(hueRoomId)?.id ?? null;
  }

  /**
   * Starting kind for a lamp that shows this Hue light: from its Hue archetype (docs/LIGHT-TYPES.md
   * "Hue"); null when the light is not known.
   */
  lampKindForLight(lightId: string): FixtureKind | null {
    const light = this.state.home?.lights.find((l) => l.id === lightId);
    return light ? fixtureKindForArchetype(light.archetype) : null;
  }

  hueRoomFor(layoutRoomId: string): string | null {
    const home = this.state.home;
    if (!home) return null;
    for (const [hue, lr] of matchRooms(this.state.layout, home)) if (lr.id === layoutRoomId) return hue;
    return null;
  }

  /**
   * The 3D Arrange drag of a lamp (on release), as the Plan's drag does it: one undo step, the
   * room it lands in, and a wall light snapped onto the nearest wall face, facing into the room
   * (docs/LIGHT-TYPES.md "The types").
   */
  moveFixture(fixtureId: string, position: [number, number, number]) {
    this.editLayout((l) => {
      const f = l.fixtures.find((x) => x.id === fixtureId);
      if (!f) return l;
      const to: Point = [position[0], position[2]];
      const mount = f.kind === 'wall' ? wallMount(l, to) : null;
      const there = moveLayoutFixture(l, fixtureId, mount?.at ?? to);
      // A table lamp's height is what it stands on where it was let go, not where the drag held it.
      const moved = f.kind === 'table_lamp' ? there : setFixtureHeight(there, fixtureId, position[1]);
      return mount ? setFixtureRotation(moved, fixtureId, mount.rotation) : moved;
    });
  }

  /** Links a model room to a Hue room (Rooms page). Not a change to the floor plan itself. */
  linkRoom(layoutRoomId: string, hueRoomId: string | null) {
    this.editLayout((l) => {
      const next = updateRoom(l, layoutRoomId, { hueRoomId });
      return next === l ? l : { ...next, placeholder: l.placeholder };
    });
  }

  // ---------- layout editing ----------

  /**
   * Applies one edit to the layout: `op` gets the current layout and returns the new one (the
   * pure operations in lib/layout-edit.ts), or the same object for "nothing to do". The edit is
   * one undo step, or joins the previous one when both carry the same `coalesceKey` (use one
   * key per gesture, e.g. a drag, so the whole drag undoes at once). Saved like every layout
   * change. True when the layout changed.
   *
   * Nothing is left inside a wall or inside another thing (lib/fit.ts): what would be is moved to a clear spot at most
   * `reach` metres away, else the edit is not made and `planNote` says why. A drag passes through while it is held and
   * is judged when let go (`endLayoutGesture`). `trusted`: a whole plan put back or made by the app itself.
   */
  editLayout(op: (layout: HomeLayout) => HomeLayout, opts: { coalesceKey?: string; dragging?: boolean; reach?: number; trusted?: boolean; copy?: boolean } = {}): boolean {
    // Another change while something is held (R, a button under a second finger): the drag is judged first.
    if (this.dragged && !opts.dragging && !opts.trusted) this.endLayoutGesture();
    const current = this.state.layout;
    // A window drawn, or a door made a window, gets its id in the same step (docs/WINDOW-VIEWS.md "Window ids").
    const made = withWindowIds(op(current));
    if (made === current) return false;
    // A table drawn or moved over a lamp on the floor takes it up, in the same step; a drag does when it ends.
    let result = opts.dragging ? made : gatherLamps(current, made);
    let words: string | null = null;
    if (!opts.dragging && !opts.trusted) {
      const judged = fit(current, result, opts.reach ?? REACH, { copy: opts.copy });
      if (!judged.ok) { this.notAllowed(judged.words, judged.things[0]); return false; }
      ({ layout: result, words } = judged);
    }
    this.anchorHistory();
    const next = result.version === current.version ? result : { ...result, version: current.version };
    this.history.push(next, opts.coalesceKey ?? null);
    if (opts.dragging) this.dragged = true;
    // A spot it may not be left in is not saved while the drag is still going: no save goes out until it is judged.
    this.holdSave = !!opts.dragging && newClashes(this.history.beforeGesture ?? current, next).length > 0;
    this.applyLayout(next, !this.holdSave);
    if (words) this.note(words, null);
    return true;
  }

  /** Ends the current coalesced gesture: the next edit is its own undo step even with the same key. */
  endLayoutGesture() {
    const dragged = this.dragged;
    this.dragged = this.holdSave = false;
    // Only a drag passed through unjudged: keys and typed numbers were each judged as they came.
    if (dragged) {
      // What came from another device meanwhile is part of "before" too, so taking the drag back leaves it in place.
      this.anchorHistory();
      const before = this.history.beforeGesture, now = this.state.layout;
      if (before && before !== now) {
        const judged = fit(before, gatherLamps(before, now), REACH);
        if (!judged.ok) {
          // Let go where it may not be: the whole drag is taken back.
          this.history.drop();
          this.applyLayout({ ...this.history.present, version: now.version });
          this.notAllowed(judged.words, judged.things[0]);
          return;
        }
        if (judged.layout !== now) this.history.amend(judged.layout);
        this.applyLayout(judged.layout);
        if (judged.words) this.note(judged.words, null);
      }
    }
    this.history.breakCoalescing();
  }

  private note(words: string, ref: ElementRef | null) {
    this.set({ planNote: { words, ref, n: (this.state.planNote?.n ?? 0) + 1 } });
  }

  private notAllowed(words: string, ref: ElementRef | undefined) {
    this.note(words, ref ?? null);
    playSound('error');
  }

  clearPlanNote() { this.set({ planNote: null }); }

  /** "Move them out": what already overlaps goes to the nearest clear spots, as one step. */
  tidyLayout() {
    const { layout, moved, left } = tidy(this.state.layout);
    if (moved) this.editLayout(() => layout, { trusted: true });
    const done = moved === 1 ? 'Moved 1 thing to a clear spot.' : `Moved ${moved} things to clear spots.`;
    const stuck = left.length === 1 ? '1 thing has no room. Move or remove it.' : `${left.length} things have no room. Move or remove them.`;
    if (left.length) this.notAllowed(moved ? `${done} ${stuck}` : stuck, left[0]);
    else if (moved) { this.note(done, null); playSound('success'); }
  }

  undoLayout(): boolean {
    this.anchorHistory();
    const prev = this.history.undo();
    if (!prev) return false;
    playSound('success');
    const hadSite = !!this.state.layout.site;
    this.applyLayout({ ...prev, version: this.state.layout.version });
    this.syncNorthWithSite(hadSite);
    return true;
  }

  redoLayout(): boolean {
    this.anchorHistory();
    const next = this.history.redo();
    if (!next) return false;
    playSound('success');
    const hadSite = !!this.state.layout.site;
    this.applyLayout({ ...next, version: this.state.layout.version });
    this.syncNorthWithSite(hadSite);
    return true;
  }

  /** "Start from an empty plan" (keeps the name, and where the home is). Undoable. */
  clearLayout() {
    const { name, site } = this.state.layout;
    this.editLayout(() => (site ? { ...emptyLayout(name), site } : emptyLayout(name)), { trusted: true });
  }

  /** "Restore the sample home": the demo apartment, without its demo Hue links when signed in to Hue. Undoable. */
  restoreSampleLayout() {
    const sample = structuredClone(demoLayout) as HomeLayout;
    const layout = this.provider.kind === 'demo' ? sample : unlinkedCopy(sample);
    // The sample is a floor plan: the home stays where it is (and faces the way it did).
    const site = this.state.layout.site;
    this.editLayout(() => ({ ...layout, placeholder: false, ...(site ? { site } : {}) }), { trusted: true });
  }

  openScan() { this.set({ scanning: true }); }
  closeScan() { this.set({ scanning: false }); }
  setLampForPlan(lampForPlan: AppState['lampForPlan']) { this.set({ lampForPlan }); }

  /**
   * While a lamp is scanned (docs/HUE.md "Scan a lamp") a lamp that turns up is not given a place by itself: the
   * owner places it. Returns how to stop.
   */
  holdNewLamps(): () => void {
    this.holding = new Set(this.state.home?.lights.map((l) => l.id));
    return () => { this.holding = null; };
  }

  setPlanSelection(planSelection: ElementRef | null) {
    if (planSelection && !elementExists(this.state.layout, planSelection)) planSelection = null;
    this.set({ planSelection });
  }

  private applyLayout(layout: HomeLayout, save = true) {
    const sel = this.state.planSelection;
    // Queued first: whatever reacts to the new layout (Live's weather) sees a save on its way.
    if (save) this.queueLayoutSave();
    this.set({
      layout,
      layoutHistory: { canUndo: this.history.canUndo, canRedo: this.history.canRedo },
      planSelection: sel && elementExists(layout, sel) ? sel : null,
    });
  }

  /**
   * The layout changed outside the history (lamps placed for new Hue lights, another device's
   * edits merged in): carry that change into every step, so undo never brings back what it
   * replaced and never drops what it added.
   */
  private anchorHistory() {
    const present = this.history.present;
    const layout = this.state.layout;
    if (sameContent(present, layout)) return;
    this.history.map((step, isPresent) => (isPresent ? layout : rebaseLayout(present, layout, step)));
  }

  /**
   * The Plan selection once `after` replaces `before` from outside this device's edits: walls have
   * no ids, so a wall (or a door in it) stays selected only while the wall at its index is still
   * the same wall; otherwise the selection would jump to whatever wall took its place.
   */
  private selectionAfter(before: HomeLayout, after: HomeLayout): ElementRef | null {
    const sel = this.state.planSelection;
    if (!sel || !elementExists(after, sel)) return null;
    if (sel.type !== 'wall' && sel.type !== 'opening') return sel;
    const i = sel.type === 'wall' ? sel.index : sel.wall;
    const x = before.walls[i], y = after.walls[i];
    const same = !!x && !!y && canon([x.a, x.b]) === canon([y.a, y.b]);
    return same ? sel : null;
  }

  /** The layout was replaced wholesale (loaded, or another device's copy shown): no undo past it. */
  private resetHistory() {
    this.history.reset(this.state.layout);
    const sel = this.state.planSelection;
    this.set({
      layoutHistory: { canUndo: false, canRedo: false },
      planSelection: sel && elementExists(this.state.layout, sel) ? sel : null,
    });
  }

  /** A layout change the server does not have yet, and still can get. The update pop-up waits for it. */
  layoutSavePending(): boolean {
    return this.unsaved && !this.refused;
  }

  /** Debounced by SAVE_DEBOUNCE_MS. Saves run one at a time, each carrying the version the last one returned. */
  private queueLayoutSave() {
    this.unsaved = true;
    this.refused = false;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => { void this.saveLayoutNow(); }, SAVE_DEBOUNCE_MS);
  }

  /** Another try at a save that did not get through, without waiting for its turn. */
  private saveSoon() {
    if (this.retryTimer) void this.saveLayoutNow();
  }

  /** Saves the layout as it is now. Ends when the server has it, or when that did not work (then it is tried again later). */
  private saveLayoutNow(): Promise<void> {
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; }
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    // `endLayoutGesture` queues the save once the drag is judged.
    if (this.holdSave) return Promise.resolve();
    // Never over a copy that was not read, nor for somebody who signed out.
    if (!this.unsaved || (this.provider.kind === 'hue' && !this.ownLayout) || this.state.status === 'signed_out') return Promise.resolve();
    // A save on its way may take 30 s: what was changed meanwhile is kept on the device now, not after it.
    if (this.saving) { this.saveAgain = true; this.keepOnDevice(); return this.saving; }
    return this.saving = this.sendLayout().finally(() => {
      this.saving = null;
      if (this.saveAgain) { this.saveAgain = false; void this.saveLayoutNow(); }
      // A site saved just now: the API can answer for it (it said there was none before).
      if (this.state.skyStatus === 'no_site') this.skyNextAt = 0;
      this.syncLive();
    });
  }

  private async sendLayout() {
    for (let clashes = 0; ; clashes++) {
      // Something was picked up and held where it may not be left while this save was being sorted out.
      if (this.holdSave) return;
      const sent = this.state.layout;
      // Noted before it goes: Lumen may be closed, or a later copy kept, while it is on its way.
      const { tried, copies } = this;
      this.noteSent(sent);
      this.keepOnDevice();
      try {
        const saved = await this.provider.saveLayout(sent);
        noteServerAnswer(saved);
        this.savedLayout = { ...sent, version: saved.version };
        const same = sameContent(sent, this.state.layout);
        this.set({ layout: { ...this.state.layout, version: saved.version } });
        this.tried = [];
        this.copies = [];
        this.retryMs = 0;
        if (same) { this.unsaved = false; this.settled(); } else this.keepOnDevice();
        return;
      } catch (e) {
        if (isFinal(e)) { this.tried = tried; this.copies = copies; } // answered: it is not on the server
        if (!(e instanceof ProviderError && e.code === 'version_conflict') || clashes >= MAX_CLASHES) {
          this.keepOnDevice();
          this.notSaved(e);
          return;
        }
      }
      // Another device saved first: this device's changes go on top of its copy, and are sent again.
      try {
        const theirs = await this.readLayout();
        if (!theirs) throw new ProviderError('no_layout', 'No layout has been saved yet.');
        const was = this.state.layout;
        const layout = this.onTopOf(theirs, was);
        this.savedLayout = theirs;
        this.tried = [];
        this.copies = [];
        this.set({ layout, planSelection: this.selectionAfter(was, layout) });
        if (layout === theirs) { // what was made here is dropped: no Undo back into it
          this.resetHistory();
          this.settled();
          this.say(NOT_PUT_TEXT);
          return;
        }
        this.keepOnDevice();
      } catch (e) { this.notSaved(e); return; }
    }
  }

  private noteSent(copy: HomeLayout) {
    const p = print(copy);
    if (!this.tried.includes(p)) this.tried = [...this.tried.slice(-19), p];
    if (this.state.online && this.copies.length < MAX_COPIES && !this.copies.some((c) => print(c) === p)) {
      this.copies = [...this.copies, copy];
      const had = this.savedLayout ? marks(this.savedLayout) : new Set<string>();
      const added = [...marks(copy)].filter((m) => !had.has(m));
      this.spent.set(copy, added.filter((m) => {
        const first = this.firstLeft.get(m);
        return !!first && !added.every((other) => first.has(other));
      }));
    }
    this.leaves(copy);
  }

  /** `layout` is on its way out of this window: what it has can reach the server by another road from now on. */
  private leaves(layout: HomeLayout) {
    const all = marks(layout);
    for (const m of all) if (!this.firstLeft.has(m)) this.firstLeft.set(m, all);
  }

  /** The server's copy, checked. Null when it has none. */
  private async readLayout(): Promise<HomeLayout | null> {
    const loaded = await this.provider.getLayout();
    noteServerAnswer(loaded);
    return loaded && settleLamps(withCleanBuilding(withCleanSite(loaded)));
  }

  /** `local` with everything changed here since the server's last known copy, on top of `theirs`. */
  private onTopOf(theirs: HomeLayout, local: HomeLayout): HomeLayout {
    // Theirs is what this device started from, or sent without hearing back: nobody else changed anything.
    const now = print(theirs);
    if (this.tried.includes(now) || (this.savedLayout && print(this.savedLayout) === now)) return { ...local, version: theirs.version };
    const from = landed(this.savedLayout, this.copies, theirs, (c) => this.spent.get(c)) ?? this.savedLayout;
    return mergeLayouts(from, local, theirs);
  }

  /** Changes the server never got, on top of what it has now (`loaded`, null when it has nothing). */
  private bringBack(unsent: Unsent, loaded: HomeLayout | null): HomeLayout {
    const layout = withCleanBuilding(withCleanSite(unsent.layout));
    this.savedLayout = unsent.base;
    this.tried = [...unsent.tried, print(layout)]; // it may have been on its way when Lumen was closed
    this.copies = [...unsent.copies];
    // Kept by an earlier visit: what left then, and which marks of its copies were already known elsewhere.
    if (!this.unsaved) {
      unsent.copies.forEach((c, i) => { this.spent.set(c, unsent.spent?.[i] ?? []); this.leaves(c); });
      this.leaves(layout);
    }
    return loaded ? this.onTopOf(loaded, layout) : layout;
  }

  /** The save did not work. The change stays on screen, with its undo, and on this device; it is sent again unless the answer was a clear no. */
  private notSaved(e: unknown) {
    if (e instanceof ProviderError && (e.code === 'signed_out' || e.code === 'consent_required')) { this.fail(e); return; }
    if (isFinal(e) && !(e instanceof ProviderError && (e.code === 'version_conflict' || e.code === 'no_layout'))) {
      this.refused = true;
      this.set({ notSaved: true });
      this.say(e instanceof ProviderError && e.code === 'layout_too_large' ? errorText(e) : 'Your last change can’t be saved. Undo it, or change it again.');
      return;
    }
    this.set({ notSaved: true });
    if (!this.retryMs) this.say(NOT_SAVED_TEXT, 'save'); // said once, and it stands until the plan is saved
    this.retryMs = this.retryMs ? Math.min(this.retryMs * 2, SAVE_RETRY_MAX_MS) : SAVE_RETRY_FIRST_MS;
    this.retryTimer = setTimeout(() => { void this.saveLayoutNow(); }, this.retryMs);
  }

  private keepOnDevice() {
    const sub = this.state.me?.user.sub;
    if (this.provider.kind !== 'hue' || !sub || !this.unsaved || !this.stillHere()) return;
    const copies = this.copies.slice(0, KEPT_COPIES); // not all of them: the storage is small
    const spent = copies.map((c) => this.spent.get(c) ?? []);
    const was = this.kept;
    this.leaves(this.state.layout);
    this.kept = keepUnsent(sub, { base: this.savedLayout, layout: this.state.layout, tried: this.tried, copies, spent }, was, !this.state.online);
    if (this.kept && this.kept !== was) this.dropMerged(); // written
  }

  private dropMerged() {
    this.merged.forEach(dropUnsent);
    this.merged = [];
  }

  /** The server has the layout as it is: nothing waits, and nothing is kept on this device. */
  private settled() {
    this.unsaved = false;
    this.refused = false;
    this.tried = [];
    this.copies = [];
    this.retryMs = 0;
    for (const t of [this.saveTimer, this.retryTimer]) if (t) clearTimeout(t);
    this.saveTimer = this.retryTimer = null;
    if (this.kept) dropUnsent(this.kept);
    this.kept = null;
    this.dropMerged();
    if (this.state.notSaved || this.state.message === NOT_SAVED_TEXT) {
      this.set({ notSaved: false, ...(this.state.message === NOT_SAVED_TEXT ? { message: null } : {}) });
    }
  }

  /** Another account in the same window: nothing of the home before it stays. */
  private forgetLayout() {
    this.unsaved = false;
    this.settled();
    this.ownLayout = false;
    this.savedLayout = null;
    this.set({ layout: structuredClone(demoLayout) as HomeLayout, customScenes: [] });
    this.forgetHome();
  }

  /** What was read or kept in memory for this home: prefs, devices, automations, the idea and the undo. */
  private forgetHome() {
    this.prefs.reset();
    this.devices.reset();
    this.automations.reset();
    this.mood.clear();
    this.forgetUndo();
  }

  // ---------- scenes ----------

  /** True when saved. A failure is shown to the owner through `message`. */
  async saveCustomScene(scene: AppScene): Promise<boolean> {
    const targets = Object.keys(scene.lights ?? {}).length + Object.keys(scene.rooms ?? {}).length
      + Object.keys(scene.archetypes ?? {}).length + (scene.default ? 1 : 0);
    if (!targets) { this.refuse(() => this.say('There are no lamps to save in a scene yet.')); return false; }
    try {
      const saved = await this.provider.saveScene(scene);
      playSound('success');
      const was = this.state.customScenes.some((s) => s.id === saved.id);
      this.set({ customScenes: [...this.state.customScenes.filter((s) => s.id !== saved.id), saved] });
      if (was) void this.automations.sceneChanged(saved);
      return true;
    } catch (e) {
      this.refuse(() => this.fail(e));
      return false;
    }
  }

  async deleteCustomScene(id: string): Promise<boolean> {
    try {
      await this.provider.deleteScene(id);
      playSound('success');
      this.set({ customScenes: this.state.customScenes.filter((s) => s.id !== id) });
      return true;
    } catch (e) {
      this.refuse(() => this.fail(e));
      return false;
    }
  }

  /** Capture the lights as they are now into a new scene (home, one room or one zone). */
  captureScene(name: string, groupId: GroupId | null): AppScene {
    const home = this.state.home!;
    const group = groupId && groupId !== 'home' ? this.group(groupId) : undefined;
    const lights: Record<string, LightTarget> = {};
    for (const l of home.lights) {
      if (groupId && groupId !== 'home' && !group?.lightIds.includes(l.id)) continue;
      const gradient = l.gradient?.points.length ? { points: l.gradient.points, mode: l.gradient.mode } : null;
      const colour = gradient ? { gradient } : l.colorMode === 'xy' && l.xy ? { xy: l.xy } : l.mirek ? { mirek: l.mirek } : {};
      const effect = l.effect && l.effect.name !== 'no_effect' ? { effect: l.effect } : {};
      lights[l.id] = l.on ? { on: true, brightness: l.brightness, ...colour, ...effect } : { on: false };
    }
    const lit = home.lights.find((l) => l.on);
    return {
      id: `custom-${Date.now().toString(36)}`,
      name, builtIn: false,
      swatch: lit ? '#ffc98a' : '#2a2420',
      lights,
      // A room's scene is known by its lamps; a zone's has to say so.
      ...(group && group.kind !== 'room' ? { groupId: group.id } : {}),
    };
  }
}

export function useStore<T>(store: Store, select: (s: AppState) => T): T {
  // Cached per state object and selector: a selector that builds a new array doesn't loop, and one that asks about something
  // else now (the next room's lamps) is answered at once, not at the store's next change.
  const cache = useRef<{ s: AppState | null; by: typeof select | null; v: T | undefined }>({ s: null, by: null, v: undefined });
  const get = () => {
    const s = store.get();
    if (cache.current.s !== s || cache.current.by !== select) cache.current = { s, by: select, v: select(s) };
    return cache.current.v as T;
  };
  return useSyncExternalStore(store.subscribe, get, get);
}

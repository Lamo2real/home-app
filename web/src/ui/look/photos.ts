/**
 * Makes the photographs the screen asks for (docs/LOOK.md "Photographs"), one room at a time and only while nothing else
 * is going on: never while you touch, drag, turn the home or walk, a few milliseconds at a time, and then nothing runs
 * at all. A photograph made before comes from this device. On graphics too weak for it the cards stay plain.
 */
import type { House } from '../../engine';
import type { PhotoSession } from '../../engine/photo/studio';
import { keepPhoto, readPhoto } from '../../lib/photo-cache';
import { photoSpec, roomView, layoutKey, type PhotoSpec } from '../../lib/photo-plan';
import { photoSky } from '../../lib/photo-sky';
import { askedPhotos, onAsked, onForget, photoShown, setPhoto } from '../../lib/photo-store';
import { readItem } from '../../lib/storage';
import type { Store } from '../../state/store';
import { matchesNow, PHONE_QUERY } from '../media';
import { skyLight } from './light';

/** After a touch, a key or a drawn frame, this long of nothing before work goes on, ms. */
const REST_MS = 450;
/** One step of work, ms. */
const STEP_MS = 7;
/** Slower than this for one drawing, and photographs would take minutes: left out, ms. */
const TOO_SLOW_MS = 90;
/** A graphics chip that is busy with something else looks just as slow: it is asked again after this long, ms, this many times. */
const BUSY_MS = 15000, BUSY_TRIES = 3;
/** The light layers of the last room stay this long, so its next photograph is only a sum, ms. */
const KEEP_MS = 20000;
/** No picture this many times in a row: this device cannot do it, and the cards stay plain. */
const GIVE_UP = 3;
/** Photographs in memory at once. */
const IN_MEMORY = 80;

type Quality = 'high' | 'low';
/** 'off' (the browser tests): none. 'quick': fewer drawings, for the test that looks at them. */
const wish = () => readItem('lumen.photos');

export function startPhotos(store: Store, house: House, quality: Quality): () => void {
  const studio = house.photos;
  if (!studio?.able || wish() === 'off' || (!wish() && studio.weak)) return () => {};
  const quick = wish() === 'quick', phone = matchesNow(PHONE_QUERY);
  const [w, h] = quick ? [360, 240] : phone ? [660, 440] : [1080, 720];
  // The real street outside; a phone is spared it, and has the made-up yard.
  const wantsStreet = !quick && !phone && quality === 'high', street = () => wantsStreet && !!studio.street?.on;
  const care = quick ? 0.12 : phone || quality === 'low' ? 0.6 : 1;

  /** Key to address: every photograph this visit has seen. */
  const ready = new Map<string, string>();
  /** What each card shows, by key. */
  const shows = new Map<string, string>();
  let session: { id: string; out: boolean; layout: unknown; s: PhotoSession } | null = null, keep: ReturnType<typeof setTimeout> | undefined;
  let stopped = false, running = false, again = false, soon: ReturnType<typeof setTimeout> | undefined;
  let lastTouch = 0, held = false, frames = -1, lastFrame = 0, slow = 0, busy = 0, misses = 0;

  const drop = (next = false) => { session?.s.close(next); session = null; };
  const remember = (key: string, photo: Blob) => {
    const url = URL.createObjectURL(photo);
    ready.set(key, url);
    for (const [k, u] of ready) { if (ready.size <= IN_MEMORY) break; if (![...shows.values()].includes(k)) { ready.delete(k); URL.revokeObjectURL(u); } }
    return url;
  };
  const put = (spec: PhotoSpec, url: string) => { shows.set(spec.name, spec.key); setPhoto(spec.name, url); };

  /** The photographs to make now, the ones on the screen only. */
  const todo = (): PhotoSpec[] => {
    const s = store.get();
    if (s.status !== 'ready' || !s.home) return [];
    const picked = s.focusRoom ? { roomId: s.focusRoom, hueRoomId: store.hueRoomFor(s.focusRoom) } : null;
    const input = { layout: s.layout, home: s.home, scenes: store.scenes, sky: skyLight(s), picked, size: `${w}x${h}${quick ? 'q' : ''}${street() ? 's' : ''}` };
    const out: PhotoSpec[] = [];
    for (const name of askedPhotos()) {
      const spec = photoSpec(name, input);
      if (!spec) { setPhoto(name, null); shows.delete(name); continue; }
      if (shows.get(name) === spec.key && photoShown(name)) continue;
      // Never pretend: while a lamp in the picture is still on its way, the old photograph stays.
      if (name.startsWith('room:') && Object.keys(s.pending).some((id) => roomView(s.layout, spec.roomId)?.reach.has(id))) continue;
      out.push(spec);
    }
    return out;
  };

  const quiet = () => {
    const now = performance.now();
    if (house.frames !== frames) { frames = house.frames; lastFrame = now; }
    return !held && document.visibilityState === 'visible' && now - lastTouch > REST_MS && now - lastFrame > REST_MS && !house.walking;
  };
  const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
  const idle = () => new Promise<void>((ok) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(() => ok(), { timeout: 60 }); else setTimeout(ok, 6); });
  /** Until nothing else is going on. False: not wanted any more. */
  const calm = async () => { while (!stopped && !quiet()) await wait(160); return !stopped && studio.able; };

  /** Runs the drawings a few at a time. False when it had to stop. */
  async function work(s: PhotoSession, it: Generator<void | Promise<unknown>, void>): Promise<boolean> {
    let most = 2;
    for (;;) {
      if (!(await calm()) || s.over) return false;
      const t0 = performance.now();
      let n = 0, done = false, hold: Promise<unknown> | null = null;
      studio!.own(() => {
        while (n < most && performance.now() - t0 < STEP_MS && !hold) { const r = it.next(); n++; if (r.done) { done = true; break; } if (r.value) hold = r.value; }
      });
      if (hold) { await hold; if (done) return true; continue; }
      await studio!.settled();
      const each = (performance.now() - t0) / n;
      // The graphics chip sets the pace: about one step's worth of drawings at a time.
      most = Math.max(1, Math.min(24, Math.round(most * 0.5 + (STEP_MS / Math.max(0.2, each)) * 0.5)));
      if (done) return true;
      slow = each > TOO_SLOW_MS ? slow + 1 : 0;
      if (slow > 12 && !quick) {
        if (++busy > BUSY_TRIES) { stopped = true; return false; }
        slow = 0; most = 1;
        await wait(BUSY_MS);
      }
      await idle();
    }
  }

  async function make(spec: PhotoSpec): Promise<boolean> {
    const layout = store.get().layout, view = roomView(layout, spec.roomId);
    if (!view) return true;
    const id = `${layoutKey(layout)}.${spec.roomId}`, out = street();
    if (session?.id !== id || session.out !== out || session.s.over) { drop(session?.layout === layout); session = { id, out, layout, s: studio!.open({ roomId: spec.roomId, spot: view.spot, world: view.world, width: w, height: h, street: out, care }) }; }
    const mine = session, sky = photoSky(spec.sky);
    if (!(await work(mine.s, mine.s.draw({ sky: sky.day > 0.02 ? 'day' : 'night', sun: sky.sun ? sky.dir : null, lamps: [...spec.lamps.keys()] })))) return false;
    if (session !== mine || stopped) return false;
    const photo = await mine.s.print({ sky, lamps: spec.lamps, lit: spec.lit });
    if (!photo || stopped) return false;
    put(spec, remember(spec.key, photo));
    // With stand-ins in it, it is good for now: the next visit takes a better one.
    if (studio!.finer() === 'here') void keepPhoto(spec.key, photo);
    return true;
  }

  async function run() {
    if (running) { again = true; return; }
    running = true;
    clearTimeout(keep);
    try {
      do {
        again = false;
        // First what is there already: at once, however busy the person is.
        for (const spec of todo()) {
          const url = ready.get(spec.key);
          if (url) { put(spec, url); continue; }
          const kept = await readPhoto(spec.key);
          if (stopped) return;
          if (kept) put(spec, remember(spec.key, kept));
        }
        // A home brings in its surfaces and its furniture after its first picture: a new photograph waits for them.
        if (wantsStreet && todo().length) studio!.street?.want();
        if (todo().length) while (studio!.finer() === 'coming') { drop(); await wait(250); if (stopped) return; }
        // Then one new one, the room at hand first; what is wanted may have changed by the time it is done.
        const next = todo();
        const spec = next.find((x) => session?.id === `${layoutKey(store.get().layout)}.${x.roomId}`) ?? next[0];
        if (!spec) break;
        if (await make(spec)) misses = 0;
        else if (stopped || !studio!.able) break;
        else if (++misses >= GIVE_UP) stopped = true;
        again = true;
      } while (again && !stopped);
    } catch { stopped = true; } finally {
      running = false;
      if (stopped) drop(); else { clearTimeout(keep); keep = setTimeout(drop, phone ? 2000 : KEEP_MS); }
    }
  }
  const later = () => { if (stopped) return; clearTimeout(soon); soon = setTimeout(() => void run(), 200); };

  let was: unknown[] = [];
  const stopStore = store.subscribe(() => {
    const s = store.get(), now = [s.home?.lights, s.layout, s.focusRoom, s.skyPref, s.timeOfDay, s.sky, s.status, s.pending, store.scenes, Math.floor((s.now ?? 0) / 60000)];
    if (now.every((v, i) => Object.is(v, was[i]))) return;
    was = now;
    if (askedPhotos().length) later();
  });
  const stopAsked = onAsked(later);
  // Signed out: the page is on its way out, so nothing is taken any more, and what is half done is neither shown nor kept.
  const stopForget = onForget(() => { stopped = true; drop(); ready.forEach((u) => URL.revokeObjectURL(u)); ready.clear(); shows.clear(); });
  const touch = (e: Event) => { lastTouch = performance.now(); if (e.type === 'pointerdown') held = true; else if (e.type === 'pointerup' || e.type === 'pointercancel') held = false; };
  const events = ['pointerdown', 'pointerup', 'pointercancel', 'wheel', 'keydown', 'touchmove', 'scroll'] as const;
  for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true });
  const blur = () => { held = false; };
  window.addEventListener('blur', blur);
  later();
  return () => {
    stopped = true;
    clearTimeout(soon); clearTimeout(keep);
    stopStore(); stopAsked(); stopForget();
    for (const e of events) window.removeEventListener(e, touch, { capture: true });
    window.removeEventListener('blur', blur);
    if (!running) drop();
    ready.forEach((u) => URL.revokeObjectURL(u));
    shows.forEach((_, name) => setPhoto(name, null));
  };
}

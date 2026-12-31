/**
 * Makes the photographs the screen asks for (docs/LOOK.md "Photographs"), one room at a time and only while nothing else
 * is going on: never while you touch, drag, turn the home or take a step (standing still in a room is fine), a few
 * milliseconds at a time, and then nothing runs at all. A card never keeps the picture of another room than its own. A photograph made before comes from this device. On graphics too weak for it the cards stay plain.
 */
import type { House } from '../../engine';
import type { PhotoSession } from '../../engine/photo/studio';
import { keepPhoto, readPhoto } from '../../lib/photo-cache';
import { nearViews, photoRoom, photoSpec, roomView, roomViewSteps, viewKnown, layoutKey, type PhotoSpec } from '../../lib/photo-plan';
import { photoSky } from '../../lib/photo-sky';
import { askedPhotos, inSight, mountWidth, preferred, setMaking, onAsked, onForget, photoShown, setPhoto } from '../../lib/photo-store';
import { readItem } from '../../lib/storage';
import { liveActive, type Store } from '../../state/store';
import { matchesNow, PHONE_QUERY } from '../media';
import { skyLight } from './light';

/** After a touch, a key or a drawn frame, this long of nothing before work goes on, ms. */
const REST_MS = 450;
/** One step of work, ms. */
const STEP_MS = 7;
/** Choosing where the camera stands never holds up a walk for longer than this at a time, ms. */
const SPOT_MS = 50;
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

/** `after`: nothing is worked out before this has come (the home's own first picture): choosing where the camera stands takes a while. */
export function startPhotos(store: Store, house: House, quality: Quality, after?: Promise<unknown>): () => void {
  const studio = house.photos;
  if (!studio?.able || wish() === 'off' || (!wish() && studio.weak)) return () => {};
  const quick = wish() === 'quick', phone = matchesNow(PHONE_QUERY);
  type Size = readonly [number, number];
  const full: Size = quick ? [360, 240] : phone ? [780, 520] : [1080, 720];
  /** Walking, only the small pictures of the shelf are asked for, 56 px wide, and the room cards' scenes ('~') are as small: at this size, with fewer drawings and no street, all of them are there within seconds. */
  const slim: Size = [210, 140], slimCare = 0.22, draftCare = 0.4;
  /**
   * Several bare cards on the screen, which come in together: a quick picture for each first, with few drawings, so all of them
   * stand there within seconds. The full ones follow and fade in over them. On a small card it is half as wide; on a large one
   * it has every point the card has: stretched over it, each edge would stand there in steps.
   */
  const half: Size = [full[0] / 2, full[1] / 2], draftSize = (name: string) => (mountWidth(name) > half[0] * 1.12 ? full : half);
  // The real street outside; a phone is spared it, and has the made-up yard.
  const wantsStreet = !quick && !phone && quality === 'high', street = () => wantsStreet && !!studio.street?.on;
  const care = quick ? 0.12 : phone || quality === 'low' ? 0.6 : 1;

  /** Key to address: every photograph this visit has seen. */
  const ready = new Map<string, string>();
  /** What each card shows, by key. */
  const shows = new Map<string, string>();
  /** The room in the picture each card shows. */
  const roomIn = new Map<string, string>();
  let session: { id: string; out: boolean; /** Few drawings. */ rough: boolean; width: number; layout: unknown; sky: string; s: PhotoSession } | null = null, keep: ReturnType<typeof setTimeout> | undefined;
  let stopped = false, running = false, again = false, soon: ReturnType<typeof setTimeout> | undefined;
  /** Something changed since the drawing under way was asked for: it may not be wanted any more. */
  let doubt = false;
  let lastTouch = 0, held = false, frames = -1, lastFrame = 0, slow = 0, busy = 0, misses = 0;

  const drop = (next = false) => { session?.s.close(next); session = null; };
  const remember = (key: string, photo: Blob) => {
    const url = URL.createObjectURL(photo);
    ready.set(key, url);
    for (const [k, u] of ready) { if (ready.size <= IN_MEMORY) break; if (![...shows.values()].includes(k)) { ready.delete(k); URL.revokeObjectURL(u); } }
    return url;
  };
  const put = (spec: PhotoSpec, url: string) => { shows.set(spec.name, spec.key); roomIn.set(spec.name, spec.roomId); setPhoto(spec.name, url); };
  /** You may have gone to another room while it was made or read: then it waits for you, and is not shown. */
  const putWanted = (spec: PhotoSpec, url: string) => { if (todo().some((x) => x.name === spec.name && x.key === spec.key)) put(spec, url); };
  const blank = (name: string, none = false) => { shows.delete(name); roomIn.delete(name); setPhoto(name, null, none); };

  /** The photographs to make now, the ones on the screen only. */
  type Todo = PhotoSpec & { size: Size; /** The quick picture that comes before the full one. */ draft: boolean };
  const quickly = (x: Todo) => x.draft || x.size === slim;
  const asks = () => {
    const s = store.get();
    if (s.status !== 'ready' || !s.home) return null;
    const picked = s.focusRoom ? { roomId: s.focusRoom, hueRoomId: store.hueRoomFor(s.focusRoom) } : null;
    return { layout: s.layout, home: s.home, scenes: store.scenes, sky: { ...skyLight(s), fixed: !liveActive(s) }, picked };
  };
  /** A room whose picture is asked for, but not yet from where. */
  const unseen = () => {
    const at = asks();
    for (const name of at ? askedPhotos() : []) { const r = photoRoom(name, { ...at!, size: '' }); if (r && !viewKnown(at!.layout, r)) return { layout: at!.layout, ...r }; }
    return null;
  };
  let hurry = false;
  const todo = (drafts = true): Todo[] => {
    const s = store.get(), input = asks();
    if (!input) return [];
    const sized = (name: string, size: Size, draft = false): Todo | null => { const spec = photoSpec(name, { ...input, size: `${size[0]}x${size[1]}${quick ? 'q' : ''}${draft ? 'd' : street() && size !== slim ? 's' : ''}` }); return spec && { ...spec, size, draft }; };
    const small = !quick && house.walking;
    const out: Todo[] = [];
    const first = preferred(), hasty = drafts && !quick && !small;
    // The chosen one, then what you can see, the small ones of it before the large.
    const turn = (n: string) => (n === first ? 4 : 0) + (inSight(n) ? 2 : 0) + Number(n[0] === '~');
    for (const name of askedPhotos().sort((a, b) => turn(b) - turn(a))) {
      let spec = sized(name, full);
      if (!spec) { blank(name, true); continue; }
      if ((small || (name[0] === '~' && !quick)) && !ready.has(spec.key)) spec = sized(name, slim)!;
      if (shows.get(name) === spec.key && photoShown(name)) continue;
      // Never pretend: while a lamp in the picture is still on its way, the old photograph stays.
      if (name.startsWith('room:') && Object.keys(s.pending).some((id) => roomView(s.layout, spec.roomId)?.reach.has(id))) continue;
      out.push(spec);
    }
    // Pictures as small as a stamp are quick ones already.
    const bare = hasty ? out.filter((x) => x.size === full && !ready.has(x.key) && !photoShown(x.name)) : [];
    if (hasty) hurry = bare.length > 1 || (hurry && bare.length > 0);
    // The small ones take a moment each: those further down are there before a large one is made finer.
    if (!hasty || !hurry) return small ? out : [...out.filter((x) => x.size === slim), ...out.filter((x) => x.size !== slim)];
    const early = (x: Todo) => x.size === slim || bare.includes(x);
    return [...out.filter(early).map((x) => (x.size === slim ? x : sized(x.name, draftSize(x.name), true)!)), ...out.filter((x) => !early(x))];
  };

  const quiet = () => {
    const now = performance.now();
    // Standing in a room, the picture only gets finer: the small ones of the shelf are made in between, not after it.
    if (house.frames !== frames) { frames = house.frames; if (!(house.walking && house.refining) && !house.playing) lastFrame = now; }
    // The tour is one film: what a photograph is made with would be built in the middle of it.
    return !held && !house.tour?.running && document.visibilityState === 'visible' && now - lastTouch > REST_MS && now - lastFrame > REST_MS;
  };
  const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
  const idle = () => new Promise<void>((ok) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(() => ok(), { timeout: 60 }); else setTimeout(ok, 6); });
  /** Until nothing else is going on. False: not wanted any more. */
  const calm = async () => { while (!stopped && !quiet()) await wait(160); return !stopped && studio.able; };

  /** Runs the drawings a few at a time. False when it had to stop; 'stale' when nobody wants the picture any more. */
  async function work(s: PhotoSession, key: string, it: Generator<void | Promise<unknown>, void>): Promise<boolean | 'stale'> {
    // Tiny ones cost next to nothing each.
    const tiny = s === session?.s && session.rough && session.width < full[0], least = tiny ? 12 : 1;
    let most = Math.max(2, least);
    for (;;) {
      if (!(await calm()) || s.over) return false;
      // You went to another room meanwhile: that one's pictures come first.
      if (doubt) { doubt = false; if (!todo().some((x) => x.key === key)) { studio!.own(() => it.return()); return 'stale'; } }
      const t0 = performance.now();
      let n = 0, done = false, hold: Promise<unknown> | null = null;
      studio!.own(() => {
        while (n < most && performance.now() - t0 < STEP_MS && !hold) { const r = it.next(); n++; if (r.done) { done = true; break; } if (r.value) hold = r.value; }
      });
      if (hold) { await hold; if (done) return true; continue; }
      await studio!.settled();
      const each = (performance.now() - t0) / n;
      // The graphics chip sets the pace: about one step's worth of drawings at a time.
      most = Math.max(least, Math.min(24, Math.round(most * 0.5 + (STEP_MS / Math.max(0.2, each)) * 0.5)));
      if (done) return true;
      slow = each > TOO_SLOW_MS && !house.refining ? slow + 1 : 0;
      if (slow > 12 && !quick) {
        if (++busy > BUSY_TRIES) { stopped = true; return false; }
        slow = 0; most = 1;
        await wait(BUSY_MS);
      }
      // Walking, the picture you stand in gets finer all the time and the browser is never idle: the shelf's small ones take turns with it.
      await (tiny && house.walking ? wait(0) : idle());
    }
  }

  const sessionId = (x: Todo) => `${layoutKey(store.get().layout)}.${x.roomId}|${x.of}.${x.size[0]}${x.draft ? 'd' : ''}`;
  async function make(spec: Todo): Promise<boolean> {
    const layout = store.get().layout, view = roomView(layout, spec.roomId, spec.of);
    if (!view) return true;
    const id = sessionId(spec), rough = quickly(spec), out = street() && !rough, [w, h] = spec.size;
    doubt = false;
    if (session?.id !== id || session.out !== out || session.s.over) { drop(session?.layout === layout); session = { id, out, rough, width: w, layout, sky: '', s: studio!.open({ roomId: spec.roomId, spot: view.spot, world: view.world, width: w, height: h, street: out, care: rough ? Math.min(care, spec.draft ? draftCare : slimCare) : care }) }; }
    const mine = session, sky = photoSky(spec.sky);
    mine.sky = spec.sky.key;
    const drawn = await work(mine.s, spec.key, mine.s.draw({ sky: sky.day > 0.02 ? 'day' : 'night', sun: sky.sun ? sky.dir : null, lamps: [...spec.lamps.keys()] }));
    // Half of its light is in: the next one begins afresh.
    if (drawn === 'stale') { if (session === mine) drop(true); return true; }
    if (!drawn) return false;
    if (session !== mine || stopped) return false;
    const photo = await mine.s.print({ sky, lamps: spec.lamps, lit: spec.lit });
    if (!photo || stopped) return false;
    putWanted(spec, remember(spec.key, photo));
    // With stand-ins in it, it is good for now: the next visit takes a better one.
    if (!spec.draft && studio!.finer() === 'here') void keepPhoto(spec.key, photo);
    return true;
  }

  /** What is there already, at once; and no card goes on showing a room you are not in. */
  function swap() {
    for (const spec of todo()) {
      const url = ready.get(spec.key), was = roomIn.get(spec.name);
      if (url) put(spec, url); else if (was && was !== spec.roomId) blank(spec.name);
    }
  }

  /** You are in another room: the pictures of the last one go at once, also while it is still being worked out from where the new ones are taken, and where none are made any more. */
  function leaveRoom() {
    const at = asks();
    for (const name of at ? askedPhotos() : []) { const was = roomIn.get(name), r = was && photoRoom(name, { ...at!, size: '' }); if (r && r.roomId !== was) blank(name); }
  }

  async function run() {
    if (running) { again = true; return; }
    running = true;
    clearTimeout(keep);
    try {
      do {
        again = false;
        // Where the camera stands in each room, one at a time: the page never stops for all of them at once.
        if (unseen()) {
          for (let r = unseen(); r; r = unseen()) {
            const steps = roomViewSteps(r.layout, r.roomId, r.of);
            for (let done = false; !done;) {
              const asked = performance.now();
              await (house.walking ? wait(0) : idle());
              if (stopped) return;
              // Walking, a few milliseconds at a time; where every turn is a long wait (a slow machine that draws), as long as half of that wait.
              // On a page nothing moves: a whole room at once, so that pictures kept from the last visit are there at once.
              const t0 = performance.now(), most = house.walking ? Math.min(SPOT_MS, Math.max(STEP_MS, (t0 - asked) / 2)) : Infinity;
              while (!done && performance.now() - t0 < most) done = !!steps.next().done;
            }
          }
          swap();
        }
        // First what is there already: at once, however busy the person is.
        for (const spec of todo(false)) {
          const url = ready.get(spec.key);
          if (url) { putWanted(spec, url); continue; }
          const kept = await readPhoto(spec.key);
          if (stopped) return;
          if (kept) putWanted(spec, remember(spec.key, kept));
        }
        // A home brings in its surfaces and its furniture after its first picture: a new photograph waits for them.
        if (wantsStreet && todo().some((x) => !quickly(x))) studio!.street?.want();
        if (todo().length) while (studio!.finer() === 'coming') { drop(); await wait(250); if (stopped) return; }
        // Then one new one, the room at hand first; what is wanted may have changed by the time it is done.
        const next = todo();
        // In the same light the room's next one is only a sum of what is drawn already, so it comes along even from further down the page.
        const spec = next.find((x) => session?.id === sessionId(x) && (session?.sky === x.sky.key || inSight(x.name) === inSight(next[0]!.name))) ?? next[0];
        if (!spec) break;
        if (await make(spec)) misses = 0;
        else if (stopped || !studio!.able) break;
        else if (++misses >= GIVE_UP) stopped = true;
        again = true;
      } while (again && !stopped);
    } catch { stopped = true; } finally {
      running = false;
      if (stopped) { drop(); setMaking(false); } else { clearTimeout(keep); keep = setTimeout(drop, phone ? 2000 : KEEP_MS); void ahead(); }
    }
  }
  /** While the home rests: where the camera stands for the small pictures of each room, so that they need not wait for it when you walk in. */
  let looking = false;
  async function ahead() {
    if (looking || stopped || !open || studio!.weak) return;
    looking = true;
    try {
      const { layout } = store.get(), gone = () => stopped || document.visibilityState !== 'visible' || running || house.walking || store.get().layout !== layout;
      for (const v of nearViews(layout)) {
        if (viewKnown(layout, v)) continue;
        const steps = roomViewSteps(layout, v.roomId, v.of);
        for (let done = false; !done;) {
          await idle();
          if (gone()) return;
          if (!quiet()) { await wait(300); continue; }
          for (const t0 = performance.now(); !done && performance.now() - t0 < STEP_MS;) done = !!steps.next().done;
        }
      }
    } finally { looking = false; }
  }
  setMaking(true);
  let open = !after;
  const later = () => { if (!open) return; if (stopped || unseen()) leaveRoom(); else swap(); if (stopped) return; doubt = true; clearTimeout(soon); soon = setTimeout(() => void run(), 200); };

  let was: unknown[] = [];
  const stopStore = store.subscribe(() => {
    const s = store.get(), now = [s.home?.lights, s.layout, s.focusRoom, s.skyPref, s.timeOfDay, s.sky, s.status, s.pending, store.scenes, Math.floor((s.now ?? 0) / 60000)];
    if (now.every((v, i) => Object.is(v, was[i]))) return;
    was = now;
    if (askedPhotos().length) later();
  });
  const stopAsked = onAsked(later);
  // Signed out: the page is on its way out, so nothing is taken any more, and what is half done is neither shown nor kept.
  const stopForget = onForget(() => { stopped = true; setMaking(false); drop(); ready.forEach((u) => URL.revokeObjectURL(u)); ready.clear(); shows.clear(); roomIn.clear(); });
  const touch = (e: Event) => { lastTouch = performance.now(); if (e.type === 'pointerdown') held = true; else if (e.type === 'pointerup' || e.type === 'pointercancel') held = false; };
  const events = ['pointerdown', 'pointerup', 'pointercancel', 'wheel', 'keydown', 'touchmove', 'scroll'] as const;
  for (const e of events) window.addEventListener(e, touch, { capture: true, passive: true });
  const blur = () => { held = false; };
  window.addEventListener('blur', blur);
  if (after) void after.then(() => { open = true; later(); }); else later();
  return () => {
    stopped = true;
    setMaking(false);
    clearTimeout(soon); clearTimeout(keep);
    stopStore(); stopAsked(); stopForget();
    for (const e of events) window.removeEventListener(e, touch, { capture: true });
    window.removeEventListener('blur', blur);
    if (!running) drop();
    ready.forEach((u) => URL.revokeObjectURL(u));
    shows.forEach((_, name) => setPhoto(name, null));
  };
}

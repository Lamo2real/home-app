/**
 * The phone camera for the photo tour (docs/LAYOUT-IMPORT.md "Phone camera").
 *
 * On a computer, step 3 shows a QR code for `https://<site>/snap#<code>`. The code is in the fragment, so it
 * never reaches a server log. The phone sends it in the JSON body of four narrow calls; it can read this one
 * scan's shot list and small plan, upload room photos to it and say where it is. The computer polls the scan's
 * pairing, shows each photo as it arrives and starts the room reads itself.
 */
import qrcode from 'qrcode-generator';
import type { LayoutRoom, RoomArchetype, Wall } from '../../../shared/contract';
import { ProviderError, type Provider } from '../providers/types';
import { blobBytes } from './import-image';
import type { ApiCaller, UploadTicket } from './layoutImport';
import { detectPlatform, type UAData } from './install';
import type { RoomShots, Shot } from './shot-planner';
import { API_TIMEOUT_MS, PUT_TIMEOUT_MS, timed } from './timeout';

// ---------- what goes to the phone ----------

export type TourAt = { room: number; shot: number };
type SmallPlan = {
  rooms: { id: string; name: string; archetype: RoomArchetype; polygon: [number, number][] }[];
  walls: { a: [number, number]; b: [number, number]; thickness?: number }[];
};
type PhoneTourBody = { tour: RoomShots[]; plan: SmallPlan };

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const pt = (p: readonly number[]): [number, number] => [r3(p[0]!), r3(p[1]!)];

/**
 * Only what the phone needs: the shot list, and room outlines with names and wall lines for the small plan.
 * No lamps, furniture, lights, scenes or settings.
 */
export function phoneTourBody(
  layout: { rooms: readonly Pick<LayoutRoom, 'id' | 'name' | 'archetype' | 'polygon'>[]; walls: readonly Pick<Wall, 'a' | 'b' | 'thickness'>[] },
  tour: RoomShots[],
): PhoneTourBody {
  return {
    tour: tour.map((r) => ({
      roomId: r.roomId,
      shots: r.shots.map((s): Shot => ({ kind: s.kind, stand: pt(s.stand), look: pt(s.look), text: s.text })),
    })),
    plan: {
      rooms: layout.rooms.map((r) => ({ id: r.id, name: r.name, archetype: r.archetype, polygon: r.polygon.map(pt) })),
      walls: layout.walls.map((w) => ({ a: pt(w.a), b: pt(w.b), ...(w.thickness ? { thickness: r3(w.thickness) } : {}) })),
    },
  };
}

// ---------- the computer's side ----------

type PairingStatus = 'waiting' | 'connected' | 'done' | 'expired' | 'stopped';
type ArrivedPhoto = { room: number; shot: number; photoId: string; url: string };
export type PairingView = { status: PairingStatus; expiresAt: string; at: TourAt; done: boolean; photos: ArrivedPhoto[] };
type NewPairing = PairingView & { code: string };

export interface PairingApi {
  create(scanId: string, body: PhoneTourBody): Promise<NewPairing>;
  get(scanId: string): Promise<PairingView>;
  stop(scanId: string): Promise<void>;
}

const enc = encodeURIComponent;
const isCaller = (p: unknown): p is ApiCaller => typeof (p as ApiCaller | null)?.request === 'function';

export function createPairingApi(api: ApiCaller): PairingApi {
  return {
    create: async (scanId, body) =>
      (await api.request<{ pairing: NewPairing }>('POST', `/import/scans/${enc(scanId)}/pairing`, body)).pairing,
    get: async (scanId) => (await api.request<{ pairing: PairingView }>('GET', `/import/scans/${enc(scanId)}/pairing`)).pairing,
    async stop(scanId) { await api.request('DELETE', `/import/scans/${enc(scanId)}/pairing`); },
  };
}

/** Null in the demo (no backend, so no phone either). */
export function pairingApiFor(provider: Provider): PairingApi | null {
  if (provider.kind === 'demo' || !isCaller(provider)) return null;
  return createPairingApi(provider);
}

/** What the QR code says: the phone page, the code after the `#`. */
export const snapUrl = (origin: string, code: string) => `${origin}/snap#${code}`;

/**
 * True on a computer: show the QR code first. Phones and tablets (a camera in hand) go straight to the tour.
 */
export function wantsPhone(env: { coarsePointer: boolean; ua: string; uaData?: UAData | null; maxTouchPoints?: number }): boolean {
  const os = detectPlatform(env.ua, env.uaData, env.maxTouchPoints ?? 0).os;
  if (os === 'iphone' || os === 'ipad' || os === 'android') return false;
  return !env.coarsePointer;
}

export function browserWantsPhone(): boolean {
  if (typeof window === 'undefined') return false;
  return wantsPhone({
    coarsePointer: window.matchMedia?.('(pointer: coarse)').matches ?? false,
    ua: navigator.userAgent,
    uaData: (navigator as Navigator & { userAgentData?: UAData }).userAgentData ?? null,
    maxTouchPoints: navigator.maxTouchPoints,
  });
}

/**
 * Rooms whose photos are final, so their read can start: every room the phone has moved past, and all of them
 * once it is done (or `all`, when the owner presses Continue). Rooms in `started` are left out.
 */
export function roomsToRead(view: Pick<PairingView, 'at' | 'done' | 'photos'>, tour: RoomShots[], started: ReadonlySet<number>, all = false): { index: number; roomId: string; photoIds: string[]; byShot: (string | undefined)[] }[] {
  const out: { index: number; roomId: string; photoIds: string[]; byShot: (string | undefined)[] }[] = [];
  tour.forEach((r, i) => {
    if (started.has(i) || !(all || view.done || i < view.at.room)) return;
    const mine = view.photos.filter((p) => p.room === i).sort((a, b) => a.shot - b.shot);
    // `byShot[s]`: the photo of shot `s` (the room's kept set keeps each photo's shot words).
    const byShot: (string | undefined)[] = [];
    for (const p of mine) byShot[p.shot] = p.photoId;
    out.push({ index: i, roomId: r.roomId, photoIds: mine.map((p) => p.photoId), byShot });
  });
  return out;
}

/** "Living room · room 1 of 2 · photo 2 of 5", from where the phone is (an added photo counts on the end). */
export function phoneProgress(view: Pick<PairingView, 'at'>, tour: RoomShots[], name: (roomId: string) => string): string {
  const room = tour[view.at.room];
  if (!room) return '';
  // Past the planned shots: the phone is on a photo the owner added.
  const count = Math.max(room.shots.length, view.at.shot + 1);
  return `${name(room.roomId)} · room ${view.at.room + 1} of ${tour.length} · photo ${view.at.shot + 1} of ${count}`;
}

// ---------- the QR code (drawn here: no outside service) ----------

/** The dark modules of a QR code for `text`, as one SVG path in module units, and its size in modules. */
export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!qr.isDark(y, x)) continue;
      let run = 1;
      while (x + run < n && qr.isDark(y, x + run)) run++;
      d += `M${x} ${y}h${run}v1h${-run}z`;
      x += run - 1;
    }
  }
  return { size: n, d };
}

// ---------- the phone's side ----------

export type SnapSession = {
  tour: RoomShots[];
  plan: SmallPlan;
  at: TourAt;
  done: boolean;
  taken: TourAt[];
  expiresAt: string;
  /** `maxPhotosPerRoom` (v1.8): photos of one room the phone may send, added ones included (150). */
  limits: { maxUploadBytes: number; maxSide: number; maxPhotosPerRoom?: number };
};

interface SnapApi {
  session(): Promise<SnapSession>;
  /** Re-encoded JPEG in, photo id out: asks for the upload link, PUTs the bytes, says it finished. */
  sendPhoto(blob: Blob, at: TourAt): Promise<string>;
  move(at: TourAt, done?: boolean): Promise<void>;
}

/** Waits before trying again after API Gateway's own "too many requests" (its throttle is shared by everyone). */
const BUSY_WAITS_MS = [1000, 2000, 4000];

/** The phone's client: the code goes in every body, never in a URL or a header. No sign-in. */
export function createSnapApi(
  apiBase: string, code: string, f: typeof fetch = (...a) => fetch(...a),
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): SnapApi {
  async function post<T>(route: string, body: Record<string, unknown> = {}): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await postOnce<T>(route, body);
      } catch (e) {
        // Only API Gateway's throttle (no error code of ours) is tried again; our own 429s are final.
        if (!(e instanceof ProviderError && e.code === 'busy') || i >= BUSY_WAITS_MS.length) throw e;
        await wait(BUSY_WAITS_MS[i]!);
      }
    }
  }
  // Every call has a time limit: a phone back from another app must not wait for ever (src/lib/timeout.ts).
  const postOnce = <T>(route: string, body: Record<string, unknown>) => timed(API_TIMEOUT_MS, (signal) => postNow<T>(route, body, signal));
  async function postNow<T>(route: string, body: Record<string, unknown>, signal: AbortSignal): Promise<T> {
    let res: Response;
    try {
      res = await f(`${apiBase}/snap/${route}`, {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, code }),
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw new ProviderError('network', 'No connection. Check your internet and try again.');
    }
    const data = (await res.json().catch(() => null)) as { error?: { code: string; message: string } } | null;
    if (!res.ok && res.status === 429 && !data?.error?.code) throw new ProviderError('busy', BUSY_TEXT, 429);
    if (!res.ok) throw new ProviderError(data?.error?.code ?? 'http', data?.error?.message ?? 'Something went wrong. Try again.', res.status);
    return data as T;
  }
  return {
    session: () => post<SnapSession>('session'),
    async sendPhoto(blob, at) {
      const { upload } = await post<{ upload: UploadTicket }>('uploads', { bytes: blob.size });
      const bytes = await blobBytes(blob);
      const res = await timed(PUT_TIMEOUT_MS, async (signal) => {
        try {
          // Bytes, not a Blob: the exact size is part of the signature.
          return await f(upload.url, { method: 'PUT', headers: upload.headers, body: bytes as BodyInit, signal });
        } catch {
          throw new ProviderError('network', 'No connection. Check your internet and try again.');
        }
      });
      if (!res.ok) throw new ProviderError('upload_failed', 'The photo did not upload. Try again.', res.status);
      await post('photos', { photoId: upload.photoId, room: at.room, shot: at.shot });
      return upload.photoId;
    },
    async move(at, done = false) { await post('progress', { room: at.room, shot: at.shot, done }); },
  };
}

export const SNAP_KEY = 'lumen.snap';

/**
 * The code from `/snap#<code>`, kept for this tab only (so a reload still works) and taken off the address bar.
 */
export function takeSnapCode(loc: Pick<Location, 'hash'>, storage: Pick<Storage, 'getItem' | 'setItem'>, clear: () => void): string | null {
  const fromHash = loc.hash.replace(/^#/, '');
  if (CODE.test(fromHash)) {
    try { storage.setItem(SNAP_KEY, fromHash); } catch { /* storage full or off: this load still works */ }
    clear();
    return fromHash;
  }
  let kept: string | null = null;
  try { kept = storage.getItem(SNAP_KEY); } catch { /* storage off */ }
  return kept && CODE.test(kept) ? kept : null;
}

const CODE = /^[A-Za-z0-9_-]{22}$/;

/** Text for a code that has stopped working (stopped on the computer, or too old). */
export const CODE_GONE_TEXT = 'This code has run out. On your computer, tap Show a new code and scan it again.';

const BUSY_TEXT = 'Too many people are sending right now. Wait a moment and try again.';

/** One plain sentence for a phone-camera error. */
export function snapErrorText(e: unknown): string {
  switch ((e as { code?: string } | null)?.code) {
    case 'no_pairing':
    case 'pairing_expired': return CODE_GONE_TEXT;
    case 'timeout': return 'That took too long. Check your internet and try again.';
    case 'pairing_busy': return 'That is a lot of tries. Scan the new code on your computer.';
    case 'photo_limit': return 'That is all the photos one scan can take.';
    case 'not_jpeg': return 'That photo could not be used. Take it again.';
    case 'network': return 'No connection. Check your internet and try again.';
    case 'busy': return BUSY_TEXT;
    default: {
      if ((e as { status?: number } | null)?.status === 429) return BUSY_TEXT;
      const msg = (e as { message?: string } | null)?.message;
      return msg && msg.length < 160 ? msg : 'Something went wrong. Try again.';
    }
  }
}

/** True when the phone cannot go on with this code at all (a new code from the computer is needed). */
export const codeIsGone = (e: unknown) => ['no_pairing', 'pairing_expired', 'pairing_busy'].includes((e as { code?: string } | null)?.code ?? '');

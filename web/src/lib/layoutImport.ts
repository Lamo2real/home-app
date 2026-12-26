/**
 * The layout-import API client (docs/LAYOUT-IMPORT.md "## API"). Everything the import screens send
 * to or read from the backend goes through here, so the screens never build a URL themselves.
 *
 * All AI lengths are centimetres; plan coordinates are `[x, z]` from the top-left of the plan image.
 * The merge into the layout (metres) lives in ./import-merge.ts. Room photos (kept per room, read again, Lumen's
 * "take these photos" asks and its wall checks) are docs/ROOM-PHOTOS.md, CONTRACT.md v1.9; the views out of the
 * windows are docs/WINDOW-VIEWS.md, CONTRACT.md v1.12.
 */
import type { AllWindowViews, FixtureKind, RoomArchetype, WindowViewAngle, WindowViews, WindowViewTime } from '../../../shared/contract';
import { errorCode, hasCode, NETWORK_TEXT, networkError, ProviderError, shortMessage, type Provider } from '../providers/types';
import { blobBytes } from './import-image';
import { readItem, writeItem } from './storage';
import { API_TIMEOUT_MS, PUT_TIMEOUT_MS, timed, TIMEOUT_TEXT } from './timeout';

// ---------- types (mirroring the API section) ----------

type ImportLimits = {
  /** AI reads (plan reads + room reads) per UTC day. Creating a scan is free; a read that fails before any model call gives its slot back. */
  aiReadsPerDay: number;
  planReadsPerScan: number;
  roomReadsPerScan: number;
  photosPerScan: number;
  plansPerScan: number;
  photosPerRoomRead: number;
  maxUploadBytes: number;
  /** v1.9: kept photos of one room (150 since v1.14). Absent from an older API. */
  photosPerRoom?: number;
  /** v1.9: reads of one room a UTC day (6). */
  readsPerRoomPerDay?: number;
};

type Underlay = { url: string; expiresAt?: string; widthPx: number; heightPx: number; cmPerPx: number; updatedAt?: string };

export type ImportInfo = {
  /** False while Amazon Bedrock says the Claude models are not switched on for this AWS account. */
  aiConnected: boolean;
  limits: ImportLimits;
  /** AI reads holding a slot today (UTC). */
  aiReadsToday: number;
  /** When today's AI reads start again: the next UTC midnight. */
  aiReadsResetAt?: string;
  costHint: string;
  /** "About $1–5 a room read", for the room photos page's Read button (docs/ROOM-PHOTOS.md "Types and client"). */
  roomReadCostHint?: string;
  underlay: Underlay | null;
};

type Usage = { inputTokens: number; outputTokens: number; calls: number };
export type Scan = { id: string; createdAt: string; planReads: number; roomReads: number; photos: number; plans: number; usage: Usage };

export type UploadKind = 'plan' | 'photo';
export type UploadTicket = { photoId: string; kind: UploadKind; method: 'PUT'; url: string; headers: Record<string, string>; expiresAt?: string };

export type Flag = { path: string; code: 'clamped' | 'dropped' | 'outside' | string; message: string };

/** `atCm`: distance along the wall from end `a` to where the opening starts (not its centre). */
type ProposedOpening = { kind: 'door' | 'window'; atCm: number; widthCm: number; sillCm?: number; headCm?: number };
/** `thicknessDefault`: the plan did not show the thickness, so `thicknessCm` is Lumen's default (25 cm outer, 10 cm inner), not a measurement: a rescale keeps it. */
type ProposedWall = { id: string; a: [number, number]; b: [number, number]; outer?: boolean; thicknessCm?: number; thicknessDefault?: boolean; openings?: ProposedOpening[] };
type ProposedRoom = { id: string; name: string; archetype: RoomArchetype; polygon: [number, number][] };

/**
 * Where the plan's scale came from (docs/LAYOUT-IMPORT.md "Scale from the plan"). `none`: nothing on the plan
 * gave a reliable scale, `cmPerPx` is only a first guess, and the owner draws the scale line.
 */
type ScaleSource = 'dimensions' | 'stated' | 'owner' | 'none';
/** A printed dimension Lumen read: its text, its length in cm, and the ends of its line in pixels of the uploaded image. */
type ScaleExample = { text: string; cm: number; a: [number, number]; b: [number, number] };
export type PlanScale = {
  source: ScaleSource;
  cmPerPx: number;
  /** 0 to 1. */
  confidence: number;
  /** How many printed dimensions agreed, out of how many were read. */
  agreeing: number;
  readings: number;
  /** A printed scale like "1:100", or null. */
  stated: string | null;
  example: ScaleExample | null;
};
/** A PDF page's (or an SVG's) size on paper, in millimetres: with a printed 1:100 it gives the scale. */
export type PageMm = { widthMm: number; heightMm: number };

export type PlanResult = {
  kind: 'plan';
  units: 'cm';
  image: { widthPx: number; heightPx: number };
  cmPerPx: number;
  /** Missing on results from before the scale was read from the plan: those always used the owner's line. */
  scale?: PlanScale;
  walls: ProposedWall[];
  rooms: ProposedRoom[];
  flags: Flag[];
  notes?: string;
};

export type Material = 'wood' | 'fabric' | 'leather' | 'metal' | 'glass' | 'stone' | 'plastic' | 'ceramic';

export type ProposedFurniture = {
  id: string;
  kind: string;
  /** [width (x), height (y), depth (z)] before rotation. */
  sizeCm: [number, number, number];
  /** [x, y, z]: plan x/z, y the underside above the floor. */
  position: [number, number, number];
  rotation?: number;
  color?: string | null;
  material?: Material | null;
  confidence?: number;
};

export type ProposedLamp = {
  id: string;
  kind: FixtureKind;
  position: [number, number, number];
  rotation?: number;
  tilt?: number;
  lengthCm?: number;
  arms?: number;
  heads?: number;
  confidence?: number;
};

// ---------- v1.9: room photos (docs/ROOM-PHOTOS.md "HTTP API") ----------

export type RoomShotKind = 'doorway' | 'corner' | 'closeup' | 'wall' | 'ceiling' | 'extra';
export type RoomShotInfo = {
  kind: RoomShotKind;
  /** Metres on the plan, where the owner stood. */
  stand: [number, number] | null;
  /** Metres on the plan, what the camera pointed at. */
  look: [number, number] | null;
  /** 1..200 chars: the words the tour showed. */
  text: string;
};
export type RoomPhotoSource = 'tour' | 'added' | 'missing';
export type RoomPhoto = {
  /** Slot id k_<16 hex>, stable when the photo is replaced. */
  id: string;
  url: string;
  thumbUrl: string;
  widthPx: number; heightPx: number; bytes: number;
  takenAt: string;
  replacedAt: string | null;
  source: RoomPhotoSource;
  shot: RoomShotInfo | null;
  /** The "take this photo" text it answers (source 'missing'). */
  ask: string | null;
};
export type RoomMissingKind = 'wall' | 'corner' | 'closeup' | 'ceiling' | 'floor' | 'window' | 'door' | 'object';
export type RoomMissingPhoto = {
  id: string;
  text: string;
  kind: RoomMissingKind;
  /** 0-based outline wall (wall i runs from corner i to corner i + 1), or null. */
  wall: number | null;
  corner: number | null;
};
export type RoomLastRead = {
  jobId: string; at: string;
  status: 'done' | 'failed';
  confidence: number | null;
  missing: RoomMissingPhoto[];
  photosRead: number;
};
export type RoomPhotos = {
  roomId: string;
  photos: RoomPhoto[];
  expiresAt: string;
  lastRead: RoomLastRead | null;
  reading: { jobId: string } | null;
  readsToday: number;
  limits: { photosPerRoom: number; photosPerRead: number; readsPerRoomPerDay: number };
};
export type KeepPhoto = {
  /** p_<16 hex>, uploaded to the scan as kind 'photo'. */
  photoId: string;
  shot: RoomShotInfo | null;
  source: RoomPhotoSource;
  /** 1..160 chars when source is 'missing'. */
  ask: string | null;
};
export type RoomOpeningIn = { wall: number; kind: 'door' | 'window'; centerCm: number; widthCm: number };
export type RoomReadBody = {
  room: { id: string; name: string; archetype: RoomArchetype; polygon: [number, number][] };
  ceilingCm?: number;
  openings: RoomOpeningIn[];
  scanId: string | null;
  slotIds: string[] | null;
};
type CheckStatus = 'matches' | 'different' | 'not_seen';
export type RoomWallCheck = {
  wall: number; planCm: number; status: CheckStatus;
  seenCm: number | null; suggestCm: number | null; confidence: number; reason: string;
};
export type RoomCornerCheck = {
  corner: number; planDeg: number; status: CheckStatus;
  seenDeg: number | null; suggestDeg: number | null; confidence: number;
};
export type RoomFeature = {
  id: string;
  wall: number; kind: 'door' | 'window' | 'niche';
  /** From the wall's first corner along the wall to the middle. */
  centerCm: number;
  widthCm: number; sillCm: number | null; headCm: number | null;
  /** Index into the read's openings it corrects, or null (the plan lacks it). */
  planOpening: number | null;
  confidence: number;
};
export type RoomCheck = {
  confidence: number | null;
  missing: RoomMissingPhoto[];
  walls: RoomWallCheck[];
  corners: RoomCornerCheck[];
  features: RoomFeature[];
};

export type RoomResult = {
  kind: 'room';
  units: 'cm';
  roomId: string;
  furniture: ProposedFurniture[];
  lamps: ProposedLamp[];
  flags: Flag[];
  notes?: string;
  /** v1.9: what Lumen still needs and how the walls compare. Absent on older results: nothing to check. */
  check?: RoomCheck;
};

type JobStatus = 'queued' | 'running' | 'done' | 'failed';
export type Job<R = PlanResult | RoomResult> = {
  id: string;
  scanId: string | null;
  roomId?: string | null;
  type: 'plan' | 'room';
  status: JobStatus;
  model?: string;
  attempts?: number;
  usage?: Usage;
  result: R | null;
  error: { code: string; message: string } | null;
};

export type RoomReadRequest = {
  room: { id: string; name: string; archetype: RoomArchetype; polygon: [number, number][] };
  ceilingCm?: number;
  photoIds: string[];
};

// ---------- the client ----------

/** What the import screens need from the backend. Null client: the demo, where there is no backend. */
export interface ImportApi {
  info(): Promise<ImportInfo>;
  createScan(): Promise<Scan>;
  uploadUrls(scanId: string, files: { kind: UploadKind; bytes: number }[]): Promise<UploadTicket[]>;
  /** PUTs the bytes straight to S3 with exactly the ticket's headers. */
  upload(ticket: UploadTicket, body: Blob): Promise<void>;
  /** Without `scale`, the API reads the scale from the plan itself (and `page`, for a PDF's printed 1:100). */
  planRead(scanId: string, photoId: string, opts?: { scale?: { pxLength: number; cm: number }; page?: PageMm }): Promise<Job<PlanResult>>;
  roomRead(scanId: string, req: RoomReadRequest): Promise<Job<RoomResult>>;
  job<R extends PlanResult | RoomResult>(jobId: string): Promise<Job<R>>;
  deletePhotos(scanId: string, includePlan?: boolean): Promise<void>;
  keepUnderlay(scanId: string, photoId: string, cmPerPx: number): Promise<Underlay>;
  deleteUnderlay(): Promise<void>;
  // v1.9: the photos each room keeps (docs/ROOM-PHOTOS.md).
  roomPhotos(roomId: string): Promise<RoomPhotos>;
  /** The whole set, from a tour: these photos take the place of the old ones. */
  setRoomPhotos(roomId: string, scanId: string, photos: KeepPhoto[]): Promise<RoomPhotos>;
  /** Added at the end; a photo already kept is skipped. */
  addRoomPhotos(roomId: string, scanId: string, photos: KeepPhoto[]): Promise<RoomPhotos>;
  replaceRoomPhoto(roomId: string, slotId: string, scanId: string, photoId: string): Promise<RoomPhotos>;
  deleteRoomPhoto(roomId: string, slotId: string): Promise<RoomPhotos>;
  deleteAllRoomPhotos(roomId: string): Promise<number>;
  readRoom(roomId: string, body: RoomReadBody): Promise<Job<RoomResult>>;
  // v1.12: the views out of the windows (docs/WINDOW-VIEWS.md).
  windowViews(): Promise<AllWindowViews>;
  /** An uploaded scan photo becomes the window's view for this time and angle (in place of the one there). */
  keepWindowView(windowId: string, time: WindowViewTime, angle: WindowViewAngle, scanId: string, photoId: string): Promise<WindowViews>;
  deleteWindowView(windowId: string, time: WindowViewTime, angle: WindowViewAngle): Promise<WindowViews>;
  deleteWindowViews(windowId: string): Promise<number>;
}

/** What a provider must offer for the import client: an authenticated JSON call to `/api/*`. */
export type ApiCaller = { request<T>(method: string, path: string, body?: unknown, opts?: { signal?: AbortSignal }): Promise<T> };

const isCaller = (p: unknown): p is ApiCaller => typeof (p as ApiCaller | null)?.request === 'function';

/** The import client for this provider, or null when there is no backend (the demo). */
export function importApiFor(provider: Provider): ImportApi | null {
  if (provider.kind === 'demo' || !isCaller(provider)) return null;
  return createImportApi(provider);
}

const enc = encodeURIComponent;

export function createImportApi(api: ApiCaller, put: typeof fetch = (...a) => fetch(...a)): ImportApi {
  return {
    info: () => api.request<ImportInfo>('GET', '/import'),
    createScan: async () => (await api.request<{ scan: Scan }>('POST', '/import/scans', {})).scan,
    // The upload link and the bytes have time limits (src/lib/timeout.ts): a page back from the background
    // must not wait for ever.
    uploadUrls: async (scanId, files) => (await timed(API_TIMEOUT_MS, (signal) =>
      api.request<{ uploads: UploadTicket[] }>('POST', `/import/scans/${enc(scanId)}/uploads`, { files }, { signal }))).uploads,
    upload: (ticket, body) => putTicket(put, ticket, body, 'The picture did not upload. Try again.'),
    planRead: async (scanId, photoId, opts = {}) =>
      (await api.request<{ job: Job<PlanResult> }>('POST', `/import/scans/${enc(scanId)}/plan-read`, {
        photoId, ...(opts.scale ? { scale: opts.scale } : {}), ...(opts.page ? { page: opts.page } : {}),
      })).job,
    roomRead: async (scanId, req) =>
      (await api.request<{ job: Job<RoomResult> }>('POST', `/import/scans/${enc(scanId)}/room-read`, req)).job,
    async job<R extends PlanResult | RoomResult>(jobId: string) {
      const job = (await api.request<{ job?: Job<R> } | null>('GET', `/import/jobs/${enc(jobId)}`))?.job;
      // A 200 that is not our API's (a hotel's Wi-Fi sign-in page) says nothing about the read.
      if (!job?.status) throw new ProviderError('bad_answer', 'Lumen isn’t answering right now. Try again in a moment.');
      return job;
    },
    async deletePhotos(scanId, includePlan = false) {
      await api.request('DELETE', `/import/scans/${enc(scanId)}/photos${includePlan ? '?includePlan=true' : ''}`);
    },
    keepUnderlay: async (scanId, photoId, cmPerPx) =>
      (await api.request<{ underlay: Underlay }>('PUT', '/import/underlay', { scanId, photoId, cmPerPx })).underlay,
    async deleteUnderlay() { await api.request('DELETE', '/import/underlay'); },
    roomPhotos: (roomId) => api.request<RoomPhotos>('GET', `/import/rooms/${enc(roomId)}/photos`),
    setRoomPhotos: (roomId, scanId, photos) => api.request<RoomPhotos>('PUT', `/import/rooms/${enc(roomId)}/photos`, { scanId, photos }),
    addRoomPhotos: (roomId, scanId, photos) => api.request<RoomPhotos>('POST', `/import/rooms/${enc(roomId)}/photos`, { scanId, photos }),
    replaceRoomPhoto: (roomId, slotId, scanId, photoId) =>
      api.request<RoomPhotos>('PUT', `/import/rooms/${enc(roomId)}/photos/${enc(slotId)}`, { scanId, photoId }),
    deleteRoomPhoto: (roomId, slotId) => api.request<RoomPhotos>('DELETE', `/import/rooms/${enc(roomId)}/photos/${enc(slotId)}`),
    deleteAllRoomPhotos: async (roomId) => (await api.request<{ deleted: number }>('DELETE', `/import/rooms/${enc(roomId)}/photos`)).deleted,
    readRoom: async (roomId, body) => (await api.request<{ job: Job<RoomResult> }>('POST', `/import/rooms/${enc(roomId)}/read`, body)).job,
    windowViews: () => api.request<AllWindowViews>('GET', '/import/windows'),
    keepWindowView: (windowId, time, angle, scanId, photoId) =>
      api.request<WindowViews>('PUT', `/import/windows/${enc(windowId)}/views/${time}/${angle}`, { scanId, photoId }),
    deleteWindowView: (windowId, time, angle) => api.request<WindowViews>('DELETE', `/import/windows/${enc(windowId)}/views/${time}/${angle}`),
    deleteWindowViews: async (windowId) => (await api.request<{ deleted: number }>('DELETE', `/import/windows/${enc(windowId)}/views`)).deleted,
  };
}

/**
 * Sends one picture to its presigned upload link, with a time limit. Sent as bytes, not a Blob: the size is part
 * of the signature, and every engine sends bytes as they are. `failText` is said when the store turns it down.
 */
export async function putTicket(put: typeof fetch, ticket: Pick<UploadTicket, 'url' | 'method' | 'headers'>, blob: Blob, failText: string): Promise<void> {
  const bytes = await blobBytes(blob);
  const res = await timed(PUT_TIMEOUT_MS, async (signal) => {
    try {
      return await put(ticket.url, { method: ticket.method ?? 'PUT', headers: ticket.headers, body: bytes as BodyInit, signal });
    } catch {
      throw networkError();
    }
  });
  if (!res.ok) throw new ProviderError('upload_failed', failText, res.status);
}

// ---------- helpers the screens share ----------

/**
 * How long the page waits for a read: past the API's `JOB_STALE_SECONDS` (660 s, after which it fails the job as
 * `worker_timeout` itself), so a slow read that the 600 s worker still finishes is never given up on
 * (docs/LAYOUT-IMPORT.md "Cost guards").
 */
export const JOB_WAIT_MS = 12 * 60_000;

/** A check that got no real answer about the job: no internet, too slow, too busy, or the server in trouble. */
function isPassing(e: unknown): boolean {
  const status = e instanceof ProviderError ? e.status : 0;
  return ['network', 'timeout', 'auth_unavailable', 'bad_answer'].includes(errorCode(e) ?? '') || status === 429 || status >= 500;
}

/**
 * Polls a job every `everyMs` until it is done or failed. A lost check is tried again until the time limit; only a real
 * answer (`no_job`, `signed_out`) ends the wait. Stops early (throws `cancelled`) when `signal` aborts.
 */
export async function waitForJob<R extends PlanResult | RoomResult>(
  api: ImportApi, job: Job<R>, opts: { everyMs?: number; signal?: AbortSignal; onUpdate?: (j: Job<R>) => void; timeoutMs?: number } = {},
): Promise<Job<R>> {
  const every = opts.everyMs ?? 2000;
  const deadline = Date.now() + (opts.timeoutMs ?? JOB_WAIT_MS);
  let cur = job;
  while (cur.status !== 'done' && cur.status !== 'failed') {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, every);
      opts.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new ProviderError('cancelled', 'Stopped.')); }, { once: true });
    });
    if (opts.signal?.aborted) throw new ProviderError('cancelled', 'Stopped.');
    if (Date.now() > deadline) throw new ProviderError('timeout', TIMEOUT_TEXT);
    try {
      cur = await timed(API_TIMEOUT_MS, () => api.job<R>(cur.id));
    } catch (e) {
      if (!isPassing(e)) throw e;
      continue; // the read goes on without us, and it is paid for: ask again
    }
    if (opts.signal?.aborted) throw new ProviderError('cancelled', 'Stopped.');
    opts.onUpdate?.(cur);
  }
  return cur;
}

/** The next UTC midnight, when the day's AI reads start again. */
export function nextUtcMidnight(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** "01:00": when the AI reads start again, in this device's time. */
export function resetTimeText(resetAt?: string | null, now: Date = new Date()): string {
  const at = resetAt ? new Date(resetAt) : null;
  const when = at && !Number.isNaN(at.getTime()) && at.getTime() > now.getTime() ? at : nextUtcMidnight(now);
  return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(when);
}

/** The sentence when today's AI reads are used up. */
export const outOfReadsText = (resetAt?: string | null, now?: Date) => `You've used today's AI reads. More at ${resetTimeText(resetAt, now)}.`;

/** True when the overview says today's AI reads are used up. */
export const outOfReads = (info: ImportInfo | null) => !!info && info.aiReadsToday >= info.limits.aiReadsPerDay;

/** The most kept photos of one room, and in one read, when the API has not said (docs/ROOM-PHOTOS.md). */
export const PHOTOS_PER_ROOM = 150;
/** The most reads of one room a day, when the API has not said. */
export const READS_PER_ROOM_PER_DAY = 6;
/** The most reads of one plan picture in a scan (the API's planReadsPerScan). */
const PLAN_READS_PER_SCAN = 3;
/** Said while a read of the room is running. */
export const ROOM_BUSY_TEXT = 'Lumen is reading this room now. Wait for it to finish.';
/** Said when a room has no kept photos to read. */
export const NO_PHOTOS_TEXT = 'This room has no photos yet. Take some first.';

/**
 * One plain sentence for an import error code (the API's own message is used when it has one). Codes that end a
 * read (a job's `error.code`) say why, so the owner is not left guessing. A read that fails never counts toward the
 * day's AI reads.
 */
export function importErrorText(e: unknown, opts: { resetAt?: string | null } = {}): string {
  // The API's sentence, when it sent a usable one (one code can mean more than one thing, like room_busy).
  const said = (fallback: string) => shortMessage(e, fallback);
  switch (errorCode(e)) {
    case 'ai_not_connected': return "The AI isn't switched on in AWS yet. You can still trace your plan by hand.";
    case 'daily_limit': return outOfReadsText(opts.resetAt);
    case 'room_read_limit': return 'Lumen has looked at enough rooms for this scan. Add the rest in the Plan.';
    case 'plan_read_limit': return `Lumen has read this plan ${PLAN_READS_PER_SCAN} times already. Try again to start fresh.`;
    case 'plan_limit': return 'That is all the plan pictures one scan can take. Try again to start fresh.';
    case 'photo_limit': return 'That is all the photos one scan can take.';
    case 'too_large': return 'That picture is too big. Try a smaller one.';
    // Room photos (docs/ROOM-PHOTOS.md).
    case 'room_photo_limit': return `This room has ${PHOTOS_PER_ROOM} photos. Delete some first.`;
    case 'room_busy': return said(ROOM_BUSY_TEXT);
    case 'no_photos': return NO_PHOTOS_TEXT;
    case 'room_daily_limit': return `Lumen has read this room ${READS_PER_ROOM_PER_DAY} times today. Try again tomorrow.`;
    case 'not_jpeg': return 'That photo could not be used. Take it again.';
    case 'window_busy': return 'Someone else is changing these photos. Try again.';
    // Why a read failed (the job's error code).
    case 'ai_unreadable': return 'Lumen could not read that. Try a clearer picture.';
    case 'ai_timeout': return 'The AI took too long to answer. Try again.';
    case 'ai_busy': return 'The AI is busy right now. Try again in a minute.';
    case 'ai_unavailable': return 'Lumen could not reach the AI. Try again in a minute.';
    case 'no_photo': return said('A picture did not finish uploading. Add it again.');
    case 'bad_photo': return 'A picture could not be opened. Add it again.';
    case 'worker_unavailable': return 'Lumen could not start reading. Try again.';
    case 'worker_timeout': return 'Reading stopped before it finished. Try again.';
    case 'internal_error': return 'Something went wrong while reading. Try again.';
    case 'timeout': return TIMEOUT_TEXT;
    case 'network': return NETWORK_TEXT;
    default: return said('Something went wrong. Try again.');
  }
}

// ---------- the scan this tab uses ----------

/** Where this tab keeps its scan id, so retries and coming back to the page reuse one scan (docs/LAYOUT-IMPORT.md). */
export const SCAN_KEY = 'lumen.import.scan';
const SCAN_ID = /^s_[A-Za-z0-9]{1,32}$/;

function storedScan(): string | null {
  const v = readItem(SCAN_KEY, 'session');
  return v && SCAN_ID.test(v) ? v : null;
}

/** Private mode: the scan lives as long as the page. */
const storeScan = (id: string | null) => writeItem(SCAN_KEY, id || null, 'session');

/** True for the API's "that scan is gone" (expired after 30 days, or never existed). */
export const isNoScan = (e: unknown) => hasCode(e, 'no_scan');

/**
 * One scan per tab, reused across retries and page visits. A new one is made only when there is none yet, or
 * after `forget()`: the API said the scan is gone, one of its per-scan caps is reached, or a flow reached its end.
 */
export function scanKeeper(api: Pick<ImportApi, 'createScan'>) {
  let current: string | null = storedScan();
  let creating: Promise<string> | null = null;
  return {
    get: (): Promise<string> => {
      if (current) return Promise.resolve(current);
      creating ??= api.createScan().then((scan) => {
        current = scan.id;
        storeScan(scan.id);
        return scan.id;
      }).finally(() => { creating = null; });
      return creating;
    },
    peek: () => current,
    /** Forget `id` (only if it is still the current scan): the next `get()` makes a new one. */
    forget(id?: string | null) {
      if (id && id !== current) return;
      current = null;
      storeScan(null);
    },
  };
}

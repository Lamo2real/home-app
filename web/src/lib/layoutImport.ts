/**
 * The layout-import API client (docs/LAYOUT-IMPORT.md "## API"). Everything the import screens send
 * to or read from the backend goes through here, so the screens never build a URL themselves.
 *
 * All AI lengths are centimetres; plan coordinates are `[x, z]` from the top-left of the plan image.
 * The merge into the layout (metres) lives in ./import-merge.ts.
 */
import type { FixtureKind, RoomArchetype } from '../../../shared/contract';
import { ProviderError, type Provider } from '../providers/types';
import { blobBytes } from './import-image';

// ---------- types (mirroring the API section) ----------

export type ImportLimits = {
  scansPerDay: number;
  planReadsPerScan: number;
  roomReadsPerScan: number;
  photosPerScan: number;
  plansPerScan: number;
  photosPerRoomRead: number;
  maxUploadBytes: number;
};

export type Underlay = { url: string; expiresAt?: string; widthPx: number; heightPx: number; cmPerPx: number; updatedAt?: string };

export type ImportInfo = {
  /** False while Amazon Bedrock says the Claude models are not switched on for this AWS account. */
  aiConnected: boolean;
  limits: ImportLimits;
  scansToday: number;
  costHint: string;
  underlay: Underlay | null;
};

export type Usage = { inputTokens: number; outputTokens: number; calls: number };
export type Scan = { id: string; createdAt: string; planReads: number; roomReads: number; photos: number; plans: number; usage: Usage };

export type UploadKind = 'plan' | 'photo';
export type UploadTicket = { photoId: string; kind: UploadKind; method: 'PUT'; url: string; headers: Record<string, string>; expiresAt?: string };

export type Flag = { path: string; code: 'clamped' | 'dropped' | 'outside' | string; message: string };

/** `atCm`: distance along the wall from end `a` to where the opening starts (not its centre). */
export type ProposedOpening = { kind: 'door' | 'window'; atCm: number; widthCm: number; sillCm?: number; headCm?: number };
/** `thicknessDefault`: the plan did not show the thickness, so `thicknessCm` is Lumen's default (25 cm outer, 10 cm inner), not a measurement: a rescale keeps it. */
export type ProposedWall = { id: string; a: [number, number]; b: [number, number]; outer?: boolean; thicknessCm?: number; thicknessDefault?: boolean; openings?: ProposedOpening[] };
export type ProposedRoom = { id: string; name: string; archetype: RoomArchetype; polygon: [number, number][] };

/**
 * Where the plan's scale came from (docs/LAYOUT-IMPORT.md "Scale from the plan"). `none`: nothing on the plan
 * gave a reliable scale, `cmPerPx` is only a first guess, and the owner draws the scale line.
 */
export type ScaleSource = 'dimensions' | 'stated' | 'owner' | 'none';
/** A printed dimension Lumen read: its text, its length in cm, and the ends of its line in pixels of the uploaded image. */
export type ScaleExample = { text: string; cm: number; a: [number, number]; b: [number, number] };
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

export type RoomResult = {
  kind: 'room';
  units: 'cm';
  roomId: string;
  furniture: ProposedFurniture[];
  lamps: ProposedLamp[];
  flags: Flag[];
  notes?: string;
};

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';
export type Job<R = PlanResult | RoomResult> = {
  id: string;
  scanId: string;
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
}

/** What a provider must offer for the import client: an authenticated JSON call to `/api/*`. */
export type ApiCaller = { request<T>(method: string, path: string, body?: unknown): Promise<T> };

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
    uploadUrls: async (scanId, files) =>
      (await api.request<{ uploads: UploadTicket[] }>('POST', `/import/scans/${enc(scanId)}/uploads`, { files })).uploads,
    async upload(ticket, body) {
      let res: Response;
      try {
        // Sent as bytes, not a Blob: the size is part of the signature, and every engine sends bytes as they are.
        const bytes = await blobBytes(body);
        res = await put(ticket.url, { method: ticket.method ?? 'PUT', headers: ticket.headers, body: bytes as BodyInit });
      } catch {
        throw new ProviderError('network', 'No connection. Check your internet and try again.');
      }
      if (!res.ok) throw new ProviderError('upload_failed', 'The picture did not upload. Try again.', res.status);
    },
    planRead: async (scanId, photoId, opts = {}) =>
      (await api.request<{ job: Job<PlanResult> }>('POST', `/import/scans/${enc(scanId)}/plan-read`, {
        photoId, ...(opts.scale ? { scale: opts.scale } : {}), ...(opts.page ? { page: opts.page } : {}),
      })).job,
    roomRead: async (scanId, req) =>
      (await api.request<{ job: Job<RoomResult> }>('POST', `/import/scans/${enc(scanId)}/room-read`, req)).job,
    job: async <R extends PlanResult | RoomResult>(jobId: string) =>
      (await api.request<{ job: Job<R> }>('GET', `/import/jobs/${enc(jobId)}`)).job,
    async deletePhotos(scanId, includePlan = false) {
      await api.request('DELETE', `/import/scans/${enc(scanId)}/photos${includePlan ? '?includePlan=true' : ''}`);
    },
    keepUnderlay: async (scanId, photoId, cmPerPx) =>
      (await api.request<{ underlay: Underlay }>('PUT', '/import/underlay', { scanId, photoId, cmPerPx })).underlay,
    async deleteUnderlay() { await api.request('DELETE', '/import/underlay'); },
  };
}

// ---------- helpers the screens share ----------

/** Polls a job every `everyMs` until it is done or failed. Stops early (throws `cancelled`) when `signal` aborts. */
export async function waitForJob<R extends PlanResult | RoomResult>(
  api: ImportApi, job: Job<R>, opts: { everyMs?: number; signal?: AbortSignal; onUpdate?: (j: Job<R>) => void; timeoutMs?: number } = {},
): Promise<Job<R>> {
  const every = opts.everyMs ?? 2000;
  const deadline = Date.now() + (opts.timeoutMs ?? 5 * 60_000);
  let cur = job;
  while (cur.status !== 'done' && cur.status !== 'failed') {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, every);
      opts.signal?.addEventListener('abort', () => { clearTimeout(t); reject(new ProviderError('cancelled', 'Stopped.')); }, { once: true });
    });
    if (opts.signal?.aborted) throw new ProviderError('cancelled', 'Stopped.');
    if (Date.now() > deadline) throw new ProviderError('timeout', 'This is taking too long. Try again.');
    cur = await api.job<R>(cur.id);
    opts.onUpdate?.(cur);
  }
  return cur;
}

/** One plain sentence for an import error code (the API's own message is used when it has one). */
export function importErrorText(e: unknown): string {
  const code = (e as { code?: string } | null)?.code;
  switch (code) {
    case 'ai_not_connected': return "The AI isn't switched on in AWS yet. You can still trace your plan by hand.";
    case 'daily_limit': return 'That is all the home scans for today. Try again tomorrow.';
    case 'room_read_limit': return 'Lumen has looked at enough rooms for this scan. Add the rest in the Plan.';
    case 'plan_read_limit': return 'Lumen has read this plan 3 times already. Start a new scan to try again.';
    case 'photo_limit': return 'That is all the photos one scan can take.';
    case 'too_large': return 'That picture is too big. Try a smaller one.';
    case 'ai_unreadable': return 'Lumen could not read that. Try a clearer picture.';
    case 'network': return 'No connection. Check your internet and try again.';
    default: {
      const msg = (e as { message?: string } | null)?.message;
      return msg && msg.length < 160 ? msg : 'Something went wrong. Try again.';
    }
  }
}

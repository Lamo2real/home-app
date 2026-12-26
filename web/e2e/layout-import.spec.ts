import { expect, test, type Page, type Route, type TestInfo } from './test';
import { BUZZ, clearSounds, emptyHome, isPhone, jpegSize, openPanel, recordSounds, roomPhotoStore, SHOTS, signedIn, sounds, storeReady, TAP, watchErrors } from './helpers';
import { readFileSync } from 'node:fs';
import type { HomeLayout } from '../../shared/contract';

/**
 * docs/LAYOUT-IMPORT.md: floor plan → proposal → photo tour → furniture review, with the API and S3
 * stubbed at the network. Every picture here is generated; no real photo or plan is used.
 */
const shot = (page: Page, info: TestInfo, step: string) => page.screenshot({ path: `${SHOTS}/import-${info.project.name}-${step}.png` });

const SAMPLE = JSON.parse(readFileSync(new URL('../src/engine/demo-layout.json', import.meta.url), 'utf8')) as HomeLayout;
const BUCKET = 'https://lumen-test-bucket.s3.eu-north-1.amazonaws.com';

/** 10 m × 4.5 m, a living room and a bedroom, a door between them and a window. Centimetres, plan image top-left origin. */
/** Lined up with the generated plan picture: its outside walls start 110 cm right and 81 cm down of the picture's corner. */
const PLAN_RESULT = {
  kind: 'plan', units: 'cm', image: { widthPx: 2048, heightPx: 1365 }, cmPerPx: 0.5955,
  walls: [
    { id: 'w1', a: [110, 81], b: [1110, 81], outer: true, thicknessCm: 20, openings: [{ kind: 'window', atCm: 300, widthCm: 140, sillCm: 90, headCm: 210 }] },
    { id: 'w2', a: [1110, 81], b: [1110, 531], outer: true, thicknessCm: 20 },
    { id: 'w3', a: [1110, 531], b: [110, 531], outer: true, thicknessCm: 20 },
    { id: 'w4', a: [110, 531], b: [110, 81], outer: true, thicknessCm: 20 },
    { id: 'w5', a: [710, 81], b: [710, 531], thicknessCm: 10, openings: [{ kind: 'door', atCm: 155, widthCm: 90 }] }, // the gap in the picture: 155 to 245 cm
    { id: 'w6', a: [210, 181], b: [210, 182] }, // a speck the owner leaves out
  ],
  rooms: [
    { id: 'r1', name: 'Living room', archetype: 'living_room', polygon: [[110, 81], [710, 81], [710, 531], [110, 531]] },
    { id: 'r2', name: 'Bedroom', archetype: 'bedroom', polygon: [[710, 81], [1110, 81], [1110, 531], [710, 531]] },
  ],
  flags: [{ path: 'walls[1].thicknessCm', code: 'clamped', message: 'One wall was very thick. Lumen made it 20 cm.' }],
  notes: '',
  // The plan's "10.00 m" over the top wall: the scale came from the plan, so there is no scale step.
  scale: { source: 'dimensions', cmPerPx: 0.5955, confidence: 0.9, agreeing: 3, readings: 3, stated: null, example: { text: '10.00 m', cm: 1000, a: [185, 110], b: [1864, 110] } },
};

/**
 * The same plan when nothing on it gave the scale: read at a first guess twice too big (1.191 cm a pixel), so
 * every length is doubled until the owner's scale line rescales it in the browser.
 */
const x2 = (p: number[]) => p.map((v) => v * 2);
const PLAN_NO_SCALE = {
  ...PLAN_RESULT, cmPerPx: 1.191,
  walls: PLAN_RESULT.walls.map((w) => ({
    ...w, a: x2(w.a), b: x2(w.b), ...(w.thicknessCm ? { thicknessCm: w.thicknessCm * 2 } : {}),
    ...(w.openings ? { openings: w.openings.map((o) => ({ ...o, atCm: o.atCm * 2, widthCm: o.widthCm * 2 })) } : {}),
  })),
  rooms: PLAN_RESULT.rooms.map((r) => ({ ...r, polygon: r.polygon.map(x2) })),
  scale: { source: 'none', cmPerPx: 1.191, confidence: 0, agreeing: 0, readings: 1, stated: null, example: { text: '10.00 m', cm: 1000, a: [185, 110], b: [1864, 110] } },
};

function roomResult(body: { room: { id: string; polygon: [number, number][] } }) {
  const xs = body.room.polygon.map((p) => p[0]), zs = body.room.polygon.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  const living = Math.min(...xs) < 300;
  return living
    ? {
      kind: 'room', units: 'cm', roomId: body.room.id,
      furniture: [
        { id: 'f1', kind: 'sofa', sizeCm: [230, 80, 95], position: [cx, 0, cz + 120], rotation: 0, color: '#8a8f99', material: 'fabric', confidence: 0.9 },
        { id: 'f2', kind: 'coffee_table', sizeCm: [110, 38, 60], position: [cx, 0, cz], rotation: 0, color: '#9a6b43', material: 'wood', confidence: 0.7 },
        { id: 'f3', kind: 'plant', sizeCm: [45, 100, 45], position: [cx - 220, 0, cz - 150], rotation: 0, confidence: 0.4 },
      ],
      lamps: [{ id: 'l1', kind: 'pendant', position: [cx, 170, cz], confidence: 0.7 }],
      flags: [{ path: 'furniture[0].sizeCm', code: 'clamped', message: 'The sofa was made to fit the room.' }],
      notes: '',
    }
    : {
      kind: 'room', units: 'cm', roomId: body.room.id,
      furniture: [{ id: 'f1', kind: 'bed', sizeCm: [180, 55, 210], position: [cx, 0, cz], rotation: 90, color: '#d9d4cc', material: 'fabric', confidence: 0.8 }],
      lamps: [{ id: 'l1', kind: 'ceiling', position: [cx, 245, cz], confidence: 0.8 }],
      flags: [], notes: '',
    };
}

/** What a room read asks for with `askPhoto`. */
const ASK_TEXT = 'Take a photo of the left side of the window on wall 3, so I can see how deep the sill is.';

type Api = {
  layout: HomeLayout;
  puts: HomeLayout[];
  uploads: { kind: string; bytes: number }[];
  s3: { url: string; body: Buffer; type: string }[];
  calls: string[];
  ai: boolean;
  /** Every room read: its body (docs/ROOM-PHOTOS.md RoomReadBody), with the photo ids the room kept when it started. */
  roomReads: { room: { id: string }; ceilingCm?: number; scanId: string | null; openings: unknown[]; photoIds: string[] }[];
  /** The scan each room read named, including the ones the API turned away. */
  readScans: (string | null)[];
  /** The rooms' kept photos (the room-photo routes). */
  kept: ReturnType<typeof roomPhotoStore>;
  /** How many room reads fail (the job ends 'failed') before they work. */
  failRoomReads: number;
  /** The bodies of every plan read. */
  planReads: { photoId: string; scale?: unknown; page?: { widthMm: number; heightMm: number } }[];
  /** `holdRoomReads`: room jobs held 'running' while their id is here (take it out to let one finish). */
  held: Set<string>;
  /** Room jobs that have answered 'done', in order. */
  answered: string[];
};

/** A signed-in home with the import API and S3 stubbed. */
/**
 * `planScale`: false, every plan read finds no scale; a list, one entry per read in order (true when missing).
 * `readsToday` / `readsPerDay`: the daily AI-read budget the overview reports; `readsLeft`: how many plan reads the
 * API still starts before it answers `429 daily_limit`. `failPlanReads`: error codes the next plan jobs end with.
 * Scans are `s_test`, then `s_test2`, `s_test3`, … `fullScan`: the first scan (`s_test`) has taken all its photos
 * (`photo_limit` on room-photo uploads) or room reads (`room_read_limit`).
 */
async function deployed(page: Page, opts: {
  ai?: boolean; failRoomReads?: number; planScale?: boolean | boolean[];
  readsToday?: number; readsPerDay?: number; readsLeft?: number; failPlanReads?: string[];
  fullScan?: 'photo_limit' | 'room_read_limit';
  /** Every room job stays 'running' until the test takes it out of `api.held`; each answer's notes say which read it is. */
  holdRoomReads?: boolean;
  /** Every room read asks for one more photo (docs/ROOM-PHOTOS.md "Review additions"). */
  askPhoto?: boolean;
} = {}): Promise<Api> {
  const api: Api = {
    layout: { ...structuredClone(SAMPLE), placeholder: false, version: 3 }, puts: [], uploads: [], s3: [], calls: [], ai: opts.ai ?? true,
    roomReads: [], readScans: [], kept: roomPhotoStore(BUCKET), failRoomReads: opts.failRoomReads ?? 0, planReads: [],
    held: new Set(), answered: [],
  };
  await signedIn(page);
  await recordSounds(page);
  await page.route('**/api/home', (r) => r.fulfill({ json: emptyHome() }));
  await page.route('**/api/scenes', (r) => r.fulfill({ json: { scenes: [] } }));
  await page.route('**/api/sky', (r) => r.fulfill({ status: 409, json: { error: { code: 'no_site', message: 'No site.' } } }));
  await page.route('**/api/layout', async (r) => {
    if (r.request().method() === 'PUT') {
      const body = r.request().postDataJSON() as HomeLayout;
      api.puts.push(body);
      api.layout = { ...body, version: body.version + 1 };
    }
    return r.fulfill({ json: api.layout });
  });

  let n = 0;
  let scans = 0;
  let underlay: unknown = null;
  const jobs = new Map<string, { polls: number; result: unknown; type: string; fail?: string }>();
  const failPlans = [...(opts.failPlanReads ?? [])];
  let readsLeft = opts.readsLeft ?? Infinity;
  const resetAt = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1)).toISOString();
  const job = (id: string, status: string, result: unknown, type: string, error: unknown = null) => ({
    job: { id, scanId: 's_test', type, status, createdAt: '2026-12-10T12:00:00.000Z', updatedAt: '2026-12-10T12:00:00.000Z', model: 'claude-sonnet-5-5', attempts: 1, usage: { inputTokens: 1, outputTokens: 1, calls: 1 }, result, error },
  });
  await page.route('**/api/import**', async (r: Route) => {
    const req = r.request();
    const path = new URL(req.url()).pathname.replace(/^\/api/, '');
    api.calls.push(`${req.method()} ${path}${new URL(req.url()).search}`);
    if (path === '/import' && req.method() === 'GET') {
      return r.fulfill({ json: {
        aiConnected: api.ai, aiReadsToday: opts.readsToday ?? 0, aiReadsResetAt: resetAt, costHint: 'About $2–8 per home scan', underlay,
        limits: { aiReadsPerDay: opts.readsPerDay ?? 40, planReadsPerScan: 3, roomReadsPerScan: 30, photosPerScan: 1000, plansPerScan: 3, photosPerRoomRead: 150, maxUploadBytes: 5242880, photosPerRoom: 150, readsPerRoomPerDay: 6 },
      } });
    }
    // A scan the API has forgotten (expired): every call on it is 404 no_scan.
    if (path.startsWith('/import/scans/s_gone')) return r.fulfill({ status: 404, json: { error: { code: 'no_scan', message: 'That scan was not found. Start again.' } } });
    if (path === '/import/scans') {
      const id = ++scans === 1 ? 's_test' : `s_test${scans}`;
      return r.fulfill({ status: 201, json: { scan: { id, createdAt: '2026-12-10T12:00:00.000Z', planReads: 0, roomReads: 0, photos: 0, plans: 0, usage: { inputTokens: 0, outputTokens: 0, calls: 0 } } } });
    }
    const sm = path.match(/^\/import\/scans\/(s_test\d*)(\/.*)$/);
    const scanId = sm?.[1];
    const sub = sm?.[2];
    const full = scanId === 's_test' ? opts.fullScan : undefined;
    if (sub === '/uploads') {
      const { files } = req.postDataJSON() as { files: { kind: string; bytes: number }[] };
      if (full === 'photo_limit' && files.some((f) => f.kind === 'photo')) {
        return r.fulfill({ status: 429, json: { error: { code: 'photo_limit', message: 'That is all the photos one scan can take.' } } });
      }
      api.uploads.push(...files);
      return r.fulfill({ json: { uploads: files.map((f) => {
        const id = `p_${++n}`;
        return { photoId: id, kind: f.kind, method: 'PUT', url: `${BUCKET}/scans/${scanId}/${id}.jpg?X-Amz-Signature=test`, headers: { 'Content-Type': 'image/jpeg' }, expiresAt: '2026-12-10T12:10:00.000Z' };
      }) } });
    }
    if (sub === '/plan-read') {
      if (!api.ai) return r.fulfill({ status: 409, json: { error: { code: 'ai_not_connected', message: "The AI isn't switched on in AWS yet." } } });
      if (readsLeft <= 0) return r.fulfill({ status: 429, json: { error: { code: 'daily_limit', message: 'That is all the AI reads for today. More after midnight (UTC).' } } });
      readsLeft--;
      api.planReads.push(req.postDataJSON());
      const found = Array.isArray(opts.planScale) ? opts.planScale[api.planReads.length - 1] ?? true : opts.planScale !== false;
      jobs.set('j_plan', { polls: 0, result: found ? PLAN_RESULT : PLAN_NO_SCALE, type: 'plan', ...(failPlans.length ? { fail: failPlans.shift()! } : {}) });
      return r.fulfill({ status: 202, json: job('j_plan', 'queued', null, 'plan') });
    }
    const kept = api.kept.handle(req.method(), path, req.postData() ? req.postDataJSON() : null);
    if (kept) return r.fulfill(kept);
    const rm = path.match(/^\/import\/rooms\/([^/]+)\/read$/);
    if (rm) {
      const body = req.postDataJSON();
      api.readScans.push(body.scanId);
      if (opts.fullScan === 'room_read_limit' && body.scanId === 's_test') {
        return r.fulfill({ status: 429, json: { error: { code: 'room_read_limit', message: 'That is enough room reads for this scan. Start a new scan.' } } });
      }
      api.roomReads.push({ ...body, photoIds: api.kept.photoIds(rm[1]!) });
      const id = `j_${body.room.id}_${api.roomReads.length}`;
      const fail = api.failRoomReads > 0;
      if (fail) api.failRoomReads--;
      const asked = opts.askPhoto ? { check: { confidence: 0.55, missing: [{ id: 'm1', text: ASK_TEXT, kind: 'window', wall: 2, corner: null }], walls: [], corners: [], features: [] } } : {};
      const result = { ...roomResult(body), ...asked, ...(opts.holdRoomReads ? { notes: `Read ${api.roomReads.length}.` } : {}) };
      if (opts.holdRoomReads) api.held.add(id);
      jobs.set(id, { polls: 0, result, type: 'room', ...(fail ? { fail: 'ai_busy' } : {}) });
      return r.fulfill({ status: 202, json: job(id, 'queued', null, 'room') });
    }
    const jm = path.match(/^\/import\/jobs\/(.+)$/);
    if (jm) {
      const j = jobs.get(jm[1]!)!;
      j.polls++;
      if (j.polls < 2 || api.held.has(jm[1]!)) return r.fulfill({ json: job(jm[1]!, 'running', null, j.type) });
      if (j.type === 'room' && !j.fail) api.answered.push(jm[1]!);
      return r.fulfill({ json: j.fail
        ? job(jm[1]!, 'failed', null, j.type, { code: j.fail, message: 'Server text the app does not show as is.' })
        : job(jm[1]!, 'done', j.result, j.type) });
    }
    if (path === '/import/underlay' && req.method() === 'PUT') {
      const b = req.postDataJSON();
      underlay = { url: `${BUCKET}/underlay/plan.jpg?X-Amz-Signature=test`, widthPx: 2048, heightPx: 1365, cmPerPx: b.cmPerPx, updatedAt: '2026-12-10T12:00:00.000Z' };
      return r.fulfill({ json: { underlay } });
    }
    if (path === '/import/underlay' && req.method() === 'DELETE') { underlay = null; return r.fulfill({ json: { ok: true } }); }
    if (sub === '/photos') return r.fulfill({ json: { deleted: 3 } });
    // The phone camera's QR code (e2e/phone-camera.spec.ts tests it): these tests use the computer's camera.
    if (sub === '/pairing') {
      if (req.method() === 'DELETE') return r.fulfill({ json: { stopped: true } });
      return r.fulfill({ status: req.method() === 'POST' ? 201 : 200, json: { pairing: { code: 'AbCdEfGhIjKlMnOpQrSt_-', status: 'waiting', expiresAt: '2026-12-10T12:30:00.000Z', at: { room: 0, shot: 0 }, done: false, photos: [] } } });
    }
    return r.fulfill({ status: 404, json: { error: { code: 'not_found', message: path } } });
  });
  // S3: takes the PUTs (CORS preflight first) and serves the kept underlay back.
  const s3cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'PUT,GET', 'access-control-allow-headers': 'content-type' };
  await page.route(`${BUCKET}/**`, async (r) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: s3cors });
    if (req.method() === 'PUT') {
      api.s3.push({ url: req.url(), body: req.postDataBuffer()!, type: req.headers()['content-type'] ?? '' });
      return r.fulfill({ status: 200, headers: s3cors, body: '' });
    }
    const plan = api.s3[0];
    return r.fulfill({ status: plan ? 200 : 404, headers: { ...s3cors, 'content-type': 'image/jpeg' }, body: plan?.body ?? '' });
  });
  return api;
}

/** A generated floor plan (2400 × 1600, bigger than 2048) as a JPEG with a fake EXIF block carrying GPS. */
async function generatedPlan(page: Page, opts: { w?: number; h?: number; photo?: boolean } = {}): Promise<Buffer> {
  const dataUrl = await page.evaluate(({ w, h, photo }) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    if (photo) {
      // A "room photo": a floor, two walls and a window, in soft colours.
      g.fillStyle = '#d8cbb8'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#b89a78'; g.fillRect(0, h * 0.65, w, h * 0.35);
      g.fillStyle = '#9fc2db'; g.fillRect(w * 0.6, h * 0.15, w * 0.25, h * 0.3);
      g.fillStyle = '#6e7480'; g.fillRect(w * 0.1, h * 0.5, w * 0.4, h * 0.2);
    } else {
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      const k = w / 1000 * 0.82, ox = w * 0.09, oy = h * 0.1;
      g.strokeStyle = '#111'; g.lineWidth = 20 * k;
      g.strokeRect(ox, oy, 1000 * k, 450 * k);
      g.lineWidth = 10 * k;
      g.beginPath(); g.moveTo(ox + 600 * k, oy); g.lineTo(ox + 600 * k, oy + 155 * k); g.moveTo(ox + 600 * k, oy + 245 * k); g.lineTo(ox + 600 * k, oy + 450 * k); g.stroke();
      g.fillStyle = '#111'; g.font = `${28 * k}px sans-serif`;
      g.fillText('LIVING', ox + 230 * k, oy + 230 * k); g.fillText('BED', ox + 760 * k, oy + 230 * k);
      g.fillText('10.00 m', ox + 450 * k, oy - 20 * k);
    }
    return c.toDataURL('image/jpeg', 0.9);
  }, { w: opts.w ?? 2400, h: opts.h ?? 1600, photo: !!opts.photo });
  const jpeg = Buffer.from(dataUrl.split(',')[1]!, 'base64');
  const exif = Buffer.from('Exif\0\0MM\0*GPSLatitude 59.3293N GPSLongitude 18.0686E DateTimeOriginal 2026:12:10', 'latin1');
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1, (exif.length + 2) >> 8, (exif.length + 2) & 0xff]), exif]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}

/** A generated PDF floor plan (A4 landscape, `pages` pages): an outside wall and one inside wall, drawn as lines. */
function generatedPdf(pages = 1): Buffer {
  const content = '1 1 1 rg 0 0 842 595 re f 0 0 0 RG 8 w 80 120 682 355 re S 4 w 490 120 m 490 475 l S';
  const kids = Array.from({ length: pages }, (_, i) => `${i + 4} 0 R`).join(' ');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids}] /Count ${pages} >>`,
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...Array.from({ length: pages }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents 3 0 R /Resources << >> >>'),
  ];
  let out = '%PDF-1.4\n';
  const at: number[] = [];
  objs.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** A generated SVG floor plan, A4 landscape in millimetres. */
const generatedSvg = () => Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="297mm" height="210mm" viewBox="0 0 297 210">'
  + '<rect width="297" height="210" fill="#fff"/><rect x="30" y="40" width="237" height="130" fill="none" stroke="#111" stroke-width="3"/>'
  + '<path d="M170 40V170" stroke="#111" stroke-width="1.5"/><text x="120" y="30" font-size="8">10.00</text></svg>',
);

const layoutOf = (page: Page) => page.evaluate(() => window.__lumenStore!.get().layout);

async function openPlan(page: Page, info: TestInfo) {
  await page.goto('/plan');
  await expect(page.getByRole('application', { name: /Floor plan/ })).toBeVisible();
  await storeReady(page);
  if (isPhone(info)) {
    await openPanel(page);
  }
}

/** Step 3 with this device's camera: a computer first offers the phone (a QR code), so it picks "this computer". */
async function startTour(page: Page, info: TestInfo) {
  await page.getByRole('button', { name: 'Start the photo tour' }).click();
  if (!isPhone(info)) await page.getByRole('button', { name: "Use this computer's camera instead" }).click();
}

test('the whole flow: plan, proposal, photo tour, furniture review', async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page);
  await openPlan(page, info);
  await page.getByRole('button', { name: 'Use my own floor plan' }).first().click();
  await expect(page).toHaveURL(/\/plan\/import$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Use my own floor plan' })).toBeVisible();
  // The cost before anything starts, and the arrow cursor on the picker.
  await expect(page.getByTestId('cost')).toContainText('About $2–8 per home scan');
  expect(await page.locator('label.imp-file').evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  await shot(page, info, '1-start');

  // Step 1: the plan picture. Lumen reads it straight away: the scale comes from the plan's own "10.00 m".
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
  await expect(page.getByText('Lumen is reading your plan')).toBeVisible();
  await shot(page, info, '2-reading');
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toHaveCount(0);
  await expect(page.getByTestId('scale-note')).toContainText('Scale read from your plan: 10.00 m wall');
  await expect(page.getByTestId('scale-measure')).toHaveCount(1);
  await expect(page.getByText('One wall was very thick. Lumen made it 20 cm.')).toBeVisible();
  expect(api.planReads).toEqual([{ photoId: 'p_1' }]); // no scale line, no page size: a JPEG
  // The plan went up re-encoded: JPEG, at most 2048 px, no EXIF or GPS.
  expect(api.uploads[0]).toMatchObject({ kind: 'plan' });
  const planPut = api.s3[0]!;
  expect(planPut.type).toBe('image/jpeg');
  expect(planPut.body.length).toBe(api.uploads[0]!.bytes);
  expect(planPut.body.includes(Buffer.from('Exif'))).toBe(false);
  expect(planPut.body.includes(Buffer.from('GPS'))).toBe(false);
  expect(jpegSize(planPut.body)).toEqual({ w: 2048, h: 1365 });
  const planRead = api.calls.indexOf('POST /import/scans/s_test/plan-read');
  expect(planRead).toBeGreaterThan(0);

  // "Scale looks wrong? Fix it": the line starts on the measurement Lumen read, its length filled in.
  await page.getByLabel('Name of Bedroom').fill('Old name');
  await page.getByRole('button', { name: 'Leave Living room out' }).click();
  await page.getByRole('button', { name: 'Scale looks wrong? Fix it' }).click();
  await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toBeVisible();
  const cm = page.getByLabel('How long is the line?');
  await expect(cm).toHaveValue('1000');
  const use = page.getByRole('button', { name: 'Use this size' });
  await cm.fill('3');
  await expect(page.getByRole('alert')).toHaveText('The length must be 10 to 5000 cm.');
  await expect(use).toBeDisabled();
  await cm.fill('1000');
  await expect(use).toBeEnabled();
  // Keyboard nudge of one end changes the line (and the scale).
  await page.getByRole('slider', { name: 'End of the line' }).focus();
  await page.keyboard.press('ArrowRight');
  await shot(page, info, '1-scale');
  // Back: the same proposal, the owner's changes kept, nothing read again.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByLabel('Name of Bedroom')).toHaveValue('Old name');
  await expect(page.getByRole('button', { name: 'Put Living room back' })).toBeVisible();

  // Changes belong to one read: another picture, read again, and they are gone.
  await page.getByRole('button', { name: 'Pick another picture' }).click();
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel('Name of Bedroom')).toHaveValue('Bedroom');
  await expect(page.getByRole('button', { name: 'Leave Living room out' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'walls' })).toHaveText('6 walls · 2 rooms');
  expect(api.planReads).toHaveLength(2);

  // Adjust: rename the bedroom, leave out the speck of a wall.
  await page.getByLabel('Name of Bedroom').fill("Emma's room");
  await page.getByLabel("Type of Emma's room").selectOption('kids_bedroom');
  // A chosen wall shows its real length (w1 is 1000 cm), and a typed length is what the wall becomes.
  await page.locator('[data-wall="w1"]').dispatchEvent('click');
  const length = page.getByRole('region', { name: 'Selected wall' }).getByLabel('Length', { exact: true });
  await expect(length).toHaveValue('1000');
  await length.fill('1200');
  await length.press('Enter');
  await expect(length).toHaveValue('1200');
  await length.fill('1000'); // back to 10 m, which the layout checks below
  await length.press('Enter');
  await expect(length).toHaveValue('1000');
  await page.locator('[data-wall="w6"]').dispatchEvent('click');
  await page.getByRole('button', { name: 'Leave this wall out' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'walls' })).toHaveText('5 walls · 2 rooms');
  await shot(page, info, '2-proposal');
  await page.getByRole('button', { name: 'Use this layout' }).click();
  await expect(page.getByRole('heading', { name: 'Your walls and rooms are in' })).toBeVisible();
  const imported = await layoutOf(page);
  expect(imported.walls).toHaveLength(5);
  expect(imported.walls[0]!.a).toEqual([1.1, 0.81]);
  expect(imported.walls[0]!.b).toEqual([11.1, 0.81]);
  expect(imported.walls[4]!.openings).toEqual([{ kind: 'door', at: 2, width: 0.9, head: 2.1 }]); // atCm 155 is where it starts: centre 200 cm
  expect(imported.rooms.map((r) => [r.name, r.archetype])).toEqual([['Living room', 'living_room'], ["Emma's room", 'kids_bedroom']]);
  expect(imported.furniture).toEqual([]);
  expect(imported.fixtures).toEqual([]);
  await expect.poll(() => sounds(page)).toContain(TAP); // the sound plays a moment after the screen changes
  await expect(page.getByRole('button', { name: 'Undo / go back to my old layout' })).toBeVisible();
  await shot(page, info, '2-applied');

  // Step 3: the photo tour. Doorway first, a plan with a dot and an arrow, one sentence.
  await startTour(page, info);
  const count = page.locator('.imp-tour-count');
  // About 10 to 14 photos a room (docs/LAYOUT-IMPORT.md, step 3): corners, close-ups of the walls, across the room.
  const LIVING = 13, EMMA = 11;
  await expect(count).toHaveText(`Living room 1 of 2 · photo 1 of ${LIVING}`);
  await expect(page.locator('.imp-tour-say')).toHaveText(/^Stand in the living room doorway\. Point at the far (left|right) corner\.$/);
  await expect(page.getByRole('img', { name: /The dot is where to stand\. The arrow is where to point\./ })).toBeVisible();
  const camera = page.locator('input[type=file][capture=environment]');
  await expect(camera).toHaveAttribute('accept', 'image/*');
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 3024, h: 4032, photo: true }) });
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await shot(page, info, '3-tour');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(count).toHaveText(`Living room 1 of 2 · photo 2 of ${LIVING}`);
  for (let i = 2; i <= LIVING; i++) await page.getByRole('button', { name: 'Skip this photo' }).click();
  await expect(count).toHaveText(`Emma's room 2 of 2 · photo 1 of ${EMMA}`);
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) });
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(count).toHaveText(`Emma's room 2 of 2 · photo 2 of ${EMMA}`);
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) });
  const thumb = page.getByRole('img', { name: "Photo 2 of the Emma's room" });
  await expect(thumb).toBeVisible();
  const first = await thumb.getAttribute('src');
  // Retake: the button says so, and the new photo replaces the old one.
  await expect(page.locator('label.imp-file', { hasText: 'Take it again' })).toBeVisible();
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1200, h: 1600, photo: true }) });
  await expect(thumb).not.toHaveAttribute('src', first!);
  // "Add another photo of this room": one more step on the end, no dot or arrow; after it, back to where we were.
  const add = page.getByRole('button', { name: 'Add another photo of this room' });
  expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  expect(await add.evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
  await add.click();
  await expect(count).toHaveText(`Emma's room 2 of 2 · photo ${EMMA + 1} of ${EMMA + 1}`);
  await expect(page.locator('.imp-tour-say')).toHaveText('Take a photo of something the other photos missed, like a cupboard, a mirror or a shelf.');
  await expect(page.getByRole('img', { name: "Plan of the Emma's room." })).toBeVisible();
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) });
  await expect(page.getByRole('img', { name: `Photo ${EMMA + 1} of the Emma's room` })).toBeVisible();
  const added = api.s3.at(-1)!.url.match(/\/(p_\d+)\.jpg/)![1]!;
  await shot(page, info, '3-added');
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(count).toHaveText(`Emma's room 2 of 2 · photo 3 of ${EMMA + 1}`);
  const say = page.locator('.imp-tour-say');
  const ceiling = "Stand in the middle of Emma's room. Point the phone up at the ceiling.";
  for (let i = 3; i < EMMA; i++) await page.getByRole('button', { name: 'Skip this photo' }).click();
  await expect(say).toHaveText(ceiling);
  await shot(page, info, '3-ceiling');
  await page.getByRole('button', { name: 'Skip this photo' }).click();
  // Every photo went up clean, the long side at most 2048 px.
  const photos = api.s3.slice(2); // after the two plan pictures
  expect(photos).toHaveLength(5); // 3 kept + 1 retaken + 1 added
  for (const p of photos) {
    expect(p.body.includes(Buffer.from('Exif'))).toBe(false);
    const s = jpegSize(p.body);
    expect(Math.max(s.w, s.h)).toBeLessThanOrEqual(2048);
  }
  expect(jpegSize(photos[0]!.body)).toEqual({ w: 1536, h: 2048 });

  // Step 4: per-room review. Each read was told the room's ceiling height (the sample's walls: 250 cm).
  await expect(page.locator('.imp-tour-count')).toHaveText('Living room 1 of 2 rooms', { timeout: 30_000 });
  expect(api.roomReads.map((b) => b.ceilingCm)).toEqual([250, 250]);
  // Emma's room was read on its two photos and the added one, last.
  expect(api.roomReads[1]!.photoIds).toHaveLength(3);
  expect(api.roomReads[1]!.photoIds.at(-1)).toBe(added);
  // Each room kept its photos first (the whole set, from the scan), with each photo's shot; the added one is "added".
  const emma = api.kept.calls.find((c) => c.roomId === api.roomReads[1]!.room.id)!;
  expect(emma.method).toBe('PUT');
  expect(emma.scanId).toBe('s_test');
  expect(emma.photos!.map((p) => p.source)).toEqual(['tour', 'tour', 'added']);
  expect(emma.photos![0]!.shot!.text).toBeTruthy();
  expect(api.roomReads.every((b) => b.scanId === 's_test' && Array.isArray(b.openings))).toBe(true);
  await expect(page.getByText('The sofa was made to fit the room.')).toBeVisible();
  await page.getByRole('button', { name: 'Remove Plant' }).click();
  await page.getByRole('button', { name: /^Sofa/ }).click();
  const width = page.getByLabel('Width', { exact: true });
  // A size that does not fit is made to fit, and the field says so (never silently changed).
  await width.fill('6000');
  await width.press('Enter');
  await expect(page.getByText('Made it 5000 cm, the most it can be here.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toContainText('5000 × 95 cm · fabric');
  await width.fill('210');
  await width.press('Enter');
  await expect(page.getByRole('button', { name: /^Sofa/ })).toContainText('210 × 95 cm · fabric');
  await shot(page, info, '4-review');
  await page.getByRole('button', { name: 'Add 3 to my home' }).click();
  await expect(page.locator('.imp-tour-count')).toHaveText("Emma's room 2 of 2 rooms");
  await page.getByRole('button', { name: 'Accept all' }).click();
  await expect(page.getByRole('heading', { name: 'Your home is ready' })).toBeVisible();
  await shot(page, info, '5-done');

  const done = await layoutOf(page);
  const [living, bedroom] = done.rooms;
  expect(done.furniture.map((f) => [f.kind, f.roomId])).toEqual([['sofa', living!.id], ['coffee_table', living!.id], ['bed', bedroom!.id]]);
  expect(done.furniture[0]!.size).toEqual([2.1, 0.8, 0.95]);
  expect(done.fixtures.map((f) => [f.kind, f.roomId])).toEqual([['pendant', living!.id], ['ceiling', bedroom!.id]]);
  // Saved like any edit, and the photos were cleared.
  await expect.poll(() => api.puts.at(-1)?.furniture.length ?? 0).toBe(3);
  expect(api.calls).toContain('DELETE /import/scans/s_test/photos?includePlan=true');

  // The plan picture is under the Plan, can be turned off, and the old layout comes back with Undo.
  await page.getByRole('button', { name: 'Open the Plan' }).click();
  await expect(page.locator('image.pl-underlay')).toHaveCount(1);
  await page.getByRole('button', { name: 'Show my plan picture under the plan' }).click();
  await expect(page.locator('image.pl-underlay')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show my plan picture under the plan' }).click();
  await expect(page.locator('image.pl-underlay')).toHaveCount(1);
  await shot(page, info, '6-underlay');
  if (isPhone(info)) {
    await openPanel(page);
  }
  await page.getByRole('button', { name: 'Undo / go back to my old layout' }).click();
  await expect.poll(async () => (await layoutOf(page)).walls.length).toBe(SAMPLE.walls.length);
  expect(errors).toEqual([]);
});

test('a failed room read says why, plays the error sound, and can be tried again', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { failRoomReads: 1 });
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Use this layout' }).click();
  await startTour(page, info);
  await page.locator('input[type=file][capture=environment]').setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) });
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await clearSounds(page);
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();

  // The only read failed: the review shows the reason (not "Your home is ready"), with Double Buzz.
  await expect(page.getByRole('alert').filter({ hasText: 'The AI is busy right now. Try again in a minute.' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Your home is ready' })).toHaveCount(0);
  await expect.poll(() => sounds(page)).toContain(BUZZ); // the sound plays a moment after the screen changes
  const again = page.getByRole('button', { name: 'Try again' });
  const box = await again.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(48);
  await shot(page, info, '4-failed');

  // Try again: a new job with the same kept photo, then the furniture to review.
  await again.click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(api.roomReads).toHaveLength(2);
  expect(api.roomReads[1]!.photoIds).toEqual(api.roomReads[0]!.photoIds);
  expect(api.kept.calls.filter((c) => c.method === 'PUT')).toHaveLength(1); // kept once, read twice
  expect(api.calls.some((c) => c.startsWith('DELETE /import/scans/s_test/photos'))).toBe(false); // kept until the end
  await page.getByRole('button', { name: 'Accept all' }).click();
  await expect(page.getByRole('heading', { name: 'Your home is ready' })).toBeVisible();
  await expect(page.getByText('Everything can still be moved and changed in the Plan.')).toBeVisible();
  expect((await layoutOf(page)).furniture.map((f) => f.kind)).toEqual(['sofa', 'coffee_table', 'plant']);
  expect(errors).toEqual([]);
});

test('when every room read fails, the end says so', async ({ page }, info) => {
  test.setTimeout(120_000);
  await deployed(page, { failRoomReads: 5 });
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Use this layout' }).click();
  await startTour(page, info);
  await page.locator('input[type=file][capture=environment]').setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) });
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByText('Lumen could not read your photos. You can add furniture in the Plan.')).toBeVisible();
});

test('without the AI: not switched on in AWS yet, and tracing still works', async ({ page }, info) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { ai: false });
  // The second way in: Settings → My home.
  await page.goto('/settings/home');
  await page.getByRole('button', { name: 'Use my own floor plan' }).click();
  await expect(page.getByText("The AI isn't switched on in AWS yet.")).toBeVisible();
  await expect(page.getByTestId('cost')).toHaveCount(0);
  // A PDF that won't open: what to do instead, with the error sound.
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%generated\n') });
  await expect(page.getByRole('alert')).toContainText('take a screenshot of the plan');
  await expect.poll(() => sounds(page)).toContain(BUZZ); // the sound plays a moment after the screen changes
  await shot(page, info, 'no-ai');

  // A real one-page PDF: page 1 is drawn, and the scale step opens with it.
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: generatedPdf() });
  await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByLabel('How long is the line?')).toBeVisible();
  await page.getByRole('button', { name: 'Pick another picture' }).click();

  // A PDF with three pages: small pictures of each, and the owner picks the one with the plan.
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plans.pdf', mimeType: 'application/pdf', buffer: generatedPdf(3) });
  await expect(page.getByText('This PDF has 3 pages. Tap the page with your floor plan.')).toBeVisible({ timeout: 20_000 });
  const pages = page.getByRole('list', { name: 'Pages of your PDF' }).getByRole('button');
  await expect(pages).toHaveCount(3);
  await expect(pages.nth(1).locator('img')).toHaveJSProperty('complete', true);
  expect((await pages.nth(1).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await shot(page, info, 'pdf-pages');
  await page.getByRole('button', { name: 'Page 2' }).click();
  await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Pick another picture' }).click();

  // An SVG plan is drawn in the browser like a picture.
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.svg', mimeType: 'image/svg+xml', buffer: generatedSvg() });
  await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Pick another picture' }).click();

  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1000 }) });
  await expect(page.getByRole('button', { name: 'Read my plan' })).toHaveCount(0);
  // Metres are understood: "10 m" is the same as 1000 cm.
  await page.getByLabel('How long is the line?').fill('10 m');
  await page.getByRole('button', { name: 'Trace it by hand' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.locator('image.pl-underlay')).toHaveCount(1);
  expect(api.calls).toContain('PUT /import/underlay');
  expect(api.calls.some((c) => c.endsWith('/plan-read'))).toBe(false);
  // The layout was not touched.
  expect((await layoutOf(page)).walls).toHaveLength(SAMPLE.walls.length);
  await shot(page, info, 'trace');
  expect(errors).toEqual([]);
});

test('no scale on the plan: one line from the owner, and the same proposal is rescaled without a second read', async ({ page }, info) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { planScale: false });
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
  await expect(page.getByText('Lumen read your plan, but could not find how big it is.', { exact: false })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toHaveCount(0);
  // The line starts on the one measurement Lumen read; the owner checks it and uses it.
  await expect(page.getByLabel('How long is the line?')).toHaveValue('1000');
  await expect(page.getByRole('button', { name: 'Trace it by hand' })).toBeVisible();
  await shot(page, info, 'no-scale');
  await page.getByRole('button', { name: 'Use this size' }).click();
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible();
  await expect(page.getByTestId('scale-note')).toContainText('Scale from your line');
  expect(api.planReads).toHaveLength(1); // rescaled in the browser: no second AI read
  expect(api.planReads[0]!.scale).toBeUndefined();
  await page.getByRole('button', { name: 'Use this layout' }).click();
  await expect(page.getByRole('heading', { name: 'Your walls and rooms are in' })).toBeVisible();
  // 1679 px is 1000 cm: 0.5956 cm a pixel, about half the first guess, so the walls are where the plan says.
  const w = (await layoutOf(page)).walls;
  expect(w[0]!.a[0]).toBeCloseTo(1.1, 1);
  expect(w[0]!.b[0]).toBeCloseTo(11.1, 1);
  expect(w[0]!.thickness).toBeCloseTo(0.2, 2);
  expect(w[0]!.openings![0]!.width).toBeCloseTo(1.4, 1);
  await expect.poll(() => sounds(page)).toContain(TAP); // the sound plays a moment after the screen changes
  await expect(page.getByRole('button', { name: 'Undo / go back to my old layout' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('the measuring line\'s ends are 48 px to the finger, also on a square plan that fills the height', async ({ page }) => {
  await deployed(page, { planScale: false });
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1400, h: 1400 }) });
  await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toBeVisible({ timeout: 20_000 });
  const ends = page.locator('.imp-scale-hit');
  await expect(ends).toHaveCount(2);
  for (const end of await ends.all()) {
    const box = (await end.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(47.5);
    expect(box.height).toBeGreaterThanOrEqual(47.5);
  }
});

test('a second plan with no scale on it starts fresh: nothing renamed or left out on the first carries over', async ({ page }) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { planScale: [true, false] });
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  // Plan A: rename r2, leave r1 and the wall w2 out.
  await page.getByLabel('Name of Bedroom').fill('Old name');
  await page.getByRole('button', { name: 'Leave Living room out' }).click();
  await page.locator('[data-wall="w2"]').dispatchEvent('click');
  await page.getByRole('button', { name: 'Leave this wall out' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'walls' })).toHaveText('5 walls · 1 rooms');
  // Plan B has no scale: the owner's line, then the proposal, with the same ids but none of plan A's changes.
  await page.getByRole('button', { name: 'Pick another picture' }).click();
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan-b.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
  await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Use this size' }).click();
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible();
  await expect(page.getByLabel('Name of Bedroom')).toHaveValue('Bedroom');
  await expect(page.getByRole('button', { name: 'Leave Living room out' })).toBeVisible();
  // w2 is back; the speck w6 is under 10 cm at the owner's scale, so the rescale drops it: 5, not 4.
  await expect(page.getByRole('status').filter({ hasText: 'walls' })).toHaveText('5 walls · 2 rooms');
  await expect(page.locator('[data-wall="w2"]')).toHaveCount(1);
  expect(api.planReads).toHaveLength(2);
  await page.getByRole('button', { name: 'Use this layout' }).click();
  await expect(page.getByRole('heading', { name: 'Your walls and rooms are in' })).toBeVisible();
  const l = await layoutOf(page);
  expect(l.rooms.map((r) => r.name)).not.toContain('Old name');
  expect(l.rooms.map((r) => r.name)).toContain('Bedroom');
  expect(errors).toEqual([]);
});

test('a PDF plan is read with its size on paper', async ({ page }) => {
  const api = await deployed(page);
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.pdf', mimeType: 'application/pdf', buffer: generatedPdf() });
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  // A4 landscape: 842 × 595 pt.
  expect(api.planReads[0]!.page).toEqual({ widthMm: 297, heightMm: 209.9 });
});

test('on a computer, the plan can be dropped on the page', async ({ page }, info) => {
  test.skip(isPhone(info), 'phones pick files; there is nothing to drag');
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page);
  await page.goto('/plan/import');
  await expect(page.getByText('You can also drop the file here.')).toBeVisible();
  const b64 = (await generatedPlan(page)).toString('base64');
  const files = await page.evaluateHandle((data) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'plan.jpg', { type: 'image/jpeg' }));
    return dt;
  }, b64);
  const target = page.locator('.imp');
  await target.dispatchEvent('dragover', { dataTransfer: files });
  await expect(page.locator('.imp-card[data-drop]')).toHaveCount(1);
  expect(await page.locator('.imp-card').evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  await shot(page, info, 'drop');
  await target.dispatchEvent('drop', { dataTransfer: files });
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.imp-card[data-drop]')).toHaveCount(0);
  expect(api.planReads).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('rooms already drawn: skip straight to the photos', async ({ page }, info) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  await deployed(page);
  await openPlan(page, info);
  const rooms = await page.evaluate(() => window.__lumenStore!.get().layout.rooms.length);
  test.skip(rooms === 0, 'needs a home with rooms');
  await page.goto('/plan/import');
  const skip = page.getByTestId('skip-to-photos').getByRole('button', { name: 'Skip to the photos' });
  await expect(skip).toBeVisible();
  expect((await skip.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await skip.click();
  // A computer first offers the phone's QR code; this test uses the computer's own camera.
  // The QR screen can still be setting up its code when first shown: press until the camera tour opens.
  if (!isPhone(info)) {
    await expect(async () => {
      await page.getByRole('button', { name: "Use this computer's camera instead" }).click({ timeout: 3000 });
      await expect(page.getByRole('button', { name: 'Take the photo' })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 30_000 });
  }
  await expect(page.getByRole('button', { name: 'Take the photo' })).toBeVisible();
  // Back on step 1 with an empty home: nothing to photograph, so no skip.
  await page.getByRole('button', { name: 'Stop the photo tour' }).click().catch(() => {});
  await page.goto('/plan/import');
  await expect(page.getByTestId('skip-to-photos')).toBeVisible();
  await page.evaluate(() => window.__lumenStore!.editLayout((l) => ({ ...l, walls: [], rooms: [], furniture: [], fixtures: [] })));
  await expect(page.locator('label.imp-file')).toBeVisible();
  await expect(page.getByTestId('skip-to-photos')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// ---- retake one room (docs/LAYOUT-IMPORT.md "Retake one room") ----------------------------------------------------------

/** Plan → select the living room → "Take all photos again" → its photo tour with this device's camera. */
async function retakeLiving(page: Page, info: TestInfo) {
  await openPlan(page, info);
  await page.evaluate(() => window.__lumenStore!.setPlanSelection({ type: 'room', id: 'living' }));
  const retake = page.getByRole('button', { name: 'Take all photos again' });
  await retake.scrollIntoViewIfNeeded();
  await expect(retake).toBeVisible();
  expect((await retake.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  expect(await retake.evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
  await retake.click();
  await expect(page).toHaveURL(/\/plan\/import\?room=living$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Retake photos · Living room' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Steps' }).getByRole('listitem')).toHaveText(['Photos', 'Furniture']);
  await expect(page.getByTestId('retake-tip')).toHaveText('More photos from different corners give a better result. Lumen looks at up to 150 photos of a room. These new photos take the place of the old ones.');
  if (!isPhone(info)) {
    await expect(async () => {
      await page.getByRole('button', { name: "Use this computer's camera instead" }).click({ timeout: 3000 });
      await expect(page.getByRole('button', { name: 'Take the photo' })).toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 30_000 });
  }
  // Just this room, with as many photos as one read takes: the doorway or a corner first, the ceiling last.
  await expect(page.locator('.imp-tour-count')).toHaveText(/^Living room 1 of 1 · photo 1 of (1[5-9]|20)$/);
}

const roomPhoto = async (page: Page) => ({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) });

test('retake one room: new photos, a new read, and only that room\'s furniture replaced', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page);
  await retakeLiving(page, info);
  const before = await layoutOf(page);
  const camera = page.locator('input[type=file][capture=environment]');
  await camera.setInputFiles(await roomPhoto(page));
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await camera.setInputFiles(await roomPhoto(page));
  await expect(page.getByRole('img', { name: 'Photo 2 of the Living room' })).toBeVisible();
  await shot(page, info, 'retake-tour');
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();

  // One read, of the living room only, with both photos; then the review.
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(api.roomReads).toHaveLength(1);
  expect(api.roomReads[0]!.room.id).toBe('living');
  expect(api.roomReads[0]!.photoIds).toHaveLength(2);
  await page.getByRole('button', { name: 'Accept all' }).click();

  // Asked first, in plain words. "Keep what I have" changes nothing and stays on the review.
  const ask = page.getByRole('alertdialog', { name: 'Replace the furniture in Living room?' });
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('Lamps linked to your lights stay.');
  await shot(page, info, 'retake-confirm');
  await ask.getByRole('button', { name: 'Keep what I have' }).click();
  await expect(ask).toHaveCount(0);
  expect((await layoutOf(page)).furniture).toEqual(before.furniture);
  await clearSounds(page);
  await page.getByRole('button', { name: 'Accept all' }).click();
  await ask.getByRole('button', { name: 'Yes, replace it' }).click();

  await expect(page.getByRole('heading', { name: 'Living room is done' })).toBeVisible();
  await expect.poll(() => sounds(page)).toContain(TAP); // the sound plays a moment after the screen changes
  const after = await layoutOf(page);
  const inRoom = (l: HomeLayout, id: string) => l.furniture.filter((f) => f.roomId === id);
  expect(inRoom(after, 'living').map((f) => f.kind)).toEqual(['sofa', 'coffee_table', 'plant']);
  // The other rooms are untouched, and every lamp linked to a light is still there.
  expect(after.furniture.filter((f) => f.roomId !== 'living')).toEqual(before.furniture.filter((f) => f.roomId !== 'living'));
  expect(after.rooms).toEqual(before.rooms);
  expect(after.walls).toEqual(before.walls);
  for (const f of before.fixtures.filter((x) => x.hueLightId)) expect(after.fixtures).toContainEqual(f);
  expect(after.fixtures.filter((f) => f.roomId === 'living' && !f.hueLightId).map((f) => f.kind)).toEqual(['pendant']);
  await expect.poll(() => api.puts.at(-1)?.furniture.filter((f) => f.roomId === 'living').length).toBe(3);
  await shot(page, info, 'retake-done');

  // One undo step puts the room back as it was.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await layoutOf(page)).furniture).toEqual(before.furniture);
  expect((await layoutOf(page)).fixtures).toEqual(before.fixtures);
  await page.getByRole('button', { name: 'Open the Plan' }).click();
  await expect(page).toHaveURL(/\/plan$/);
  expect(errors).toEqual([]);
});

test('retake one room: a failed read keeps the photos and offers Try again', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { failRoomReads: 1 });
  await retakeLiving(page, info);
  await page.locator('input[type=file][capture=environment]').setInputFiles(await roomPhoto(page));
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'The AI is busy right now. Try again in a minute.' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => sounds(page)).toContain(BUZZ); // the sound plays a moment after the screen changes
  const again = page.getByRole('button', { name: 'Try again' });
  expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await again.click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(api.roomReads).toHaveLength(2);
  expect(api.roomReads[1]!.photoIds).toEqual(api.roomReads[0]!.photoIds);
  await page.getByRole('button', { name: 'Accept all' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, replace it' }).click();
  await expect(page.getByRole('heading', { name: 'Living room is done' })).toBeVisible();
  expect((await layoutOf(page)).furniture.filter((f) => f.roomId === 'living').map((f) => f.kind)).toEqual(['sofa', 'coffee_table', 'plant']);
  expect(errors).toEqual([]);
});

// ---- look back, choose, save (docs/LAYOUT-IMPORT.md "Look back, choose, save") ------------------------------------------

test('look back in the tour: Back, the row of shots, and each photo full screen with the arrows', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  await deployed(page);
  await retakeLiving(page, info);
  const count = page.locator('.imp-tour-count');
  const camera = page.locator('input[type=file][capture=environment]');
  const back = page.getByRole('button', { name: 'Back', exact: true });
  await expect(back).toBeDisabled(); // nothing before the first photo
  await camera.setInputFiles(await roomPhoto(page));
  await page.getByRole('button', { name: 'Next' }).click();
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1200, h: 1600, photo: true }) });
  await expect(page.getByRole('img', { name: 'Photo 2 of the Living room' })).toBeVisible();
  // Back: the photo before, big enough to judge it.
  await back.click();
  await expect(count).toHaveText(/^Living room 1 of 1 · photo 1 of \d+$/);
  const big = page.getByRole('img', { name: 'Photo 1 of the Living room' });
  await expect(big).toBeVisible();
  expect((await big.boundingBox())!.height).toBeGreaterThanOrEqual(150);
  // The row: one square per shot, the current one marked, each at least 48 px; it scrolls sideways.
  const strip = page.getByRole('list', { name: 'Photos of the Living room' });
  const squares = strip.getByRole('button');
  const total = Number((await count.textContent())!.match(/of (\d+)$/)![1]);
  await expect(squares).toHaveCount(total);
  await expect(strip.locator('[aria-current="step"]')).toHaveAccessibleName('Photo 1, taken');
  for (const b of [await squares.nth(0).boundingBox(), await squares.nth(total - 1).boundingBox()]) {
    expect(b!.width).toBeGreaterThanOrEqual(48);
    expect(b!.height).toBeGreaterThanOrEqual(48);
  }
  expect(await strip.evaluate((e) => getComputedStyle(e).overflowX)).toBe('auto');
  expect(await squares.nth(0).evaluate((e) => getComputedStyle(e).cursor)).toBe('default');
  await strip.getByRole('button', { name: 'Photo 4, not taken yet' }).click();
  await expect(count).toHaveText(/photo 4 of/);
  await expect(page.getByRole('button', { name: 'Take the photo' })).toBeVisible();
  await strip.getByRole('button', { name: 'Photo 2, taken' }).click();
  await expect(count).toHaveText(/photo 2 of/);
  await shot(page, info, 'look-back');
  // Full screen: Previous and Next (and the arrow keys) go through this room's photos; Close stays on the one shown.
  await page.getByRole('button', { name: 'See it full screen' }).click();
  const viewer = page.getByRole('dialog', { name: 'Photo 2 of the Living room' });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('figcaption')).toHaveText('Photo 2 · 2 of 2 taken');
  await expect(viewer.getByRole('button', { name: 'Next' })).toBeDisabled();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('dialog', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Previous' })).toBeDisabled();
  await page.getByRole('dialog').getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('dialog', { name: 'Photo 2 of the Living room' })).toBeVisible();
  await shot(page, info, 'look-back-viewer');
  await page.keyboard.press('ArrowLeft');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(count).toHaveText(/photo 1 of/);
  // Tapping the photo itself opens it too.
  await big.click();
  await expect(page.getByRole('dialog', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Back to the photos from the Furniture step: a look costs no read, a photo taken again is read once', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page);
  await retakeLiving(page, info);
  const camera = page.locator('input[type=file][capture=environment]');
  await camera.setInputFiles(await roomPhoto(page));
  await page.getByRole('button', { name: 'Next' }).click();
  await camera.setInputFiles(await roomPhoto(page));
  await expect(page.getByRole('img', { name: 'Photo 2 of the Living room' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(api.roomReads).toHaveLength(1);
  const first = api.roomReads[0]!.photoIds;
  expect(first).toHaveLength(2);

  // Back to the photos: the tour on this room again, with both photos.
  const backTo = page.getByRole('button', { name: 'Back to the photos' });
  expect((await backTo.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await shot(page, info, 'back-to-photos');
  await backTo.click();
  await expect(page.locator('.imp-tour-count')).toHaveText(/^Living room 1 of 1 · photo 1 of \d+$/);
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.getByRole('list', { name: 'Photos of the Living room' }).getByRole('button', { name: 'Photo 2, taken' }).click();
  await expect(page.getByRole('img', { name: 'Photo 2 of the Living room' })).toBeVisible();
  // Only looked: no new read, the same answer.
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(api.roomReads).toHaveLength(1);
  const keeps = api.kept.calls.length;

  // Back again, photo 2 taken again: the room is kept again with the new photo and read once more.
  await page.getByRole('button', { name: 'Back to the photos' }).click();
  await page.getByRole('list', { name: 'Photos of the Living room' }).getByRole('button', { name: 'Photo 2, taken' }).click();
  const two = page.getByRole('img', { name: 'Photo 2 of the Living room' });
  const before = await two.getAttribute('src');
  await camera.setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1200, h: 1600, photo: true }) });
  await expect(two).not.toHaveAttribute('src', before!);
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(api.roomReads).toHaveLength(2);
  const second = api.roomReads[1]!.photoIds;
  expect(second).toHaveLength(2);
  expect(second[0]).toBe(first[0]);
  expect(second[1]).not.toBe(first[1]);
  // The new set took the place of the old one (one PUT), not added to it.
  expect(api.kept.calls.slice(keeps).map((c) => c.method)).toEqual(['PUT']);
  await page.getByRole('button', { name: 'Accept all' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Yes, replace it' }).click();
  await expect(page.getByRole('heading', { name: 'Living room is done' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('a room sent again while its first read runs: one PUT with the whole new set, the older answer dropped', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { holdRoomReads: true });
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Use this layout' }).click();
  await startTour(page, info);
  const count = page.locator('.imp-tour-count');
  const camera = page.locator('input[type=file][capture=environment]');
  await camera.setInputFiles(await roomPhoto(page));
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  const living = Number((await count.textContent())!.match(/of (\d+)$/)![1]);
  for (let i = 2; i <= living; i++) {
    await expect(count).toHaveText(new RegExp(`^Living room 1 of 2 · photo ${i} of `));
    await page.getByRole('button', { name: 'Skip this photo' }).click();
  }
  await expect(count).toHaveText(/^Bedroom 2 of 2 · photo 1 of/);
  await expect.poll(() => api.roomReads.length).toBe(1); // the living room is being read (held)
  const keeps = api.kept.calls.length;
  // Back into the living room's last shot, a photo there, and on: the room goes again with both photos.
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(count).toHaveText(/^Living room 1 of 2/);
  await camera.setInputFiles(await roomPhoto(page));
  await expect(page.getByRole('button', { name: 'Next' })).toBeVisible();
  await page.getByRole('button', { name: 'Next' }).click();
  await expect(count).toHaveText(/^Bedroom 2 of 2/);
  await expect.poll(() => api.roomReads.length).toBe(2);
  expect(api.roomReads[1]!.photoIds).toHaveLength(2);
  expect(api.roomReads[1]!.photoIds[0]).toBe(api.roomReads[0]!.photoIds[0]);
  // One PUT: the whole new set took the place of the first one (never a POST on top of it).
  const again = api.kept.calls.slice(keeps);
  expect(again.map((c) => c.method)).toEqual(['PUT']);
  expect(again[0]!.photos!.map((p) => p.photoId)).toEqual(api.roomReads[1]!.photoIds);
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  // The newer read answers first; the review shows it.
  const [first, second] = [...api.held];
  api.held.delete(second!);
  await expect(page.getByText('Read 2.')).toBeVisible({ timeout: 30_000 });
  // Then the older one answers late: dropped, the review still shows the newer one.
  api.held.delete(first!);
  await expect.poll(() => api.answered, { timeout: 30_000 }).toContain(first!);
  await page.waitForTimeout(500);
  await expect(page.getByText('Read 2.')).toBeVisible();
  await expect(page.getByText('Read 1.')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Back to the photos keeps the Furniture step as it was and the photo Lumen asked for', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { askPhoto: true });
  await retakeLiving(page, info);
  const camera = page.locator('input[type=file][capture=environment]');
  await camera.setInputFiles(await roomPhoto(page));
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  // On the Furniture step: the plant removed, and the photo Lumen asked for taken.
  await page.getByRole('button', { name: 'Remove Plant' }).click();
  const asks = page.getByTestId('missing-photos');
  const takeIt = asks.locator('button, label').filter({ hasText: 'Take this photo' });
  if (isPhone(info)) await takeIt.locator('input[type=file]').setInputFiles(await roomPhoto(page));
  else {
    await takeIt.click();
    const sheet = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Use my phone' }) });
    await sheet.locator('input[type=file]').setInputFiles(await roomPhoto(page));
  }
  await expect(asks.getByText('You took this one')).toBeVisible();
  const asked = api.kept.calls.at(-1)!;
  expect(asked.method).toBe('POST');
  const askedId = asked.photos![0]!.photoId;

  // Only a look at the photos: everything on the Furniture step is as it was, and only the press itself is heard.
  await page.getByRole('button', { name: 'Back to the photos' }).click();
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.waitForTimeout(100); // two presses within 60 ms are one tap
  await clearSounds(page);
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: 'Put Plant back' })).toBeVisible({ timeout: 30_000 });
  await expect(asks.getByText('You took this one')).toBeVisible();
  expect(api.roomReads).toHaveLength(1);
  await page.waitForTimeout(500);
  expect((await sounds(page)).filter((v) => v === TAP || v === BUZZ)).toEqual([TAP]);

  // Photo 1 taken again: the room's new set (one PUT) still has the photo Lumen asked for, after the tour's.
  await page.getByRole('button', { name: 'Back to the photos' }).click();
  const one = page.getByRole('img', { name: 'Photo 1 of the Living room' });
  const before = await one.getAttribute('src');
  await camera.setInputFiles(await roomPhoto(page));
  await expect(one).not.toHaveAttribute('src', before!);
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(api.roomReads).toHaveLength(2);
  const put = api.kept.calls.at(-1)!;
  expect(put.method).toBe('PUT');
  expect(put.photos!.map((p) => p.source)).toEqual(['tour', 'missing']);
  expect(put.photos![1]!.photoId).toBe(askedId);
  expect(api.roomReads[1]!.photoIds).toHaveLength(2);
  // A new read: that room's review starts again from it.
  await expect(page.getByRole('button', { name: 'Remove Plant' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('choose several photos: they fill this shot and the empty ones after it, in order, then become added photos', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page);
  await retakeLiving(page, info);
  const count = page.locator('.imp-tour-count');
  const total = Number((await count.textContent())!.match(/of (\d+)$/)![1]);
  const strip = page.getByRole('list', { name: 'Photos of the Living room' });
  // Photo 1 taken with the camera; then from the last shot, three chosen: the last shot, then two added on the end.
  await page.locator('input[type=file][capture=environment]').setInputFiles(await roomPhoto(page));
  const one = page.getByRole('button', { name: 'Choose a photo' });
  expect((await page.locator('label.imp-choose').first().boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await expect(one).toHaveAttribute('accept', 'image/*');
  expect(await one.getAttribute('capture')).toBeNull();
  await strip.getByRole('button', { name: `Photo ${total}, not taken yet` }).click();
  await page.locator('input[type=file][multiple]').setInputFiles([
    { name: 'a.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) },
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1200, h: 1600, photo: true }) },
    { name: 'c.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1400, h: 1400, photo: true }) },
  ]);
  await expect(page.getByTestId('tour-note')).toHaveText('3 photos added.');
  await expect.poll(() => sounds(page)).toContain(TAP);
  await expect(count).toHaveText(`Living room 1 of 1 · photo ${total} of ${total + 2}`);
  await expect(strip.getByRole('button')).toHaveCount(total + 2);
  await expect(strip.getByRole('button', { name: /, taken$/ })).toHaveCount(4);
  for (const i of [1, total, total + 1, total + 2]) await expect(strip.getByRole('button', { name: `Photo ${i}, taken` })).toBeVisible();
  await shot(page, info, 'choose-several');
  // Then from photo 2, two more: photo 2 and photo 3 (the next empty ones), in the order they were chosen.
  await strip.getByRole('button', { name: 'Photo 2, not taken yet' }).click();
  const ups = api.s3.length;
  await page.locator('input[type=file][multiple]').setInputFiles([
    { name: 'd.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) },
    { name: 'e.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) },
  ]);
  await expect(page.getByTestId('tour-note')).toHaveText('2 photos added.');
  await expect(strip.getByRole('button', { name: 'Photo 3, taken' })).toBeVisible();
  const dIds = api.s3.slice(ups).map((x) => x.url.match(/\/(p_\d+)\.jpg/)![1]!);
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  // One read with all six, in shot order: 1, 2 and 3 (d, e), the last planned one, then the two added.
  const read = api.roomReads[0]!.photoIds;
  expect(read).toHaveLength(6);
  expect(read.slice(1, 3)).toEqual(dIds);
  const keep = api.kept.calls.at(-1)!;
  expect(keep.photos!.map((p) => p.source)).toEqual(['tour', 'tour', 'tour', 'tour', 'added', 'added']);
  // Every chosen photo went up re-encoded like a taken one.
  for (const p of api.s3.slice(-5)) expect(p.body.includes(Buffer.from('Exif'))).toBe(false);
  expect(errors).toEqual([]);
});

test('Save to my phone: the photo taken here goes to the share sheet; the whole room from the end', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phones only: a computer has no camera roll to save to');
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: string[][] };
    w.__shared = [];
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d: { files?: File[] }) => !!d.files?.length });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: { files: File[] }) => { w.__shared.push(d.files.map((f) => `${f.name} ${f.type} ${f.size}`)); } });
  });
  await deployed(page);
  await retakeLiving(page, info);
  await expect(page.getByText("Tip: photos taken here aren't kept on your phone. Tap Save to my phone, or take them with the Camera app and choose them here.")).toBeVisible();
  const photo = await roomPhoto(page);
  await page.locator('input[type=file][capture=environment]').setInputFiles(photo);
  const save = page.getByRole('button', { name: 'Save to my phone' });
  await expect(save).toBeVisible();
  expect((await save.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await save.click();
  const shared = () => page.evaluate(() => (window as unknown as { __shared: string[][] }).__shared);
  // The photo as the camera gave it (not the smaller copy that went up), named after the room and the shot.
  await expect.poll(shared).toEqual([[`living-room-1.jpg image/jpeg ${photo.buffer.length}`]]);
  // A chosen photo is on the phone already: no Save for it.
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Choose a photo' }).setInputFiles(await roomPhoto(page));
  await expect(page.getByRole('img', { name: 'Photo 2 of the Living room' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save to my phone' })).toHaveCount(0);
  // At the end of the room, and full screen: every photo of the room taken here.
  const total = Number((await page.locator('.imp-tour-count').textContent())!.match(/of (\d+)$/)![1]);
  await page.getByRole('list', { name: 'Photos of the Living room' }).getByRole('button', { name: `Photo ${total}, not taken yet` }).click();
  await page.locator('input[type=file][capture=environment]').setInputFiles(await roomPhoto(page));
  const all = page.getByRole('button', { name: "Save this room's photos to my phone (2)" });
  await expect(all).toBeVisible();
  await shot(page, info, 'save-to-phone');
  await all.click();
  await expect.poll(async () => (await shared()).at(-1)?.map((f) => f.split(' ')[0])).toEqual(['living-room-1.jpg', `living-room-${total}.jpg`]);
  await page.getByRole('button', { name: 'See it full screen' }).click();
  await page.getByRole('dialog').getByRole('button', { name: "Save this room's photos to my phone (2)" }).click();
  await expect.poll(async () => (await shared()).length).toBe(3);
  expect(errors).toEqual([]);
});

// ---- the daily AI-read budget and scan reuse (docs/LAYOUT-IMPORT.md "Cost guards") ----------------------------------

const planFile = async (page: Page) => ({ name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page) });
const scansCreated = (api: Api) => api.calls.filter((c) => c === 'POST /import/scans').length;

test('one scan for the whole visit and the next: retries and coming back do not make new scans', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { failPlanReads: ['ai_timeout'] });
  await page.goto('/plan/import');
  // The first read fails: the reason in plain words, and tracing by hand still there.
  await page.locator('label.imp-file input[type=file]').setInputFiles(await planFile(page));
  await expect(page.getByRole('alert')).toContainText('The AI took too long to answer. Try again.', { timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Trace it by hand' })).toBeVisible();
  await expect.poll(() => sounds(page)).toContain(BUZZ); // the sound plays a moment after the screen changes
  await shot(page, info, 'read-failed');
  // Try again on the same picture: the same scan, and the plan is not uploaded twice.
  await page.getByLabel('How long is the line?').fill('1000');
  await page.getByRole('button', { name: 'Read my plan' }).click();
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  expect(api.planReads).toHaveLength(2);
  expect(api.planReads[1]!.photoId).toBe(api.planReads[0]!.photoId);
  expect(api.uploads.filter((u) => u.kind === 'plan')).toHaveLength(1);
  // Leave and come back (a reload too): still the same scan.
  await page.locator('.imp-back').click();
  await expect(page).toHaveURL(/\/plan$/);
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles(await planFile(page));
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  expect(api.planReads).toHaveLength(3);
  expect(scansCreated(api)).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem('lumen.import.scan'))).toBe('s_test');
  expect(errors).toEqual([]);
});

test('a read the AI turns away because it is not switched on leaves only tracing by hand', async ({ page }) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { failPlanReads: ['ai_not_connected'] });
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles(await planFile(page));
  await expect(page.getByText("The AI isn't switched on in AWS yet.")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => sounds(page)).toContain(BUZZ);
  // No second read to offer: it could only fail the same way.
  await expect(page.getByRole('button', { name: 'Read my plan' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Trace it by hand' })).toBeVisible();
  expect(api.planReads).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('a scan the API no longer has is made again, once', async ({ page }) => {
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    sessionStorage.setItem('lumen.import.scan', 's_gone');
  });
  const api = await deployed(page);
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles(await planFile(page));
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  expect(api.calls.filter((c) => c.startsWith('POST /import/scans/s_gone'))).toHaveLength(1);
  expect(scansCreated(api)).toBe(1);
  expect(api.planReads).toHaveLength(1);
  expect(await page.evaluate(() => sessionStorage.getItem('lumen.import.scan'))).toBe('s_test');
  expect(errors.filter((e) => !/404/.test(e))).toEqual([]);
});

const tourWithAPhoto = async (page: Page, info: TestInfo) => {
  await page.goto('/plan/import');
  await page.locator('label.imp-file input[type=file]').setInputFiles(await planFile(page));
  await expect(page.getByRole('group', { name: 'What Lumen found on your plan' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: 'Use this layout' }).click();
  await startTour(page, info); // the computer's own camera, not the phone's QR code
  await page.locator('input[type=file][capture=environment]').setInputFiles({ name: 'room.jpg', mimeType: 'image/jpeg', buffer: await generatedPlan(page, { w: 1600, h: 1200, photo: true }) });
};
const storedScan = (page: Page) => page.evaluate(() => sessionStorage.getItem('lumen.import.scan'));

test('a scan that has taken all its photos: the photo goes on a new scan, the room is read there, and the end lets go of it', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { fullScan: 'photo_limit' });
  await tourWithAPhoto(page, info);
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  expect(await storedScan(page)).toBe('s_test2');
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  // The photo is kept from the new scan, and the read counts on it.
  expect(api.kept.calls.map((c) => `${c.method} ${c.scanId}`)).toEqual(['PUT s_test2']);
  expect(api.readScans).toEqual(['s_test2']);
  await page.getByRole('button', { name: 'Accept all' }).click();
  await expect(page.getByRole('heading', { name: 'Your home is ready' })).toBeVisible();
  // The flow is over: the next import in this tab starts on a new scan.
  await expect.poll(() => storedScan(page)).toBeNull();
  expect(errors.filter((e) => !/429/.test(e))).toEqual([]);
});

test('a scan that has had all its room reads is let go: the next import starts a new one', async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors = watchErrors(page, { ignore: /409|Conflict/ });
  const api = await deployed(page, { fullScan: 'room_read_limit' });
  await tourWithAPhoto(page, info);
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Lumen has looked at enough rooms for this scan.' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => storedScan(page)).toBeNull();
  // Not before the new layout is saved (the save waits 800 ms): leaving sends it at once, the page goes before the answer
  // comes, and WebKit prints that as an error.
  await expect.poll(() => api.puts.length).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().layout.version)).toBe(api.layout.version);
  // Back later in the same tab: a new scan, and its rooms are read.
  await tourWithAPhoto(page, info);
  await expect(page.getByRole('img', { name: 'Photo 1 of the Living room' })).toBeVisible();
  expect(await storedScan(page)).toBe('s_test2');
  await page.getByRole('button', { name: 'Stop the photo tour' }).click();
  await expect(page.getByRole('button', { name: /^Sofa/ })).toBeVisible({ timeout: 30_000 });
  expect(api.readScans).toEqual(['s_test', 's_test2']);
  expect(errors.filter((e) => !/429/.test(e))).toEqual([]);
});

test.describe('today\'s AI reads used up', () => {
  test.use({ timezoneId: 'Europe/Stockholm' });

  test('the first screen says when more come, and tracing by hand still works', async ({ page }, info) => {
    const errors = watchErrors(page, { ignore: /409|Conflict/ });
    const api = await deployed(page, { readsToday: 40, readsPerDay: 40 });
    await page.goto('/plan/import');
    // Reads start again at midnight UTC: 01:00 in Stockholm in winter.
    await expect(page.getByTestId('out-of-reads')).toContainText("You've used today's AI reads. More at 01:00.");
    await expect(page.getByTestId('cost')).toHaveCount(0);
    await shot(page, info, 'out-of-reads');
    await page.locator('label.imp-file input[type=file]').setInputFiles(await planFile(page));
    await expect(page.getByRole('group', { name: 'Your floor plan with the measuring line' })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Read my plan' })).toHaveCount(0);
    await page.getByLabel('How long is the line?').fill('1000');
    const trace = page.getByRole('button', { name: 'Trace it by hand' });
    await expect(trace).toBeEnabled();
    await trace.click();
    await expect(page).toHaveURL(/\/plan$/);
    expect(api.calls.some((c) => c.endsWith('/plan-read'))).toBe(false);
    expect(errors).toEqual([]);
  });

  test('when the API turns a read away, the same plain words, and tracing stays', async ({ page }) => {
    const errors = watchErrors(page, { ignore: /409|Conflict/ });
    await deployed(page, { readsLeft: 0 });
    await page.goto('/plan/import');
    await expect(page.getByTestId('cost')).toBeVisible();
    await page.locator('label.imp-file input[type=file]').setInputFiles(await planFile(page));
    await expect(page.getByTestId('out-of-reads')).toContainText("You've used today's AI reads. More at 01:00.", { timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Read my plan' })).toHaveCount(0);
    await page.getByLabel('How long is the line?').fill('1000');
    await expect(page.getByRole('button', { name: 'Trace it by hand' })).toBeEnabled();
    expect(errors.filter((e) => !/429/.test(e))).toEqual([]);
  });
});

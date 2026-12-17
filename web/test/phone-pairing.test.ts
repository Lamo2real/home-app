import qrcode from 'qrcode-generator';
import { describe, expect, it, vi } from 'vitest';
import type { HomeLayout } from '../../shared/contract';
import {
  CODE_GONE_TEXT, codeIsGone, createPairingApi, createSnapApi, phoneProgress, phoneTourBody, qrPath, roomsToRead, SNAP_KEY, snapErrorText, snapUrl,
  takeSnapCode, wantsPhone,
} from '../src/lib/phone-pairing';
import type { RoomShots } from '../src/lib/shot-planner';

const CODE = 'AbCdEfGhIjKlMnOpQrSt_-';
const shot = { kind: 'corner' as const, stand: [0.4, 0.4] as [number, number], look: [5.6, 4.1] as [number, number], text: 'Stand in the corner with the dot.' };
const TOUR: RoomShots[] = [
  { roomId: 'r1', shots: [shot, shot, shot] },
  { roomId: 'r2', shots: [shot, shot] },
];

describe('phone camera: what goes to the phone', () => {
  it('sends only the shot list, room outlines and names, and wall lines', () => {
    const layout = {
      version: 1, placeholder: false,
      rooms: [{ id: 'r1', name: 'Living room', archetype: 'living_room', polygon: [[0, 0], [6.123456, 0], [6, 4.5], [0, 4.5]], hueRoomId: 'hue-1', floor: 'wood' }],
      walls: [{ a: [0, 0], b: [6, 0], thickness: 0.2, height: 2.5, openings: [{ at: 1, width: 0.9, kind: 'door' }] }],
      furniture: [{ id: 'f1' }], fixtures: [{ id: 'l1' }], north: 12,
    } as unknown as HomeLayout;
    const body = phoneTourBody(layout, [{ roomId: 'r1', shots: [{ ...shot, stand: [0.40004, 0.4] }] }]);
    expect(body).toEqual({
      tour: [{ roomId: 'r1', shots: [{ ...shot, stand: [0.4, 0.4] }] }],
      plan: {
        rooms: [{ id: 'r1', name: 'Living room', archetype: 'living_room', polygon: [[0, 0], [6.123, 0], [6, 4.5], [0, 4.5]] }],
        walls: [{ a: [0, 0], b: [6, 0], thickness: 0.2 }],
      },
    });
    expect(JSON.stringify(body)).not.toMatch(/hue|furniture|fixtures|north|openings|floor/);
  });

  it('puts the code after the #, never in the path or query', () => {
    expect(snapUrl('https://lumen.example', CODE)).toBe(`https://lumen.example/snap#${CODE}`);
  });
});

describe('phone camera: computer or phone', () => {
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36';
  const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1';
  const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36';
  it('a computer shows the QR code', () => {
    expect(wantsPhone({ coarsePointer: false, ua: MAC })).toBe(true);
  });
  it('a phone or tablet goes straight to its own camera', () => {
    expect(wantsPhone({ coarsePointer: true, ua: IPHONE, maxTouchPoints: 5 })).toBe(false);
    expect(wantsPhone({ coarsePointer: false, ua: IPHONE, maxTouchPoints: 5 })).toBe(false);
    expect(wantsPhone({ coarsePointer: true, ua: ANDROID })).toBe(false);
    // An iPad says it is a Mac, but has touch.
    expect(wantsPhone({ coarsePointer: true, ua: MAC.replace('Chrome/143.0 ', 'Version/19.0 '), maxTouchPoints: 5 })).toBe(false);
  });
});

describe('phone camera: rooms to read', () => {
  const photos = [
    { room: 0, shot: 1, photoId: 'p_b', url: 'u' },
    { room: 0, shot: 0, photoId: 'p_a', url: 'u' },
    { room: 1, shot: 0, photoId: 'p_c', url: 'u' },
  ];
  it('reads a room once the phone moved past it, in shot order', () => {
    expect(roomsToRead({ at: { room: 0, shot: 2 }, done: false, photos }, TOUR, new Map())).toEqual([]);
    expect(roomsToRead({ at: { room: 1, shot: 0 }, done: false, photos }, TOUR, new Map())).toEqual([{ index: 0, roomId: 'r1', photoIds: ['p_a', 'p_b'], byShot: ['p_a', 'p_b'], signature: '0=p_a|1=p_b' }]);
  });
  it('reads every room left when the phone is done or the owner presses Continue, never twice', () => {
    expect(roomsToRead({ at: { room: 1, shot: 1 }, done: true, photos }, TOUR, new Map([[0, '0=p_a|1=p_b']]))).toEqual([{ index: 1, roomId: 'r2', photoIds: ['p_c'], byShot: ['p_c'], signature: '0=p_c' }]);
    expect(roomsToRead({ at: { room: 0, shot: 0 }, done: false, photos: [] }, TOUR, new Map(), true).map((r) => r.photoIds)).toEqual([[], []]);
    // A skipped shot leaves a gap, so each photo keeps its own shot's words.
    const gap = roomsToRead({ at: { room: 1, shot: 0 }, done: false, photos: [{ room: 0, shot: 2, photoId: 'p_z', url: 'u' }] }, TOUR, new Map());
    expect(gap[0]!.byShot).toEqual([undefined, undefined, 'p_z']);
  });
  it('a room the phone went back to is sent again only when its photos changed, and once it left it', () => {
    const sent = new Map([[0, '0=p_a|1=p_b']]);
    // Back in room 0, looking only: nothing to read, also after leaving it again.
    expect(roomsToRead({ at: { room: 0, shot: 1 }, done: false, photos }, TOUR, sent)).toEqual([]);
    expect(roomsToRead({ at: { room: 1, shot: 0 }, done: false, photos }, TOUR, sent)).toEqual([]);
    // A photo taken again there: not while the phone is still in the room, then once.
    const retaken = photos.map((p) => (p.photoId === 'p_b' ? { ...p, photoId: 'p_b2' } : p));
    expect(roomsToRead({ at: { room: 0, shot: 1 }, done: false, photos: retaken }, TOUR, sent)).toEqual([]);
    expect(roomsToRead({ at: { room: 1, shot: 0 }, done: false, photos: retaken }, TOUR, sent).map((r) => [r.index, r.photoIds])).toEqual([[0, ['p_a', 'p_b2']]]);
    expect(roomsToRead({ at: { room: 0, shot: 0 }, done: true, photos: retaken }, TOUR, new Map([[0, '0=p_a|1=p_b2'], [1, '0=p_c']]))).toEqual([]);
  });
  it('says where the phone is', () => {
    const name = (id: string) => (id === 'r1' ? 'Living room' : "Emma's room");
    expect(phoneProgress({ at: { room: 1, shot: 1 } }, TOUR, name)).toBe("Emma's room · room 2 of 2 · photo 2 of 2");
    expect(phoneProgress({ at: { room: 5, shot: 0 } }, TOUR, name)).toBe('');
    // On a photo the owner added past the planned ones.
    expect(phoneProgress({ at: { room: 1, shot: 3 } }, TOUR, name)).toBe("Emma's room · room 2 of 2 · photo 4 of 4");
  });
});

describe('phone camera: the QR code', () => {
  it('draws exactly the dark modules of the code', () => {
    const text = `https://lumen.example/snap#${CODE}`;
    const { size, d } = qrPath(text);
    const qr = qrcode(0, 'M');
    qr.addData(text, 'Byte');
    qr.make();
    expect(size).toBe(qr.getModuleCount());
    let dark = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (qr.isDark(y, x)) dark++;
    // Each run is "M x y h n v1 h -n z": the runs' lengths add up to the dark modules.
    const runs = [...d.matchAll(/M(\d+) (\d+)h(\d+)/g)];
    expect(runs.reduce((n, m) => n + Number(m[3]), 0)).toBe(dark);
    for (const m of runs) expect(qr.isDark(Number(m[2]), Number(m[1]))).toBe(true);
  });
});

describe('phone camera: the phone page', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
  };
  it('takes the code off the address bar and keeps it for this tab', () => {
    const s = store();
    const clear = vi.fn();
    expect(takeSnapCode({ hash: `#${CODE}` }, s, clear)).toBe(CODE);
    expect(clear).toHaveBeenCalledOnce();
    expect(s.m.get(SNAP_KEY)).toBe(CODE);
    expect(takeSnapCode({ hash: '' }, s, clear)).toBe(CODE); // a reload
    expect(takeSnapCode({ hash: '#nope' }, store(), clear)).toBeNull();
  });

  it('sends the code in the body only, without credentials, and uploads the exact bytes', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const f = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/snap/uploads')) {
        return new Response(JSON.stringify({ upload: { photoId: 'p_0000000000000001', method: 'PUT', url: 'https://bucket.s3.eu-north-1.amazonaws.com/scans/s/photo/p.jpg?sig', headers: { 'Content-Type': 'image/jpeg' } } }));
      }
      return new Response(JSON.stringify({ ok: true }));
    });
    const api = createSnapApi('/api', CODE, f as unknown as typeof fetch);
    const id = await api.sendPhoto(new Blob([new Uint8Array([0xff, 0xd8, 1, 2, 3])], { type: 'image/jpeg' }), { room: 1, shot: 0 });
    expect(id).toBe('p_0000000000000001');
    expect(calls.map((c) => c.url)).toEqual(['/api/snap/uploads', 'https://bucket.s3.eu-north-1.amazonaws.com/scans/s/photo/p.jpg?sig', '/api/snap/photos']);
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ bytes: 5, code: CODE });
    expect(JSON.parse(calls[2]!.init.body as string)).toEqual({ photoId: 'p_0000000000000001', room: 1, shot: 0, code: CODE });
    for (const c of [calls[0]!, calls[2]!]) {
      expect(c.init.credentials).toBe('omit');
      expect(JSON.stringify(c.init.headers)).not.toMatch(/Authorization/i);
      expect(c.url).not.toContain(CODE);
    }
    expect((calls[1]!.init.body as Uint8Array).length).toBe(5);
  });

  it('turns API errors into plain words', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: { code: 'pairing_expired', message: 'old' } }), { status: 410 }));
    const api = createSnapApi('/api', CODE, f as unknown as typeof fetch);
    const err = await api.session().catch((e: unknown) => e);
    expect(codeIsGone(err)).toBe(true);
    expect(snapErrorText(err)).toBe(CODE_GONE_TEXT);
    expect(snapErrorText({ code: 'no_pairing' })).toBe('This code has run out. On your computer, tap Show a new code and scan it again.');
    expect(codeIsGone({ code: 'network' })).toBe(false);
  });

  it("tries again after API Gateway's shared throttle, then says it in plain words", async () => {
    const waits: number[] = [];
    const busy = () => new Response(JSON.stringify({ message: 'Too Many Requests' }), { status: 429 });
    const f = vi.fn(async () => busy());
    const api = createSnapApi('/api', CODE, f as unknown as typeof fetch, async (ms) => { waits.push(ms); });
    const err = await api.session().catch((e: unknown) => e);
    expect(f).toHaveBeenCalledTimes(4);
    expect(waits).toEqual([1000, 2000, 4000]);
    expect(snapErrorText(err)).toBe('Too many people are sending right now. Wait a moment and try again.');
    expect(snapErrorText({ status: 429, message: 'Too Many Requests' })).not.toContain('Too Many Requests');
    expect(codeIsGone(err)).toBe(false);
    // A throttled call that then gets through just works.
    const g = vi.fn().mockResolvedValueOnce(busy()).mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await createSnapApi('/api', CODE, g as unknown as typeof fetch, async () => {}).move({ room: 0, shot: 1 });
    expect(g).toHaveBeenCalledTimes(2);
    // Our own 429 (too many calls on one code) is final.
    const h = vi.fn(async () => new Response(JSON.stringify({ error: { code: 'pairing_busy', message: 'x' } }), { status: 429 }));
    const e2 = await createSnapApi('/api', CODE, h as unknown as typeof fetch, async () => {}).session().catch((e: unknown) => e);
    expect(h).toHaveBeenCalledTimes(1);
    expect(codeIsGone(e2)).toBe(true);
  });
});

describe('phone camera: the computer side', () => {
  it('makes, reads and stops a code through the signed-in API', async () => {
    const request = vi.fn(async (_m: string, _p: string) => ({ pairing: { code: CODE, status: 'waiting' } }));
    const api = createPairingApi({ request: request as never });
    await api.create('s_1', { tour: TOUR, plan: { rooms: [], walls: [] } });
    await api.get('s_1');
    await api.stop('s_1');
    expect(request.mock.calls.map((c) => `${c[0]} ${c[1]}`)).toEqual([
      'POST /import/scans/s_1/pairing', 'GET /import/scans/s_1/pairing', 'DELETE /import/scans/s_1/pairing',
    ]);
  });
});

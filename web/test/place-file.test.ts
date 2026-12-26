/** Reading the place file (docs/PLACE.md "The place file"): made-up files only. Every .zip is built here, byte by byte. */
import { describe, expect, it } from 'vitest';
import { PLACE_LIMITS, type PlaceData } from '../../shared/contract';
import { DEMO_HOUSE } from '../src/engine/house/demo-house';
import { canBuild, cleanPicture, madeElsewhere, readPlaceFolder, readPlaceZip } from '../src/lib/place-file';
import { seeText } from '../src/ui/settings/PlaceFile';

// The web types have no Node typings, so the module names are built at run time.
const node = <T>(name: string) => import(/* @vite-ignore */ ['node', name].join(':')) as Promise<T>;
const { crc32, deflateRawSync } = await node<{ crc32(b: Uint8Array): number; deflateRawSync(b: Uint8Array): Uint8Array }>('zlib');
const { readFileSync } = await node<{ readFileSync(path: string, enc: 'utf8'): string }>('fs');

type Bytes = number[] | string | Uint8Array;
/** Numbers, Latin-1 text and other bytes, joined. */
const u8 = (...parts: Bytes[]) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : [...p])));
const text = (b: Uint8Array) => Array.from(b, (n) => String.fromCharCode(n)).join('');
const u16 = (n: number) => [n & 255, (n >>> 8) & 255], u32 = (n: number) => [...u16(n), ...u16(n >>> 16)];

type Zipped = { name: string; body: Bytes; method?: number; flags?: number; size?: number; crc?: number };

/** A .zip of `files`; a file can claim another size, checksum, flag or way of packing than it has. */
function zip(files: Zipped[], end: { count?: number } = {}): Blob {
  const parts: Uint8Array[] = [], list: Uint8Array[] = [];
  const count = u16(end.count ?? files.length);
  const length = (all: Uint8Array[]) => all.reduce((n, p) => n + p.length, 0);
  for (const f of files) {
    const raw = u8(f.body), method = f.method ?? 8, body = method === 8 ? deflateRawSync(raw) : raw, at = length(parts);
    const about = u8([20, 0], u16(f.flags ?? 0x0800), u16(method), u32(0), u32(f.crc ?? crc32(raw)), u32(body.length), u32(f.size ?? raw.length), u16(f.name.length), [0, 0]);
    parts.push(u8('PK\x03\x04', about, f.name, body));
    list.push(u8('PK\x01\x02\x14\0', about, new Uint8Array(10), u32(at), f.name));
  }
  return new Blob([...parts, ...list, u8('PK\x05\x06', u32(0), count, count, u32(length(list)), u32(length(parts)), [0, 0])] as BlobPart[]);
}

const seg = (mark: number, body: Bytes) => { const b = u8(body), n = b.length + 2; return u8([0xff, mark, n >> 8, n & 255], b); };
const SIZE = (w: number, h: number) => seg(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
/** The image's own data, with a stuffed zero and a restart in it. */
const SCAN = u8(seg(0xda, [1, 1, 0, 0, 63, 0]), [1, 2, 0xff, 0, 3, 0xff, 0xd0, 4]);
const JFIF = seg(0xe0, 'JFIF\0\x01\x01\0\0\x01\0\x01\0\0');
const jpeg = (w = 64, h = 48, extra: Uint8Array[] = [], after: Bytes = '') => u8([0xff, 0xd8], JFIF, ...extra, SIZE(w, h), SCAN, [0xff, 0xd9], after);
const chunk = (kind: string, body: Bytes) => { const b = u8(body); return u8(kind, u32(b.length), b, b.length & 1 ? [0] : []); };
const riff = (...chunks: Uint8Array[]) => { const body = u8('WEBP', ...chunks); return u8('RIFF', u32(body.length), body); };
const VP8L = chunk('VP8L', [0x2f, 63, 0xc0, 0x0b, 0, 1, 2, 3, 4, 5, 6]); // 64 × 48
const VP8X = (flags: number) => chunk('VP8X', [flags, 0, 0, 0, 63, 0, 0, 47, 0, 0]);
const webp = () => riff(VP8L);

const HOUSE = { version: 1, floors: [{ up: 0, windows: [[1, 2.5], [3, 2.5]] }] }, STREET = { v: 1, trees: [[4, -7.25]], photos: [{ url: 'above.jpg' }] };
const json = (v: unknown) => JSON.stringify(v);
const HOUSE_FILE = { name: 'house.json', body: json(HOUSE) };
const pack = (v: object, more: Zipped[] = []) => zip([{ name: 'place.json', body: json(v) }, ...more]);

describe('a place file', () => {
  it('is one place.json and its pictures', async () => {
    const got = await readPlaceZip(pack({ v: 1, house: HOUSE, street: STREET, files: ['above.jpg', 'wall.webp'], other: 'dropped' }, [
      { name: 'above.jpg', body: jpeg(), method: 0 }, { name: 'wall.webp', body: webp() }, { name: 'spare.jpg', body: 'not even a picture' },
    ]));
    expect(got.data).toEqual({ v: 1, house: HOUSE, street: STREET, files: ['above.jpg', 'wall.webp'] });
    expect(JSON.parse(new TextDecoder().decode(got.json))).toEqual(got.data);
    expect(got.pictures.map((p) => [p.name, p.bytes.length])).toEqual([['above.jpg', jpeg().length], ['wall.webp', webp().length]]);
    expect(got.left).toEqual(['spare.jpg']); // place.json does not name it
  });

  it('or house.json, street.json and pictures, also inside one folder and with what a Mac adds', async () => {
    const files = [{ ...HOUSE_FILE, name: 'my place/house.json' }, { name: 'my place/', body: '' }, { name: 'my place/a.jpg', body: jpeg() }];
    const mac = [{ name: '__MACOSX/my place/._a.jpg', body: 'x' }, { name: 'my place/.DS_Store', body: 'x' }];
    const got = await readPlaceZip(zip([...files, ...mac, { name: 'my place/notes.txt', body: 'x' }, { name: 'my place/old/b.jpg', body: 'x' }]));
    expect(got.data).toEqual({ v: 1, house: HOUSE, files: ['a.jpg'] });
    expect(got.left).toEqual(['notes.txt', 'old/b.jpg']);
    expect((await readPlaceZip(zip([{ name: 'street.json', body: json(STREET) }]))).data).toEqual({ v: 1, street: STREET, files: [] });
  });

  it('or a folder with the same files', async () => {
    const file = (name: string, body: Bytes) => Object.defineProperty(new File([u8(body) as BlobPart], name), 'webkitRelativePath', { value: `my place/${name}` });
    const got = await readPlaceFolder([file('house.json', json(HOUSE)), file('a.jpg', jpeg()), file('.DS_Store', 'x'), file('notes.txt', 'x')]);
    expect(got.data).toEqual({ v: 1, house: HOUSE, files: ['a.jpg'] });
    expect(got.left).toEqual(['notes.txt']);
  });

  /** What a camera writes about how it was held, in either byte order, after another tag. */
  const held = (way: number, little = false) => {
    const n16 = (n: number) => (little ? u16(n) : u16(n).reverse()), n32 = (n: number) => (little ? u32(n) : u32(n).reverse());
    const tag = (id: number, v: number) => u8(n16(id), n16(3), n32(1), n16(v), n16(0));
    return seg(0xe1, u8('Exif\0\0', little ? 'II' : 'MM', n16(42), n32(8), n16(2), tag(0x0100, 6), tag(0x0112, way), n32(0)));
  };
  it('turns a photo the way up it was taken, and leaves every other one as it is', async () => {
    const seen: number[] = [];
    const turn = async (photo: Uint8Array) => { seen.push(photo.length); return jpeg(48, 64); };
    const photos = [
      { name: 'up.jpg', body: jpeg(64, 48, [held(6)]) }, { name: 'up2.jpg', body: jpeg(64, 48, [held(8, true)]) },
      { name: 'flat.jpg', body: jpeg(64, 48, [held(1)]) }, { name: 'odd.jpg', body: jpeg(64, 48, [held(9)]) },
      { name: 'cut.jpg', body: jpeg(64, 48, [seg(0xe1, 'Exif\0\0MM\0*')]) },
    ];
    const got = await readPlaceZip(zip([HOUSE_FILE, ...photos]), turn);
    expect(seen).toEqual([photos[0]!.body.length, photos[1]!.body.length]);
    expect(got.pictures.map((p) => [p.name, cleanPicture(p.bytes)?.size])).toEqual([
      ['up.jpg', [48, 64]], ['up2.jpg', [48, 64]], ['flat.jpg', [64, 48]], ['odd.jpg', [64, 48]], ['cut.jpg', [64, 48]],
    ]);
    expect(got.pictures[2]!.bytes).toEqual(jpeg()); // its notes are gone, its picture is the same
  });

  it('draws a photo again when its colour profile hides its size from the API, and only then', async () => {
    const seen: number[] = [];
    const turn = async (photo: Uint8Array) => { seen.push(photo.length); return jpeg(); };
    const icc = (n: number) => seg(0xe2, u8('ICC_PROFILE\0', [1, 1], new Uint8Array(n)));
    // SOI, JFIF, the profile, then the size: its last byte is the 65,536th, or the one after.
    const most = 65_536 - 2 - JFIF.length - icc(0).length - 9;
    const fits = jpeg(64, 48, [icc(most)]), over = jpeg(64, 48, [icc(most + 1)]), two = jpeg(64, 48, [icc(60_000), icc(60_000)]);
    const got = await readPlaceZip(zip([HOUSE_FILE, { name: 'a.jpg', body: fits }, { name: 'b.jpg', body: over }, { name: 'c.jpg', body: two }]), turn);
    expect(seen).toEqual([over.length, two.length]);
    expect(got.pictures.map((p) => p.bytes.length)).toEqual([fits.length, jpeg().length, jpeg().length]);
    await expect(readPlaceZip(zip([HOUSE_FILE, { name: 'b.jpg', body: over }]), () => Promise.reject(new Error('no canvas'))))
      .rejects.toThrow('Lumen can’t read the colours of the picture “b.jpg”. Save it again as a JPEG or WebP picture.');
  });

  it('says so when a photo can’t be turned, or is too big once it is', async () => {
    const one = zip([HOUSE_FILE, { name: 'up.jpg', body: jpeg(64, 48, [held(6)]) }]);
    await expect(readPlaceZip(one, () => Promise.reject(new Error('no canvas')))).rejects.toThrow('Lumen can’t turn the picture “up.jpg” the right way up.');
    /** A good picture of `n` × 65 KB. */
    const fat = (n: number) => {
      const table = seg(0xdb, new Uint8Array(65_000)), end = u8(SIZE(48, 64), SCAN, [0xff, 0xd9]);
      const out = new Uint8Array(2 + n * table.length + end.length);
      out.set([0xff, 0xd8]); out.set(end, 2 + n * table.length);
      for (let i = 0; i < n; i++) out.set(table, 2 + i * table.length);
      return out;
    };
    await expect(readPlaceZip(one, async () => fat(170))).rejects.toThrow('The picture “up.jpg” is too big.');
    const grown = fat(150); // 9.75 MB: five of them are more than a pack
    const five = Array.from({ length: 5 }, (_, i) => ({ name: `up${i}.jpg`, body: jpeg(64, 48, [held(6)]) }));
    await expect(readPlaceZip(zip([HOUSE_FILE, ...five]), async () => grown)).rejects.toThrow('The place file is too big. It can be 40 MB at most.');
  });

  const deep = (n: number): object => (n ? { a: deep(n - 1) } : {});
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}.jpg`, body: jpeg() }));
  const half = String.fromCharCode(0xd83d);
  it.each<[string, Blob, RegExp]>([
    ['something else', new Blob(['hello, this is not a zip file at all']), /not a \.zip/],
    ['nothing', new Blob([]), /not a \.zip/],
    ['an empty .zip', zip([]), /no house\.json and no street\.json/],
    ['only pictures', zip([{ name: 'a.jpg', body: jpeg() }]), /no house\.json and no street\.json/],
    ['a path out of it', zip([HOUSE_FILE, { name: '../../a.jpg', body: jpeg() }]), /outside it/],
    ['a path out of it, further in', zip([HOUSE_FILE, { name: 'a/../../a.jpg', body: jpeg() }]), /outside it/],
    ['a path from the top of the disk', zip([HOUSE_FILE, { name: '/a.jpg', body: jpeg() }]), /outside it/],
    ['a Windows path', zip([HOUSE_FILE, { name: 'C:a.jpg', body: jpeg() }]), /outside it/],
    ['a path with \\', zip([HOUSE_FILE, { name: '..\\a.jpg', body: jpeg() }]), /outside it/],
    ['a name with a zero in it', zip([HOUSE_FILE, { name: 'a.jpg\0.exe', body: jpeg() }]), /outside it/],
    ['a password', zip([{ ...HOUSE_FILE, flags: 1 }]), /password/],
    ['another way of packing', zip([{ ...HOUSE_FILE, method: 12 }]), /this kind of \.zip/],
    ['the big-file kind', zip([HOUSE_FILE], { count: 0xffff }), /this kind of \.zip/],
    ['far too many files', zip([HOUSE_FILE], { count: 1001 }), /too many files/],
    ['fewer files than it says', zip([HOUSE_FILE], { count: 2 }), /damaged/],
    ['more in a file than it says', zip([{ name: 'house.json', body: `{"a":"${' '.repeat(1e6)}"}`, size: 2000 }]), /damaged/],
    ['less in a file than it says', zip([{ ...HOUSE_FILE, size: 5000 }]), /damaged/],
    ['another file than its checksum', zip([{ ...HOUSE_FILE, crc: 1 }]), /damaged/],
    ['a file that says it is huge', zip([{ ...HOUSE_FILE, size: 0xfffffffe }]), /house\.json is too big. It can be 8 MB/],
    ['broken JSON', zip([{ name: 'house.json', body: '{"a":' }]), /house\.json has a mistake/],
    ['JSON that is not text', zip([{ name: 'house.json', body: u8('{"a":"', [0xff, 0xfe], '"}') }]), /house\.json has a mistake/],
    ['a list for a house', zip([{ name: 'house.json', body: '[]' }]), /can’t read the house/],
    ['a text for a place', zip([{ name: 'place.json', body: '"x"' }]), /place\.json has a mistake/],
    ['a newer kind of place file', pack({ v: 2, house: HOUSE, files: [] }), /another version/],
    ['a place with nothing in it', pack({ v: 1, files: [] }), /doesn’t know what to build/],
    ['a picture that is not there', pack({ v: 1, house: HOUSE, files: ['b.jpg'] }), /“b\.jpg” is missing/],
    ['groups too deep', pack({ v: 1, house: deep(24), files: [] }), /too much in/],
    ['too many values', zip([{ name: 'house.json', body: `{"a":[${'0,'.repeat(PLACE_LIMITS.values)}0]}` }]), /too much in/],
    ['a number no computer keeps exactly', pack({ v: 1, house: { a: 1e300 }, files: [] }), /number .* too big/],
    ['a very long text', pack({ v: 1, house: { a: 'x'.repeat(2001) }, files: [] }), /text .* too long/],
    ['half a letter', pack({ v: 1, house: { a: half }, files: [] }), /broken/],
    ['a name that means something to JavaScript', zip([{ name: 'house.json', body: '{"a":{"__proto__":{"b":1}}}' }]), /not allowed/],
    ['a picture name with a space', zip([HOUSE_FILE, { name: 'my wall.jpg', body: jpeg() }]), /“my wall\.jpg” a simpler name/],
    ['a very long picture name, cut to fit the screen', zip([HOUSE_FILE, { name: `${'a'.repeat(500)}.jpg`, body: jpeg() }]), /“a{40}…” a simpler name/],
    ['one name twice', zip([HOUSE_FILE, { name: 'a.jpg', body: jpeg() }, { name: 'A.jpg', body: jpeg() }]), /Two pictures are called “A\.jpg”/],
    ['too many pictures', zip([HOUSE_FILE, ...many(61)]), /61 pictures in it. Lumen can keep 60/],
    ['a picture that says it is huge', zip([HOUSE_FILE, { name: 'a.jpg', body: jpeg(), size: 11 * 1024 * 1024 }]), /“a\.jpg” is too big. A picture can be 10 MB/],
    ['more than 40 MB', zip([HOUSE_FILE, ...many(5).map((f) => ({ ...f, size: 9 * 1024 * 1024 }))]), /It can be 40 MB/],
    ['a text called .jpg', zip([HOUSE_FILE, { name: 'a.jpg', body: 'hello' }]), /can’t open the picture “a\.jpg”/],
    ['a WebP called .jpg', zip([HOUSE_FILE, { name: 'a.jpg', body: webp() }]), /can’t open the picture “a\.jpg”/],
    ['a picture with too many dots', zip([HOUSE_FILE, { name: 'a.jpg', body: jpeg(8192, 4096) }]), /too many dots \(8192 × 4096\)/],
  ])('says no to %s', async (_, file, said) => {
    const e = await readPlaceZip(file).then(() => null, (x: { code: string; message: string }) => x);
    expect(e?.code).toBe('place_file');
    expect(e?.message).toMatch(said);
    expect(e!.message.length).toBeLessThan(160);
  });

  it('reads the largest place the API takes', async () => {
    const row = Array.from({ length: 1000 }, (_, i) => i / 8), big = { v: 1, house: { grid: Array.from({ length: 990 }, () => row) }, files: [] };
    expect((await readPlaceZip(pack(big))).data).toEqual(big);
    expect((await readPlaceZip(pack({ v: 1, house: deep(22), files: [] }))).data.house).toEqual(deep(22));
  });

  it('has the same limits as the API', () => {
    const py = readFileSync('../api/src/home_api/importer/limits.py', 'utf8');
    const api = (name: string) => Number(new Function(`return ${py.match(new RegExp(`^PLACE_${name} = ([\\d_ *-]+)`, 'm'))![1]}`)());
    expect({
      bytes: api('BYTES'), dataBytes: api('DATA_BYTES'), values: api('VALUES'), depth: api('DEPTH'), number: api('NUMBER'), text: api('TEXT'), field: api('FIELD'),
      pictures: api('PICTURES'), pictureBytes: api('PICTURE_BYTES'), pictureSide: api('PICTURE_SIDE'), picturePixels: api('PICTURE_PIXELS'),
    }).toEqual(PLACE_LIMITS);
  });
});

describe('before a place file is sent', () => {
  const said = (house: unknown, street?: unknown) => canBuild({ data: { v: 1, files: [], ...(house ? { house } : {}), ...(street ? { street } : {}) } as PlaceData }).then(() => 'fine', (e: Error) => e.message);
  it('its house and street are ones Lumen can build, or it says what is wrong', async () => {
    expect(await said(DEMO_HOUSE, STREET)).toBe('fine');
    expect(await said(null)).toBe('fine');
    expect(await said(HOUSE)).toBe('Lumen can’t build this house. In the house file, frame should be a group of named values.');
    expect(await said(null, { v: 2 })).toBe('This street was made for a newer Lumen. Update Lumen, then try again.');
    expect(await said(null, { trees: [] })).toBe('Lumen can’t build this street. The street file isn’t one it knows.');
  });
});

describe('a place file and the saved building', () => {
  type Ring = [number, number][];
  /** The made-up block the demo's house was made for, its zero on the pin, and a street made for it. */
  const BLOCK: Ring = [[-12, -4], [22, -4], [22, 22], [-12, 22]], block = { footprint: BLOCK, origin: [0, 0] as [number, number] };
  const shed = { footprint: [[0, 0], [8, 0], [8, 6], [0, 6]] as Ring, origin: [0, 0] as [number, number] };
  const around = { v: 1, home: { outline: BLOCK.map(([x, z]) => [x, -z]), top: 22 } };
  const both = { house: DEMO_HOUSE as never, street: around };

  it('says which of them was made for another building', async () => {
    expect(await madeElsewhere(both, block, 0)).toEqual([]);
    expect(await madeElsewhere(both, shed, 0)).toEqual(['house', 'street']);
    expect(await madeElsewhere({ house: DEMO_HOUSE as never, street: null }, shed, 0)).toEqual(['house']);
    expect(await madeElsewhere({ house: null, street: around }, shed, 0)).toEqual(['street']);
    // A street that doesn't say where its home is stands anywhere, and one this Lumen can't read is not about the building.
    expect(await madeElsewhere({ house: null, street: { v: 1 } }, shed, 0)).toEqual([]);
    expect(await madeElsewhere({ house: null, street: { v: 2 } }, shed, 0)).toEqual([]);
  });

  // Why the card names the pin as well as the building: a house drawn on a map stands by the pin, a street by corners.
  it('leaves out a house drawn on a map when the pin is far from where it was, though the building is the right one', async () => {
    const onMap = { house: { ...DEMO_HOUSE, frame: { ...DEMO_HOUSE.frame, on: 'map' } } as never, street: around };
    expect(await madeElsewhere(onMap, { footprint: BLOCK, origin: [10, 0] }, 0)).toEqual([]);
    expect(await madeElsewhere(onMap, { footprint: BLOCK, origin: [50, 0] }, 0)).toEqual(['house']);
  });

  it('the card says what is left to do before Home shows it', () => {
    const at = { site: {}, building: {} }, two = { house: {}, street: {} };
    expect(seeText({ site: undefined, building: undefined }, [], two)).toBe('To see it on Home, first set where your home is, in Sun and weather.');
    expect(seeText({ site: {}, building: undefined }, [], two)).toBe('To see it on Home, find your building above and press Save my building.');
    expect(seeText(at, [], two)).toBeNull();
    expect(seeText(at, ['house', 'street'], two)).toMatch(/^Home doesn’t show it: the file doesn’t fit the building you saved\./);
    // The pin, not the building, may be what is off: the card says that way out too.
    expect(seeText(at, ['house'], two)).toContain('type your home’s address again in Sun and weather');
    expect(seeText(at, ['house'], { house: {}, street: null })).toMatch(/^Home doesn’t show it: /);
    expect(seeText(at, ['house'], two)).toMatch(/^Home doesn’t show your house: /);
    expect(seeText(at, ['street'], two)).toMatch(/^Home doesn’t show your street: /);
  });
});

describe('a picture loses what a camera adds', () => {
  const EXIF = seg(0xe1, 'Exif\0\0where it was taken'), COLOUR = seg(0xe2, 'ICC_PROFILE\0\x01\x01colours'), NOTE = seg(0xfe, 'a note');

  it('JPEG: only the image and its colours stay, and nothing after its end', () => {
    const got = cleanPicture(jpeg(640, 480, [EXIF, COLOUR, seg(0xe2, 'MPF\0a second picture'), NOTE, seg(0xed, 'Photoshop')], u8(jpeg(1, 1, [EXIF]), 'and a film')))!;
    expect(got).toMatchObject({ kind: 'jpeg', size: [640, 480] });
    expect(text(got.bytes)).toBe(text(jpeg(640, 480, [COLOUR])));
  });

  it('WebP: the same, and the file still says what is in it', () => {
    const got = cleanPicture(riff(VP8X(0x2c), chunk('ICCP', 'colour'), VP8L, chunk('EXIF', 'where it was taken'), chunk('XMP ', '<x/>')))!;
    expect(got).toMatchObject({ kind: 'webp', size: [64, 48] });
    expect(text(got.bytes)).toBe(text(riff(VP8X(0x20), chunk('ICCP', 'colour'), VP8L)));
    expect(cleanPicture(riff(VP8X(0x10), chunk('ALPH', [0, 1, 2]), VP8L))!.size).toEqual([64, 48]);
  });

  it('is no picture when it moves, is cut short or is something else', () => {
    const whole = jpeg();
    for (const b of [riff(VP8X(2), VP8L), webp().subarray(0, 20), riff(chunk('EXIF', 'only this')), whole.subarray(0, whole.length - 2), whole.subarray(0, 9), u8([0xff, 0xd8, 0xff, 0xd9]), u8('GIF89a'), u8([])]) {
      expect(cleanPicture(b)).toBeNull();
    }
  });
});

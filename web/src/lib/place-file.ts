/**
 * Reads the owner's place file (docs/PLACE.md "The place file"): one .zip, or a folder with the same files. Nothing in
 * it is trusted: a name never becomes a path, sizes are counted while unpacking and not believed, and only the JSON
 * and JPEG or WebP pictures are taken, without what a camera adds to them (where, when and with what they were taken).
 * What does not fit throws a ProviderError with a plain sentence.
 */
import { PLACE_LIMITS as MAX, type Building, type PlaceData, type PlaceSpec } from '../../../shared/contract';
import { ProviderError } from '../providers/types';
import { planToEnu } from './building';
import { blobBytes, reencodeImage } from './import-image';

/** A place pack ready to send. */
export type PlaceParcel = {
  data: PlaceData;
  /** `data` as it is sent. */
  json: Uint8Array;
  pictures: { name: string; bytes: Uint8Array }[];
  /** Files that are not part of a place pack: not sent. */
  left: string[];
};
/** A file inside the .zip or folder. `size` is what it says it is; `read` fails when that is not true. */
type Entry = { path: string; size: number; read(): Promise<Uint8Array> };

const bad = (text: string) => new ProviderError('place_file', text);
const DAMAGED = 'This file is damaged or was cut short. Make it again, then try once more.';
const megabytes = (n: number) => `${n / 1024 / 1024} MB`;
/** A file's name as it is shown: some are longer than the screen. */
const shown = (name: string) => `“${name.length > 40 ? `${name.slice(0, 40)}…` : name}”`;

/** Draws a photo again: the way up it was taken, in everyday colours. Given by a test, because only a browser can draw. */
type Upright = (photo: Uint8Array) => Promise<Uint8Array>;
const upright: Upright = async (photo) =>
  blobBytes((await reencodeImage(new Blob([photo as BlobPart], { type: 'image/jpeg' }), undefined, MAX.pictureSide)).blob);

export async function readPlaceZip(zip: Blob, turn = upright): Promise<PlaceParcel> {
  return parcel(await zipEntries(zip), turn);
}

/** `files`: everything the browser gives for one picked folder. */
export async function readPlaceFolder(files: readonly File[]): Promise<PlaceParcel> {
  return parcel(files.map((f) => ({ path: f.webkitRelativePath || f.name, size: f.size, read: () => blobBytes(f) })), upright);
}

// ---------- what belongs to a pack ----------

const DATA_FILES = ['place.json', 'house.json', 'street.json'];
const IS_PICTURE = /\.(jpe?g|webp)$/i;
/** The names the API takes. They are only labels, but one name must mean one file everywhere. */
const PICTURE_NAME = /^[a-z0-9][a-z0-9._-]{0,79}\.(jpe?g|webp)$/i;

/** The visible files, with the one folder they are all in taken off (zipping or picking a folder puts it there). */
function flat(entries: readonly Entry[]): Entry[] {
  const files = entries.filter((e) => !e.path.endsWith('/') && !e.path.split('/').some((s) => s === '__MACOSX' || s.startsWith('.')));
  const top = `${files[0]?.path.split('/')[0]}/`;
  return files.every((e) => e.path.startsWith(top)) ? files.map((e) => ({ ...e, path: e.path.slice(top.length) })) : files;
}

async function parcel(entries: readonly Entry[], turn: Upright): Promise<PlaceParcel> {
  const data = new Map<string, Entry>(), found = new Map<string, Entry>();
  let left: string[] = [];
  for (const e of flat(entries)) {
    const name = e.path.toLowerCase();
    if (DATA_FILES.includes(name)) data.set(name, e);
    else if (e.path.includes('/') || !IS_PICTURE.test(name)) left.push(e.path);
    else if (!PICTURE_NAME.test(name)) throw bad(`Give the picture ${shown(e.path)} a simpler name: letters, numbers, - and _ only, no spaces.`);
    else if (found.has(name)) throw bad(`Two pictures are called ${shown(e.path)}. Give one another name.`);
    else found.set(name, e);
  }

  const read = async (name: string): Promise<unknown> => {
    const e = data.get(name);
    if (!e) return undefined;
    if (e.size > MAX.dataBytes) throw bad(`${name} is too big. It can be ${megabytes(MAX.dataBytes)} at most.`);
    const bytes = await e.read();
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { throw bad(`${name} has a mistake in it, so Lumen can’t read it.`); }
  };
  const whole = await read('place.json');
  if (whole !== undefined && !isGroup(whole)) throw bad('place.json has a mistake in it, so Lumen can’t read it.');
  if (whole && whole.v !== 1) throw bad('This place file is made for another version of Lumen.');
  const house = whole ? whole.house : await read('house.json'), street = whole ? whole.street : await read('street.json');
  if ((house ?? street ?? null) === null) throw bad('There is no house.json and no street.json in it, so Lumen doesn’t know what to build.');
  for (const [name, spec] of [['house', house], ['street', street]] as const) if ((spec ?? null) !== null && !isGroup(spec)) throw bad(`Lumen can’t read the ${name} in it.`);

  // A place.json says which pictures are its own; otherwise all of them are.
  let entriesIn = [...found.values()];
  if (whole) {
    const names = Array.isArray(whole.files) ? whole.files.map(String) : [];
    const missing = names.find((n) => !entriesIn.some((e) => e.path === n));
    if (missing) throw bad(`The picture ${shown(missing)} is missing.`);
    left = [...left, ...entriesIn.filter((e) => !names.includes(e.path)).map((e) => e.path)];
    entriesIn = entriesIn.filter((e) => names.includes(e.path));
  }
  if (entriesIn.length > MAX.pictures) throw bad(`There are ${entriesIn.length} pictures in it. Lumen can keep ${MAX.pictures} at most.`);
  const big = entriesIn.find((e) => e.size > MAX.pictureBytes);
  if (big) throw bad(`The picture ${shown(big.path)} is too big. A picture can be ${megabytes(MAX.pictureBytes)} at most.`);

  const out: PlaceData = {
    v: 1, ...(isGroup(house) ? { house } : {}), ...(isGroup(street) ? { street } : {}), files: entriesIn.map((e) => e.path),
  };
  const wrong = whatIsWrong(out);
  if (wrong) throw bad(wrong);
  const json = new TextEncoder().encode(JSON.stringify(out));
  if (json.length > MAX.dataBytes) throw bad(`The place file is too big. Its text can be ${megabytes(MAX.dataBytes)} at most.`);
  if (json.length + entriesIn.reduce((sum, e) => sum + e.size, 0) > MAX.bytes) throw bad(`The place file is too big. It can be ${megabytes(MAX.bytes)} at most.`);

  const pictures: PlaceParcel['pictures'] = [];
  for (const e of entriesIn) {
    const raw = await e.read();
    let picture = cleanPicture(raw);
    if (!picture || picture.kind !== (/webp$/i.test(e.path) ? 'webp' : 'jpeg')) throw bad(`Lumen can’t open the picture ${shown(e.path)}. Save it again as a JPEG or WebP picture.`);
    const [w, h] = picture.size;
    if (Math.max(w, h) > MAX.pictureSide || w * h > MAX.picturePixels) throw bad(`The picture ${shown(e.path)} has too many dots (${w} × ${h}). Make it smaller.`);
    if (picture.turned || picture.deep) {
      const { turned } = picture;
      picture = await turn(raw).then(cleanPicture, () => null);
      if (!picture) throw bad(`Lumen can’t ${turned ? `turn the picture ${shown(e.path)} the right way up` : `read the colours of the picture ${shown(e.path)}`}. Save it again as a JPEG or WebP picture.`);
      if (picture.bytes.length > MAX.pictureBytes) throw bad(`The picture ${shown(e.path)} is too big. A picture can be ${megabytes(MAX.pictureBytes)} at most.`);
    }
    pictures.push({ name: e.path, bytes: picture.bytes });
  }
  // Again, with what is really sent: a photo that was drawn again can have grown.
  if (json.length + pictures.reduce((sum, p) => sum + p.bytes.length, 0) > MAX.bytes) throw bad(`The place file is too big. It can be ${megabytes(MAX.bytes)} at most.`);
  return { data: out, json, pictures, left };
}

const isGroup = (v: unknown): v is PlaceSpec => typeof v === 'object' && v !== null && !Array.isArray(v);
/** These names mean something else to JavaScript. */
const FORBIDDEN = ['__proto__', 'constructor', 'prototype'];
/** Half of a letter that is written in two parts: no text the API can keep. */
const HALF = /\p{Surrogate}/u;

/**
 * Whether Lumen can draw the house and the street in it: asked before anything is sent, so a pack that would show nothing
 * never takes the place of one that works. Throws the reason in plain words.
 */
export async function canBuild({ data }: Pick<PlaceParcel, 'data'>): Promise<void> {
  const [{ cleanHouse }, { readStreet, StreetSpecError }] = await Promise.all([import('./house-spec'), import('./street-spec')]);
  const { error } = data.house ? cleanHouse(data.house) : { error: null };
  if (error) throw bad(`Lumen can’t build this house. In the house file, ${error.replace(': ', ' ')}.`);
  try { if (data.street) readStreet(data.street); } catch (e) {
    throw bad(e instanceof StreetSpecError && e.code === 'newer_version' ? 'This street was made for a newer Lumen. Update Lumen, then try again.' : 'Lumen can’t build this street. The street file isn’t one it knows.');
  }
}

/**
 * Which of the house and the street in a pack Home leaves out, because they were made for another building than the
 * saved one. Asked the way the 3D view asks (engine/building.ts, lib/street-source.ts), so the card can say it.
 */
export async function madeElsewhere(
  { house, street }: Pick<PlaceData, 'house' | 'street'> | { house: PlaceSpec | null; street: PlaceSpec | null },
  building: Pick<Building, 'footprint' | 'origin'>, northDeg: number,
): Promise<('house' | 'street')[]> {
  const [{ cleanHouse, seatHouse }, { fitStreet, readStreet }] = await Promise.all([import('./house-spec'), import('./street-spec')]);
  const out: ('house' | 'street')[] = [];
  const { spec } = house ? cleanHouse(house) : { spec: null };
  if (spec && !seatHouse(spec, building, northDeg)) out.push('house');
  try {
    if (street && !fitStreet(readStreet(street).spec, building.footprint.map((p) => planToEnu(p, northDeg, building.origin)))) out.push('street');
  } catch { /* a street this Lumen can't read is left out whatever the building */ }
  return out;
}

/** Why the API would refuse this JSON (api/src/home_api/importer/place.py `_check_values`), or null. */
export function whatIsWrong(doc: object): string | null {
  const todo: [object, number][] = [[doc, 1]];
  let count = 0;
  for (let next = todo.pop(); next; next = todo.pop()) {
    const [box, depth] = next;
    const values: unknown[] = Array.isArray(box) ? box : Object.values(box);
    count += values.length;
    if (count > MAX.values || depth > MAX.depth) return 'There is too much in the place file. Leave some of it out.';
    if (!Array.isArray(box) && Object.keys(box).some((k) => k.length > MAX.field || FORBIDDEN.includes(k) || HALF.test(k))) return 'A name in the place file is not allowed.';
    for (const v of values) {
      if (typeof v === 'object' && v !== null) todo.push([v, depth + 1]);
      else if (typeof v === 'string' && (v.length > MAX.text || HALF.test(v))) return 'A text in the place file is too long or broken.';
      else if (typeof v === 'number' && !(Math.abs(v) <= MAX.number)) return 'A number in the place file is too big.';
    }
  }
  return null;
}

// ---------- pictures ----------

/**
 * `turned`: the camera was held another way, and only a note in the file says so. That note is left out like the others.
 * `deep`: so big a colour profile comes first that the API, which reads the first 64 KB, would not find the picture's size.
 */
type CleanPicture = { kind: 'jpeg' | 'webp'; bytes: Uint8Array; size: [number, number]; turned?: boolean; deep?: boolean };
/** How much of a picture the API reads (`head_bytes` in api/src/home_api/importer/photos.py). */
const API_READS = 64 * 1024;

/** The same picture without what a camera adds: only the image and how to read its colours. Null when it isn't one. */
export function cleanPicture(b: Uint8Array): CleanPicture | null {
  return b[0] === 0xff && b[1] === 0xd8 ? cleanJpeg(b) : text(b, 0, 4) === 'RIFF' && text(b, 8, 12) === 'WEBP' ? cleanWebp(b) : null;
}

const text = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
const join = (parts: readonly Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

function cleanJpeg(b: Uint8Array): CleanPicture | null {
  const word = (at: number) => (b[at]! << 8) | b[at + 1]!;
  const keep = [b.subarray(0, 2)];
  let size: [number, number] | null = null, turned = false, deep = false;
  for (let i = 2; i + 1 < b.length;) {
    const mark = b[i + 1]!;
    if (b[i] !== 0xff) return null;
    if (mark === 0xff) { i++; continue; } // filler
    // The end. What a phone puts after it (a second picture, a film) is left out.
    if (mark === 0xd9) return size && { kind: 'jpeg', bytes: join([...keep, b.subarray(i, i + 2)]), size, turned, deep };
    let end = i + 2 + word(i + 2);
    if (!(end > i + 3 && end <= b.length)) return null;
    // The image's own data has no length: it runs to the next mark that is not a stuffed zero or a restart.
    if (mark === 0xda) while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1]! !== 0 && !(b[end + 1]! >= 0xd0 && b[end + 1]! <= 0xd7))) end++;
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc && !size) {
      size = [word(i + 7), word(i + 5)];
      deep = keep.reduce((n, p) => n + p.length, 9) > API_READS; // the size ends 9 bytes into this part
    }
    if (mark === 0xe1 && isTurned(b.subarray(i + 4, end))) turned = true;
    const colour = (mark === 0xe2 && text(b, i + 4, i + 16) === 'ICC_PROFILE\0') || (mark === 0xee && text(b, i + 4, i + 9) === 'Adobe');
    const added = (mark >= 0xe1 && mark <= 0xef) || mark === 0xfe;
    if (!added || colour) keep.push(b.subarray(i, end));
    i = end;
  }
  return null; // cut short
}

/** Whether a camera's notes (EXIF) say the photo is shown another way than it is stored: the tag Orientation, 2 to 8. */
function isTurned(exif: Uint8Array): boolean {
  if (text(exif, 0, 6) !== 'Exif\0\0') return false;
  const d = new DataView(exif.buffer, exif.byteOffset + 6, exif.length - 6);
  try {
    const little = d.getUint16(0) === 0x4949, first = d.getUint32(4, little);
    for (let n = d.getUint16(first, little), at = first + 2; n > 0; n--, at += 12) {
      if (d.getUint16(at, little) === 0x0112) return d.getUint16(at + 8, little) >= 2 && d.getUint16(at + 8, little) <= 8;
    }
  } catch { /* broken notes say nothing */ }
  return false;
}

/** Still pictures only. */
function cleanWebp(b: Uint8Array): CleanPicture | null {
  const d = new DataView(b.buffer, b.byteOffset, b.length);
  const keep: Uint8Array[] = [];
  let size: [number, number] | null = null;
  for (let i = 12, end = Math.min(b.length, 8 + d.getUint32(4, true)); i + 8 <= end;) {
    const kind = text(b, i, i + 4), length = d.getUint32(i + 4, true), next = i + 8 + length + (length & 1), at = i + 8;
    if (next > end || (length < 10 && kind.startsWith('VP8'))) return null;
    const part = b.slice(i, next);
    if (kind === 'VP8X') {
      if (part[8]! & 0x02) return null; // it moves
      part[8]! &= ~0x0c; // no EXIF, no XMP: both are left out below
      size = [(d.getUint32(at + 4, true) & 0xffffff) + 1, (d.getUint32(at + 6, true) >>> 8) + 1];
    } else if (kind === 'VP8 ') size ??= [d.getUint16(at + 6, true) & 0x3fff, d.getUint16(at + 8, true) & 0x3fff];
    else if (kind === 'VP8L') size ??= [(d.getUint32(at + 1, true) & 0x3fff) + 1, ((d.getUint32(at + 1, true) >>> 14) & 0x3fff) + 1];
    if (['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ICCP'].includes(kind)) keep.push(part);
    i = next;
  }
  if (!size) return null;
  const head = b.slice(0, 12), body = join(keep);
  new DataView(head.buffer).setUint32(4, 4 + body.length, true);
  return { kind: 'webp', bytes: join([head, body]), size };
}

// ---------- the .zip ----------

const LOCAL = 0x04034b50, ENTRY = 0x02014b50, END = 0x06054b50;
const MAX_FILES = 1000, MAX_LIST = 1024 * 1024;
const OTHER_KIND = 'Lumen can’t open this kind of .zip. Make it again with the normal “Compress” of your computer.';
/** Out of the .zip (`..`), from the top of a disk, or with letters no name has: made to do harm, or broken. */
const UNSAFE = /\\|[\u0000-\u001f\u007f]|^\/|^[a-z]:|(^|\/)\.\.(\/|$)/i;

/** The list at the end of a .zip. Nothing is unpacked here. */
async function zipEntries(zip: Blob): Promise<Entry[]> {
  const part = async (from: number, length: number) => { const b = await blobBytes(zip.slice(from, from + length)); return new DataView(b.buffer, b.byteOffset, b.length); };
  const tailAt = Math.max(0, zip.size - 22 - 0xffff), tail = await part(tailAt, zip.size - tailAt);
  let at = tail.byteLength - 22;
  while (at >= 0 && tail.getUint32(at, true) !== END) at--;
  if (at < 0) throw bad('This is not a .zip file. Pick the place file you made.');
  const count = tail.getUint16(at + 10, true), length = tail.getUint32(at + 12, true), start = tail.getUint32(at + 16, true);
  // In several pieces, or the big-file kind: 40 MB never needs it.
  if (tail.getUint16(at + 4, true) || tail.getUint16(at + 8, true) !== count || count === 0xffff || length === 0xffffffff || start === 0xffffffff) throw bad(OTHER_KIND);
  if (count > MAX_FILES || length > MAX_LIST) throw bad('There are too many files in this .zip. Put only the place file’s own in it.');
  const list = await part(start, length);
  const out: Entry[] = [];
  for (let p = 0; out.length < count;) {
    if (p + 46 > list.byteLength || list.getUint32(p, true) !== ENTRY) throw bad(DAMAGED);
    const flags = list.getUint16(p + 8, true), method = list.getUint16(p + 10, true), crc = list.getUint32(p + 16, true);
    const packed = list.getUint32(p + 20, true), size = list.getUint32(p + 24, true), offset = list.getUint32(p + 42, true);
    const nameEnd = p + 46 + list.getUint16(p + 28, true), next = nameEnd + list.getUint16(p + 30, true) + list.getUint16(p + 32, true);
    if (next > list.byteLength) throw bad(DAMAGED);
    const path = new TextDecoder().decode(new Uint8Array(list.buffer, list.byteOffset + p + 46, nameEnd - p - 46));
    if (UNSAFE.test(path)) throw bad('A file in this .zip points to a place outside it, so Lumen won’t open it.');
    if (flags & 1) throw bad('This .zip is locked with a password. Make it again without one.');
    out.push({
      path, size,
      read: async () => {
        if (method !== 0 && method !== 8) throw bad(OTHER_KIND);
        const head = await part(offset, 30);
        // Packing never makes a file much bigger: more than that is not one file's data.
        if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL || packed > size + size / 100 + 1024) throw bad(DAMAGED);
        const body = await part(offset + 30 + head.getUint16(26, true) + head.getUint16(28, true), packed);
        const raw = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
        const bytes = method === 0 ? raw : await inflate(raw, size);
        if (bytes.length !== size || crc32(bytes) !== crc) throw bad(DAMAGED);
        return bytes;
      },
    });
    p = next;
  }
  return out;
}

/** Unpacks into exactly `size` bytes, a little at a time, and stops as soon as more comes out. */
async function inflate(packed: Uint8Array, size: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw bad('This browser can’t open a .zip. Update the browser, then try again.');
  const out = new Uint8Array(size);
  let at = 0, n = 0;
  const source = new ReadableStream<BufferSource>({
    pull(c) { if (at < packed.length) c.enqueue(packed.slice(at, at += 16 * 1024)); else c.close(); },
  });
  const reader = source.pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  try {
    for (let r = await reader.read(); !r.done; r = await reader.read()) { out.set(r.value, n); n += r.value.length; }
  } catch { // broken, or more than `size`: `set` throws
    void reader.cancel().catch(() => {});
    throw bad(DAMAGED);
  }
  return out.subarray(0, n);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function crc32(b: Uint8Array): number {
  let c = -1;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return ~c >>> 0;
}

/**
 * The app's own files (web/public/assets) for tests. Node's modules come by a name put together at run time, as in
 * tour.test.ts: the app's types know no Node.
 */
const node = (name: string) => import(/* @vite-ignore */ ['node', name].join(':')) as Promise<unknown>;
const fs = (await node('fs')) as { readFileSync(path: string): Uint8Array<ArrayBuffer>; readdirSync(path: string): string[] };
const zlib = (await node('zlib')) as { gunzipSync(b: Uint8Array): Uint8Array<ArrayBuffer> };
const crypto = (await node('crypto')) as { createHash(kind: string): { update(b: Uint8Array): { digest(as: 'hex'): string } } };
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const DIR = `${cwd}${cwd.endsWith('/web') ? '' : '/web'}/public/assets/`;

/** The bytes of `web/public/assets/<name>`. */
export const asset = (name: string) => new Uint8Array(fs.readFileSync(DIR + name));
/** The same, unzipped. */
export const unzipped = (name: string) => new Uint8Array(zlib.gunzipSync(asset(name)));
export const assetText = (name: string) => new TextDecoder().decode(asset(name));
export const assetsIn = (dir: string) => fs.readdirSync(DIR + dir);
export const sha256 = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');

/** The street's shipped files, read from the disk for its unit tests (docs/STREET.md "Files"). */
import { vi } from 'vitest';

type Fs = { readFileSync(path: string): Uint8Array; existsSync(path: string): boolean; readdirSync(path: string, o: { recursive: true }): string[]; statSync(path: string): { size: number; isFile(): boolean } };
// The module's name is put together at run time: the web project has no types for Node.
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as Fs;
const root = `${(globalThis as unknown as { process: { cwd(): string } }).process.cwd()}/public`;

export const shipped = (path: string): Uint8Array => new Uint8Array(fs.readFileSync(root + path));
export const isShipped = (path: string): boolean => fs.existsSync(root + path);
/** Every file under a folder of public/, with its size. */
export const listed = (dir: string): { path: string; size: number }[] => fs.readdirSync(root + dir, { recursive: true }).map((f) => ({ path: `${dir}/${f}`, at: fs.statSync(`${root}${dir}/${f}`) })).filter((f) => f.at.isFile()).map((f) => ({ path: f.path, size: f.at.size }));
/** `fetch` answers with the files in public/ (404 for anything else) and remembers what was asked for. */
export function serveShipped(): string[] {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => { asked.push(url); return isShipped(url) ? { ok: true, status: 200, arrayBuffer: async () => shipped(url).buffer } : { ok: false, status: 404 }; });
  return asked;
}

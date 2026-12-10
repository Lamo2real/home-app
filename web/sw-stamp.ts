// Build-version stamp for public/sw.js. Pure (no Node APIs) so the unit tests can import it; the Vite
// plugin in vite.config.ts applies it to dist/sw.js after each build.

export const SW_VERSION_PLACEHOLDER = '__LUMEN_BUILD__';

/** Put the build version into sw.js; throws if the placeholder is gone so the stamp never silently stops. */
export function stampServiceWorker(source: string, version: string): string {
  if (!source.includes(SW_VERSION_PLACEHOLDER)) throw new Error(`sw.js has no ${SW_VERSION_PLACEHOLDER} placeholder`);
  return source.split(SW_VERSION_PLACEHOLDER).join(version);
}

/** The build's version: a hash of every emitted file name (content-hashed assets) and index.html. */
export function buildVersion(fileNames: string[], indexHtml: string): string {
  const text = `${[...fileNames].sort().join('\n')}\n${indexHtml}`;
  // cyrb53: two 32-bit lanes, ~53 bits. Not for security; it only has to change when the build changes.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

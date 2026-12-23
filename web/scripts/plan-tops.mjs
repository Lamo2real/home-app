#!/usr/bin/env node
/**
 * Makes the Plan's furniture pictures: every piece seen straight from above, drawn from the 3D home's own models and
 * materials (docs/LAYOUT-EDITOR.md "The picture look"). Run it again when a model, a material or a size changes:
 *   cd web && node scripts/plan-tops.mjs [port]
 * Writes public/assets/plan/*.webp, named by their content as the browser keeps them for good, and src/lib/plan-tops.json. Needs a real graphics card.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url)), port = Number(process.argv[2]) || 4915;
const page0 = {
  name: 'plan-tops-page',
  configureServer(s) {
    s.middlewares.use((req, res, next) => {
      if (req.url !== '/plan-tops') return next();
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><meta charset="utf-8"><title>Tops</title><script type="module" src="/scripts/plan-tops-page.ts"></script>');
    });
  },
};
const server = await createServer({ root, server: { port, strictPort: true, hmr: false }, logLevel: 'warn', plugins: [page0] });
await server.listen();
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu'] });
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') console.error(m.text()); });
  await page.goto(`http://localhost:${port}/plan-tops`);
  await page.waitForFunction(() => 'tops' in window, null, { timeout: 60_000 });
  const tops = await page.evaluate(() => window.tops);
  const dir = `${root}public/assets/plan/`;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let bytes = 0;
  const list = tops.map(({ key, kind, w, d, url }) => {
    const b = Buffer.from(url.split(',')[1], 'base64');
    bytes += b.length;
    const file = `${key}.${createHash('sha256').update(b).digest('hex').slice(0, 8)}.webp`;
    writeFileSync(dir + file, b);
    return `  ${JSON.stringify({ key, kind, w, d, file })}`;
  });
  writeFileSync(`${root}src/lib/plan-tops.json`, `[\n${list.join(',\n')}\n]\n`);
  console.log(`${tops.length} pictures, ${Math.round(bytes / 1024)} KB`);
} finally {
  await browser.close();
  await server.close();
}

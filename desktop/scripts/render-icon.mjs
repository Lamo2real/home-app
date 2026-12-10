// Renders web/public/icons/icon.svg to the two 1024 px PNGs the desktop icons are made from:
//   icon-source.png       full bleed (Windows, Linux, the window icon)
//   icon-source-mac.png   the macOS grid: an 824 px tile centred on a clear 1024 px canvas
// Uses the Playwright Chromium the web tests already install, so no Rust or image tools are needed.
// Run with: npm run icons   (from desktop/)
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');
const out = resolve(here, '..', 'src-tauri', 'icons');
const require = createRequire(resolve(root, 'web', 'package.json'));
const { chromium } = require('playwright');

const svg = readFileSync(resolve(root, 'web', 'public', 'icons', 'icon.svg'), 'utf8');
const page = (size, inset) => `<!doctype html><html><body style="margin:0;background:transparent">
<div style="width:1024px;height:1024px;display:grid;place-items:center">
<div style="width:${size}px;height:${size}px;${inset}">${svg.replace('<svg ', '<svg width="100%" height="100%" ')}</div>
</div></body></html>`;

const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 });
for (const [file, size, inset] of [
  ['icon-source.png', 1024, ''],
  // Apple's icon grid: 824 px body with a soft drop shadow, so it sits like other Mac apps in the Dock.
  ['icon-source-mac.png', 824, 'filter:drop-shadow(0 10px 14px rgba(0,0,0,.35))'],
]) {
  await tab.setContent(page(size, inset));
  await tab.screenshot({ path: resolve(out, file), omitBackground: true });
  console.log('wrote', file);
}
await browser.close();

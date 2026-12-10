// Renders public/icons/*.png from the SVG mark. Run: node scripts/icons.mjs
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const svg = readFileSync(new URL('../public/icons/icon.svg', import.meta.url), 'utf8');
// Full-bleed square (iOS and maskable icons get their corners cut by the system).
const square = svg.replace('<rect width="64" height="64" rx="16" fill="#1e1813"/>', '<rect width="64" height="64" fill="#1e1813"/>');
const out = (n) => new URL(`../public/icons/${n}`, import.meta.url).pathname;

const jobs = [
  { file: 'icon-192.png', size: 192, art: svg, pad: 0, bg: 'transparent' },
  { file: 'icon-512.png', size: 512, art: svg, pad: 0, bg: 'transparent' },
  { file: 'icon-maskable-512.png', size: 512, art: square, pad: 0.1, bg: '#1e1813' },
  { file: 'apple-touch-icon.png', size: 180, art: square, pad: 0, bg: '#1e1813' },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const j of jobs) {
  const inner = Math.round(j.size * (1 - j.pad * 2));
  await page.setViewportSize({ width: j.size, height: j.size });
  await page.setContent(`<html><body style="margin:0;background:${j.bg};display:grid;place-items:center;width:${j.size}px;height:${j.size}px">
    <div style="width:${inner}px;height:${inner}px">${j.art.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></body></html>`);
  await page.screenshot({ path: out(j.file), omitBackground: j.bg === 'transparent' });
}
await browser.close();
console.log('icons written');

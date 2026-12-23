/**
 * The app installed on an iPhone (docs/INSTALL-AND-SETTINGS.md "On an iPhone's Home Screen"). No browser test can act as
 * an installed app (display-mode cannot be set), so the rules are checked as app.css and index.html state them.
 */
import { expect, it } from 'vitest';

// Node modules, loaded so that tsc (no Node types here) leaves them alone.
const cwd = (globalThis as unknown as { process: { cwd(): string } }).process.cwd();
const fs = (await import(/* @vite-ignore */ ['node', 'fs'].join(':'))) as { readFileSync(path: string, enc: 'utf8'): string };
const CSS = fs.readFileSync(`${cwd}/src/styles/app.css`, 'utf8');
const HTML = fs.readFileSync(`${cwd}/index.html`, 'utf8');

const at = CSS.indexOf('@media (display-mode: standalone) {');
const installed = CSS.slice(at, CSS.indexOf('\n}', at));

it('installed, the page is as tall as the screen, so no empty strip stands under the tab bar', () => {
  expect(installed).toContain('html, body, #root { height: 100lvh; }');
  expect(at).toBeGreaterThan(CSS.indexOf('html, body, #root { height: 100%; }')); // later, so it wins
  // 100lvh is right only while the page runs behind the clock.
  expect(HTML).toContain('name="apple-mobile-web-app-status-bar-style" content="black-translucent"');
});

it('installed, the top row keeps clear of the part iOS draws soft, and nothing moves without a top inset', () => {
  expect(installed).toContain('--safe-t: calc(env(safe-area-inset-top, 0px) + min(28px, env(safe-area-inset-top, 0px)));');
  expect(at).toBeGreaterThan(CSS.indexOf('--safe-t: env(safe-area-inset-top, 0px);'));
});

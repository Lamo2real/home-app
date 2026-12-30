import { expect, test, type Page, type TestInfo } from './test';
import { closeSheet, homeUp, isPhone, SHOTS } from './helpers';

/** Get the app (docs/INSTALL-AND-SETTINGS.md §1). Screenshots for review in web/review. */

/** The tile this browser should light up: the phone project is an iPhone; desktops run on the host. */
function expected(info: TestInfo): { device: string; line: RegExp; label: string } {
  if (isPhone(info)) return { device: 'ios', line: /Your iPhone · Safari/, label: 'iPhone' };
  if (process.platform === 'win32') return { device: 'windows', line: /Your Windows computer · Chrome/, label: 'Windows' };
  if (process.platform === 'linux') return { device: 'linux', line: /Your Linux computer · Chrome/, label: 'Linux' };
  return { device: 'mac', line: /Your Mac · Chrome/, label: 'Mac' };
}

// The page asks GitHub whether the desktop download exists (docs/DESKTOP-APP.md): say yes, never the real API.
test.beforeEach(async ({ page }) => {
  await page.route('https://api.github.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"tag_name":"desktop-latest"}' }));
});

/** No offer on Home: no chip, and on a phone held upright no row for it under More (docs/LOOK.md "A calm Home"). */
async function noOffer(page: Page) {
  await expect(page.locator('.getapp-chip')).toHaveCount(0);
  const more = page.locator('.calm-more');
  if (!(await more.isVisible())) return;
  await more.click();
  await expect(page.locator('.calm-sheet .tod-row').first()).toBeVisible();
  await expect(page.locator('.calm-sheet').getByRole('button', { name: 'Get the app' })).toHaveCount(0);
  await closeSheet(page);
}

async function openGetApp(page: Page) {
  await page.goto('/get-app?demo=1');
  await expect(page.getByRole('heading', { name: 'Get the app', level: 1 })).toBeVisible();
}

/** Hand the page an install dialog, the way Chrome does (beforeinstallprompt). */
async function offerInstall(page: Page, outcome: 'accepted' | 'dismissed') {
  await page.evaluate((outcome) => {
    const w = window as unknown as { __prompted: number };
    w.__prompted = 0;
    const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
    e.prompt = async () => { w.__prompted += 1; };
    e.userChoice = Promise.resolve({ outcome });
    window.dispatchEvent(e);
  }, outcome);
}

test('This device is highlighted and matches the device; other devices have steps', async ({ page }, info) => {
  const want = expected(info);
  await openGetApp(page);
  const card = page.getByTestId('getapp-this');
  await expect(card).toContainText(want.line);
  // A phone has no room to say it twice: its steps come first.
  if (isPhone(info)) await expect(card.locator('.getapp-badge')).toBeHidden();
  else await expect(card.locator('.getapp-badge')).toHaveText("You're on this one");
  // Highlighted in blue enamel, which is where you are (docs/LOOK.md "Colours"): its sign, and a frame on its tile.
  await expect(card.locator('.getapp-badge')).toHaveCSS('background-image', /^linear-gradient\(/);
  await expect(card.locator('.getapp-badge')).toHaveCSS('color', 'rgb(255, 255, 255)');

  const tiles = page.locator('.getapp-tile');
  await expect(tiles).toHaveCount(6);
  await expect(page.locator('.getapp-tile[data-current]')).toHaveCount(1);
  await expect(page.locator(`.getapp-tile[data-device="${want.device}"]`)).toHaveAttribute('data-current', 'true');
  await expect(page.locator(`.getapp-tile[data-device="${want.device}"]`)).toContainText('This one');
  await expect(page.locator(`.getapp-tile[data-device="${want.device}"]`)).toHaveCSS('box-shadow', /0px 0px 0px 2px inset/);
  for (const s of await page.locator('.getapp-tile:not([data-current])').evaluateAll((els) => els.map((e) => getComputedStyle(e).boxShadow))) expect(s).not.toMatch(/0px 0px 0px 2px inset/);

  if (isPhone(info)) {
    // iPhone: every tap in order, as the newest Safari has them. The tab bar keeps its 5 tabs.
    await expect(card.locator('.guide-step strong')).toHaveText(['small lines', 'Share', 'View More', 'Add to Home Screen', 'Add']);
    await expect(page.locator('nav.tabbar .tab')).toHaveCount(5);
    await expect(page.locator('nav.tabbar .tab[aria-current="page"]')).toHaveText(/Settings/);
  } else {
    // A computer: the download leads, then its first-open steps. Never the browser's File menu.
    await expect(card.locator('a.getapp-download')).toBeVisible();
    await expect(card.locator('.getapp-step').first()).toBeVisible();
    await expect(card).not.toContainText('Add to Dock');
    await expect(page.locator('.side-getapp')).toHaveText(`Download for ${want.label}`);
    await expect(page.locator('.side-getapp')).toHaveAttribute('aria-current', 'page');
  }

  // Each tile opens its steps.
  const other = isPhone(info) ? 'windows' : 'ios';
  await page.locator(`.getapp-tile[data-device="${other}"]`).click();
  await expect(page.locator(`.getapp-tile[data-device="${other}"]`)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId(`getapp-steps-${other}`)).toBeVisible();
  // A desktop tile has the download; a phone tile has the link to open there.
  if (other === 'windows') await expect(page.getByTestId(`getapp-steps-${other}`).locator('a.getapp-download')).toBeVisible();
  else await expect(page.getByTestId(`getapp-steps-${other}`).getByRole('button', { name: 'Copy link' })).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.locator(`.getapp-tile[data-device="${other}"]`).click(); // close it again for the picture
  await page.getByRole('heading', { name: 'Get the app', level: 1 }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/getapp-${info.project.name}.png`, fullPage: true });
});

test('the browser install dialog (Windows): a quiet second way next to the download', async ({ page }, info) => {
  test.skip(isPhone(info), 'iPhone installs from the Share menu; there is no install dialog');
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', configurable: true });
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => ({ platform: 'Windows', mobile: false, brands: [{ brand: 'Google Chrome', version: '131' }] }), configurable: true });
  });
  await page.goto('/?demo=1');
  await expect(page.locator('.side-getapp')).toBeVisible();
  await offerInstall(page, 'dismissed');
  await page.locator('.side-getapp').click();
  await expect(page).toHaveURL(/\/get-app$/);
  const card = page.getByTestId('getapp-this');
  await expect(card.locator('a.getapp-download')).toBeVisible();
  // One small closed link, under the download.
  const instead = card.getByRole('button', { name: 'or install from the browser instead' });
  await expect(instead).toHaveAttribute('aria-expanded', 'false');
  await expect(card.getByRole('button', { name: 'Install from the browser', exact: true })).toHaveCount(0);
  await instead.click();
  const install = card.getByRole('button', { name: 'Install from the browser', exact: true });
  await expect(install).toBeVisible();
  await install.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(1);
  // Dismissed: the browser can't show it again until it offers again; the download stays.
  await expect(install).toHaveCount(0);
  await expect(card.locator('a.getapp-download')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/getapp-${info.project.name}-dismissed.png` });

  // Accepting the next offer means installed: the offer goes away.
  await offerInstall(page, 'accepted');
  await card.getByRole('button', { name: 'Install from the browser', exact: true }).click();
  await expect(card).toContainText('Lumen is on this');
  await expect(page.locator('.side-getapp')).toHaveCount(0);
});

test('appinstalled hides the offer; a quiet note shows once', async ({ page }, info) => {
  await page.goto('/?demo=1');
  await homeUp(page);
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  expect(await page.evaluate(() => localStorage.getItem('lumen.installed'))).toBe('1');
  if (!isPhone(info)) {
    await expect(page.locator('.side-getapp')).toHaveCount(0);
    await expect(page.locator('.side-installed')).toHaveText('Lumen is installed. Open it from your desktop.');
    await page.screenshot({ path: `${SHOTS}/getapp-${info.project.name}-installed-note.png` });
  }
  await page.reload();
  await homeUp(page);
  await expect(page.locator('.side-getapp')).toHaveCount(0);
  await expect(page.locator('.side-installed')).toHaveCount(0);
  // In the browser, the page itself says so instead of offering it again.
  await openGetApp(page);
  await expect(page.getByTestId('getapp-this')).toContainText(/Lumen is on this (Mac|Windows|Linux|iPhone)/);
});

/** Open Lumen as another phone's browser. */
async function asPhone(page: Page, userAgent: string) {
  await page.addInitScript((ua) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => ua, configurable: true });
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => undefined, configurable: true });
  }, userAgent);
}

test('iPhone: "Yes, it\'s there" ends every offer for good, and "It\'s not there" brings the steps back', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the phone guide');
  await page.goto('/?demo=1&nudge=1');
  const card = page.getByTestId('welcome');
  await card.getByRole('button', { name: 'Show me how' }).click();
  await expect(card.locator('.guide-step')).toHaveCount(5);
  const yes = card.getByRole('button', { name: "Yes, it's there" });
  await yes.scrollIntoViewIfNeeded();
  expect((await yes.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await yes.click();
  await expect(page.locator('.install-done')).toHaveText('Lumen is installed. Open it from your Home Screen.');
  await expect(card).toHaveCount(0);
  await noOffer(page);

  // For good: after a reload too, and in Settings.
  await page.goto('/settings?demo=1&nudge=1');
  await expect(page.locator('.set-row-btn').first()).toBeVisible();
  await expect(page.locator('.set-row-btn[data-screen="app"]')).toHaveCount(0);
  await openGetApp(page);
  const here = page.getByTestId('getapp-this');
  await expect(here).toContainText('Lumen is on this iPhone. Open it from your Home Screen.');
  await expect(here.getByTestId('phone-guide')).toHaveCount(0);
  await here.getByRole('button', { name: "It's not there. Show me the steps" }).click();
  await expect(here.locator('.guide-step')).toHaveCount(5);
});

test('Android: one tap where the browser offers it, the menu taps where it does not', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone size');
  await asPhone(page, 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36');
  await openGetApp(page);
  const card = page.getByTestId('getapp-this');
  await expect(card.locator('.guide-step strong')).toHaveText(['three dots', 'Install and create shortcut', 'Install']);
  await page.screenshot({ path: `${SHOTS}/getapp-android-steps.png`, fullPage: true });
  await offerInstall(page, 'accepted');
  await expect(card.getByTestId('phone-guide')).toHaveCount(0);
  await card.getByRole('button', { name: 'Install Lumen' }).click();
  await expect(card).toContainText('Lumen is on this Android phone. Open it from your Home screen.');
});

test('inside another app: open the real browser first', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone size');
  await asPhone(page, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0.0.0');
  await openGetApp(page);
  const guide = page.getByTestId('getapp-this').getByTestId('phone-guide');
  await expect(guide).toContainText('First open Lumen in Safari.');
  await expect(page.locator('.getapp-device')).toHaveText('Your iPhone');
  await expect(guide.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await expect(guide.getByRole('button', { name: "Yes, it's there" })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/getapp-in-app.png`, fullPage: true });
});

test('running as the installed app: no offer anywhere, and /get-app goes to Settings', async ({ page }) => {
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q: string) => {
      if (/display-mode:\s*standalone/.test(q)) {
        return { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false } as MediaQueryList;
      }
      return real(q);
    };
  });
  await page.goto('/get-app?demo=1');
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByRole('heading', { name: 'Get the app', level: 1 })).toHaveCount(0);
  await expect(page.locator('.side-getapp')).toHaveCount(0);
  await expect(page.locator('.side-installed')).toHaveCount(0);
});

test('the desktop download shows the version and the file SHA-256 from the release', async ({ page }) => {
  const mac = 'c'.repeat(64), win = 'd'.repeat(64);
  const body = [
    '| Computer | File | SHA-256 |', '|---|---|---|',
    `| Mac | [Lumen-mac.dmg](https://example.invalid/Lumen-mac.dmg) | \`${mac}\` |`,
    `| Windows | [Lumen-windows-setup.exe](https://example.invalid/Lumen-windows-setup.exe) | \`${win}\` |`,
  ].join('\n');
  await page.unroute('https://api.github.com/**');
  await page.route('https://api.github.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tag_name: 'desktop-latest', name: 'Lumen desktop 1.2.3', body }) }));
  await openGetApp(page);
  // The Windows tile is a desktop on every project: its download shows the line and the full hash folded away.
  await page.locator('.getapp-tile[data-device="windows"]').click();
  const steps = page.getByTestId('getapp-steps-windows');
  const check = steps.getByTestId('getapp-check');
  await expect(check).toContainText(`Version 1.2.3 · SHA-256: ${'d'.repeat(12)}…`);
  await expect(check.locator('.getapp-hash')).toBeHidden();
  await check.getByText('Check the file').click();
  await expect(check.locator('.getapp-hash')).toHaveText(win);
  const box = await check.locator('summary').boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(48);
});

test('the Linux download shows a SHA-256 for the .deb too', async ({ page }) => {
  const image = 'e'.repeat(64), deb = 'f'.repeat(64);
  const body = [
    '| Computer | File | SHA-256 |', '|---|---|---|',
    `| Linux | [Lumen-linux.AppImage](https://example.invalid/Lumen-linux.AppImage) | \`${image}\` |`,
    `| Linux (.deb) | [Lumen-linux.deb](https://example.invalid/Lumen-linux.deb) | \`${deb}\` |`,
  ].join('\n');
  await page.unroute('https://api.github.com/**');
  await page.route('https://api.github.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tag_name: 'desktop-latest', name: 'Lumen desktop 1.2.3', body }) }));
  await openGetApp(page);
  await page.locator('.getapp-tile[data-device="linux"]').click();
  const check = page.getByTestId('getapp-steps-linux').getByTestId('getapp-check');
  await expect(check).toContainText(`Version 1.2.3 · SHA-256: ${'e'.repeat(12)}…`);
  await check.getByText('Check the files').click();
  await expect(check.locator('.getapp-hash')).toHaveText([image, deb]);
  await expect(check).toContainText('Lumen-linux.deb');
});

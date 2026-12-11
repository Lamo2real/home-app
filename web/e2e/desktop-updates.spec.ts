import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/**
 * The desktop app downloads (docs/DESKTOP-APP.md), the welcome card and phone chip
 * (docs/INSTALL-AND-SETTINGS.md §3), the new-version pop-up (docs/UPDATES.md), and the phone Plan's
 * words. Screenshots for review in web/review.
 */
const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

const isPhone = (info: TestInfo) => info.project.name.startsWith('iphone');
const RELEASE = 'https://github.com/Lamo2real/home-app/releases/download/desktop-latest';

const UAS = {
  mac: { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'macOS' },
  windows: { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'Windows' },
  linux: { ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'Linux' },
} as const;
type Desk = keyof typeof UAS;

/** Make Chromium look like Chrome on another desktop (user agent and its client hints). */
async function asDevice(page: Page, os: Desk) {
  await page.addInitScript(({ ua, platform }) => {
    Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => ua, configurable: true });
    Object.defineProperty(Navigator.prototype, 'userAgentData', {
      get: () => ({ platform, mobile: false, brands: [{ brand: 'Google Chrome', version: '131' }] }), configurable: true,
    });
  }, UAS[os]);
}

/** Click a download link without leaving the page (the real file lives on GitHub). */
async function clickDownload(page: Page, selector: string) {
  await page.locator(selector).first().evaluate((a) => {
    a.addEventListener('click', (e) => e.preventDefault(), { once: true });
    (a as HTMLAnchorElement).click();
  });
}

/** What GitHub says about the `desktop-latest` release: there (200), not yet (404), or no answer. */
async function release(page: Page, answer: 200 | 404 | 'offline') {
  await page.unroute('https://api.github.com/**');
  await page.route('https://api.github.com/**', (r) => answer === 'offline'
    ? r.abort('internetdisconnected')
    : r.fulfill({ status: answer, contentType: 'application/json', body: answer === 200 ? '{"tag_name":"desktop-latest"}' : '{"message":"Not Found"}' }));
}

// Never the real GitHub API from a test.
test.beforeEach(async ({ page }) => { await release(page, 200); });

// ---------- Get the app: downloads ----------

for (const os of Object.keys(UAS) as Desk[]) {
  test(`Get the app on ${os}: the big button is the download, this OS highlighted`, async ({ page }, info) => {
    test.skip(isPhone(info), 'desktop downloads');
    await asDevice(page, os);
    await page.goto('/get-app?demo=1');
    await expect(page.getByRole('heading', { name: 'Get the app', level: 1 })).toBeVisible();
    await expect(page.locator('.getapp-tile[data-current]')).toHaveCount(1);
    await expect(page.locator(`.getapp-tile[data-device="${os}"]`)).toHaveAttribute('data-current', 'true');

    const card = page.getByTestId('getapp-this');
    const main = card.locator('a.getapp-download');
    const file = { mac: 'Lumen-mac.dmg', windows: 'Lumen-windows-setup.exe', linux: 'Lumen-linux.AppImage' }[os];
    await expect(main).toHaveAttribute('href', `${RELEASE}/${file}`);
    const name = { mac: 'Mac', windows: 'Windows', linux: 'Linux' }[os];
    const label = `Download Lumen for ${name} (${{ mac: '.dmg', windows: '.exe', linux: '.AppImage' }[os]})`;
    await expect(main).toHaveText(label);
    const box = (await main.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    if (os === 'linux') await expect(card.locator('a.getapp-also')).toHaveAttribute('href', `${RELEASE}/Lumen-linux.deb`);
    else await expect(card.locator('a.getapp-also')).toHaveCount(0);
    // The unsigned first open, in plain words. Never the browser's File menu.
    const words = { mac: 'Open Anyway', windows: 'Run anyway', linux: 'Allow executing as program' }[os];
    await expect(card).toContainText(words);
    await expect(card).not.toContainText('Add to Dock');
    // The browser install is one small closed link under the download, on every computer.
    const instead = card.getByRole('button', { name: 'or install from the browser instead' });
    await expect(instead).toHaveAttribute('aria-expanded', 'false');
    expect((await instead.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    expect((await instead.boundingBox())!.y).toBeGreaterThan(box.y);
    await expect(card.getByRole('button', { name: 'Install from the browser', exact: true })).toHaveCount(0);
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
      e.prompt = async () => {};
      e.userChoice = Promise.resolve({ outcome: 'dismissed' });
      window.dispatchEvent(e);
    });
    await expect(card.getByRole('button', { name: 'Install from the browser', exact: true })).toHaveCount(0);
    await instead.click();
    await expect(card.getByRole('button', { name: 'Install from the browser', exact: true })).toBeVisible();
    await instead.click();

    // The sidebar: "Download for <OS>" with its icon, on one line, not cut off.
    const side = page.locator('.side-getapp');
    await expect(side).toHaveText(`Download for ${name}`);
    const fits = await side.evaluate((b) => ({ h: b.getBoundingClientRect().height, sw: b.scrollWidth, cw: b.clientWidth }));
    expect(fits.h).toBeLessThanOrEqual(48);
    expect(fits.sw).toBeLessThanOrEqual(fits.cw);
    if (os === 'windows' && !info.project.name.startsWith('monitor')) {
      // The narrowest sidebar (a 1280 px window): the longest label still fits on one line.
      const was = page.viewportSize()!;
      await page.setViewportSize({ width: 1280, height: 800 });
      const narrow = await side.evaluate((b) => ({ h: b.getBoundingClientRect().height, sw: b.scrollWidth, cw: b.clientWidth }));
      expect(narrow.h).toBeLessThanOrEqual(48);
      expect(narrow.sw).toBeLessThanOrEqual(narrow.cw);
      await page.setViewportSize(was);
    }
    if (os === 'mac') await page.screenshot({ path: `${SHOTS}/getapp-${info.project.name}-download.png`, fullPage: true });

    // Downloading is remembered: the sidebar turns quiet. The big button stays the same, with a small line under it.
    await expect(card.getByTestId('getapp-started')).toHaveText('');
    await clickDownload(page, '[data-testid="getapp-this"] a.getapp-download');
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('lumen.install.downloaded')))!)).toMatchObject({ os });
    await expect(main).toHaveText(label);
    await expect(card).not.toContainText('Download again');
    await expect(card.getByTestId('getapp-started')).toHaveText("Your download has started. Can't find it? Look in your Downloads folder, or click the button again.");
    const row = page.getByTestId('side-downloaded');
    await expect(row).toContainText('On this computer');
    const again = row.getByRole('link', { name: 'Download again' });
    await expect(again).toHaveAttribute('href', `${RELEASE}/${file}`);
    await expect(page.locator('.side-getapp')).toHaveCount(0);
    // One row: the words and the link share a line, nothing wraps or is cut off.
    const geo = await row.evaluate((r) => {
      const t = r.querySelector('.side-downloaded-text')!.getBoundingClientRect();
      const a = r.querySelector('.side-again')!.getBoundingClientRect();
      const box = r.getBoundingClientRect();
      return { h: box.height, tMid: t.top + t.height / 2, aMid: a.top + a.height / 2, tH: t.height, sw: r.scrollWidth, cw: r.clientWidth, aRight: a.right, right: box.right, tRight: t.right, aLeft: a.left };
    });
    expect(geo.tRight).toBeLessThanOrEqual(geo.aLeft); // the words never run under the link
    expect(geo.h).toBeLessThanOrEqual(48);
    expect(Math.abs(geo.tMid - geo.aMid)).toBeLessThanOrEqual(1.5);
    expect(geo.tH).toBeLessThan(24);
    expect(geo.sw).toBeLessThanOrEqual(geo.cw);
    expect(geo.aRight).toBeLessThanOrEqual(geo.right + 0.5);
    if (os === 'mac') await page.locator('.sidebar').screenshot({ path: `${SHOTS}/sidebar-${info.project.name}-downloaded.png` });
    if (os === 'mac' && !info.project.name.startsWith('monitor')) {
      // The narrowest sidebar (a 1280 px window): still one row, nothing overlapping.
      const was = page.viewportSize()!;
      await page.setViewportSize({ width: 1280, height: 800 });
      const n = await row.evaluate((r) => {
        const t = r.querySelector('.side-downloaded-text')!.getBoundingClientRect();
        const a = r.querySelector('.side-again')!.getBoundingClientRect();
        return { h: r.getBoundingClientRect().height, tRight: t.right, aLeft: a.left, aRight: a.right, right: r.getBoundingClientRect().right, tH: t.height };
      });
      expect(n.h).toBeLessThanOrEqual(48);
      expect(n.tH).toBeLessThan(24);
      expect(n.tRight).toBeLessThanOrEqual(n.aLeft);
      expect(n.aRight).toBeLessThanOrEqual(n.right + 0.5);
      await page.locator('.sidebar').screenshot({ path: `${SHOTS}/sidebar-${info.project.name}-downloaded-narrow.png` });
      await page.setViewportSize(was);
    }
  });
}

test('before the release exists: "being prepared", the browser install as a small link, no dead button', async ({ page }, info) => {
  test.skip(isPhone(info), 'desktop downloads');
  await release(page, 404);
  await asDevice(page, 'mac');
  await page.goto('/get-app?demo=1');
  const card = page.getByTestId('getapp-this');
  await expect(card.getByTestId('getapp-preparing')).toHaveText('The download for Mac is being prepared. Try again in a few minutes.');
  await expect(card.locator('a.getapp-download')).toHaveCount(0);
  await expect(card).not.toContainText('Open Anyway');
  const instead = card.getByRole('button', { name: 'or install from the browser instead' });
  await expect(instead).toHaveAttribute('aria-expanded', 'false');
  await instead.click();
  // Chrome on a Mac: the address-bar install button, never File → Add to Dock.
  await expect(card).toContainText('install');
  await expect(card).not.toContainText('Add to Dock');
  // The other computers say the same.
  await page.locator('.getapp-tile[data-device="windows"]').click();
  await expect(page.getByTestId('getapp-steps-windows')).toContainText('The download for Windows is being prepared.');
  await expect(page.getByTestId('getapp-steps-windows').locator('a.getapp-download')).toHaveCount(0);
  // Asked once per tab: the answer is remembered for 10 minutes.
  const saved = JSON.parse((await page.evaluate(() => sessionStorage.getItem('lumen.release.check')))!);
  expect(saved.state).toBe('missing');
  await page.screenshot({ path: `${SHOTS}/getapp-${info.project.name}-preparing.png`, fullPage: true });
});

test('no answer from GitHub: the download still shows', async ({ page }, info) => {
  test.skip(isPhone(info), 'desktop downloads');
  await release(page, 'offline');
  await asDevice(page, 'windows');
  await page.goto('/get-app?demo=1');
  await expect(page.getByTestId('getapp-this').locator('a.getapp-download')).toHaveText('Download Lumen for Windows (.exe)');
  expect(await page.evaluate(() => sessionStorage.getItem('lumen.release.check'))).toBeNull();
});

test('the other desktops have their own download too; phones keep their steps', async ({ page }, info) => {
  await page.goto('/get-app?demo=1');
  if (isPhone(info)) {
    await expect(page.getByTestId('getapp-this').locator('a.getapp-download')).toHaveCount(0);
    await expect(page.getByTestId('getapp-this')).toContainText('Add to Home Screen');
  }
  await page.locator('.getapp-tile[data-device="windows"]').click();
  await expect(page.getByTestId('getapp-steps-windows').locator('a.getapp-download')).toHaveAttribute('href', `${RELEASE}/Lumen-windows-setup.exe`);
  await page.locator('.getapp-tile[data-device="android"]').click();
  await expect(page.getByTestId('getapp-steps-android').locator('a.getapp-download')).toHaveCount(0);
  await expect(page.getByTestId('getapp-steps-android')).toContainText('Install');
});

// ---------- the welcome card and the phone chip ----------

test('the welcome card: off in tests by default, Not now, back after 3 days, at most 3 times', async ({ page }, info) => {
  await page.goto('/?demo=1');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByTestId('welcome')).toHaveCount(0);
  await expect(page.locator('.getapp-chip')).toHaveCount(0);

  await page.goto('/?demo=1&nudge=1');
  const card = page.getByTestId('welcome');
  await expect(card).toBeVisible();
  await expect(card.getByRole('heading')).toHaveText(isPhone(info) ? 'Put Lumen on this iPhone' : /Put Lumen on this (Mac|Windows computer|Linux computer)/);
  await expect(card).toContainText('It opens like a real app, full screen, with its own icon.');
  for (const b of await card.locator('.btn').all()) expect(await b.evaluate((e) => (e as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(48);
  await page.screenshot({ path: `${SHOTS}/welcome-${info.project.name}.png`, animations: 'disabled' });
  if (isPhone(info)) {
    await card.getByRole('button', { name: 'Show me how' }).click();
    await expect(card).toContainText('Add to Home Screen');
    await page.screenshot({ path: `${SHOTS}/welcome-${info.project.name}-steps.png`, animations: 'disabled' });
  } else {
    await expect(card.locator('a.welcome-go')).toHaveAttribute('href', new RegExp(`^${RELEASE}/Lumen-`));
  }

  await card.getByRole('button', { name: 'Not now' }).click();
  await expect(card).toHaveCount(0);
  const stored = JSON.parse((await page.evaluate(() => localStorage.getItem('lumen.install.nudge')))!);
  expect(stored.count).toBe(1);

  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByTestId('welcome')).toHaveCount(0);

  // Three days later it comes back.
  await page.evaluate(() => localStorage.setItem('lumen.install.nudge', JSON.stringify({ dismissedAt: Date.now() - 3.1 * 86400e3, count: 1 })));
  await page.reload();
  await expect(page.getByTestId('welcome')).toBeVisible();
  // After the third Not now, never again.
  await page.evaluate(() => localStorage.setItem('lumen.install.nudge', JSON.stringify({ dismissedAt: Date.now() - 30 * 86400e3, count: 3 })));
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByTestId('welcome')).toHaveCount(0);
});

test('installing hides the card and chip and says so; ?nonudge=1 turns them off', async ({ page }, info) => {
  await page.goto('/?demo=1&nudge=1');
  await expect(page.getByTestId('welcome')).toBeVisible();
  if (isPhone(info)) {
    const chip = page.locator('.getapp-chip');
    await expect(chip).toBeVisible();
    await expect(chip).toHaveText('Get the app');
    expect(await chip.evaluate((e) => (e as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(48);
  } else {
    await expect(page.locator('.getapp-chip')).toBeHidden();
  }
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(page.getByTestId('welcome')).toHaveCount(0);
  await expect(page.locator('.getapp-chip')).toHaveCount(0);
  await expect(page.locator('.install-done')).toHaveText(isPhone(info)
    ? 'Lumen is installed. Open it from your Home Screen.' : 'Lumen is installed. Open it from your desktop.');

  const fresh = await page.context().newPage();
  await fresh.goto('/?demo=1&nonudge=1');
  await expect(fresh.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await expect(fresh.getByTestId('welcome')).toHaveCount(0);
});

test('the phone chip opens Get the app', async ({ page }, info) => {
  test.skip(!isPhone(info), 'the phone has no sidebar, so it gets a chip');
  await page.goto('/?demo=1&nudge=1');
  await page.getByTestId('welcome').getByRole('button', { name: 'Not now' }).click();
  await page.locator('.getapp-chip').click();
  await expect(page).toHaveURL(/\/get-app$/);
});

test('a download from the card stops the nudges', async ({ page }, info) => {
  test.skip(isPhone(info), 'desktop downloads');
  await asDevice(page, 'windows');
  await page.goto('/?demo=1&nudge=1');
  const card = page.getByTestId('welcome');
  await expect(card).toBeVisible();
  await clickDownload(page, '[data-testid="welcome"] a.welcome-go');
  await expect(card).toContainText('More info');
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.getByTestId('welcome')).toHaveCount(0);
  await expect(page.getByTestId('side-downloaded')).toBeVisible();
});

// ---------- inside the desktop app ----------

for (const how of ['user agent', 'window.__LUMEN_DESKTOP__'] as const) {
  test(`inside the desktop app (${how}): no offer anywhere, and Me shows the app's version`, async ({ page }) => {
    await page.addInitScript((how) => {
      if (how === 'user agent') {
        const ua = navigator.userAgent;
        Object.defineProperty(Navigator.prototype, 'userAgent', { get: () => `${ua} LumenDesktop/1.0.0`, configurable: true });
      } else {
        (window as unknown as { __LUMEN_DESKTOP__: unknown }).__LUMEN_DESKTOP__ = { version: '1.0.0', os: 'macos' };
      }
    }, how);
    await page.goto('/?demo=1&nudge=1');
    await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
    await page.waitForTimeout(800);
    await expect(page.getByTestId('welcome')).toHaveCount(0);
    await expect(page.locator('.getapp-chip')).toHaveCount(0);
    await expect(page.locator('.side-getapp')).toHaveCount(0);
    await expect(page.getByTestId('side-downloaded')).toHaveCount(0);

    await page.goto('/get-app?demo=1');
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.locator('.set-row-btn[data-screen="app"]')).toHaveCount(0);

    await page.goto('/settings/me?demo=1');
    await expect(page.getByTestId('desktop-version')).toHaveText(how === 'user agent' ? /^Lumen for (Mac|Windows|Linux|desktop) 1\.0\.0$/ : 'Lumen for Mac 1.0.0');
    await expect(page.getByTestId('app-version')).toContainText('This version:');
  });
}

// ---------- the new-version pop-up (a stubbed navigator.serviceWorker) ----------

type FakeOpts = { waiting: boolean; waitOnUpdate?: boolean; failUpdate?: boolean };

async function fakeServiceWorker(page: Page, opts: FakeOpts) {
  await page.addInitScript((opts: FakeOpts) => {
    const emitter = () => {
      const m = new Map<string, Set<(e?: unknown) => void>>();
      return {
        addEventListener(t: string, l: (e?: unknown) => void) { if (!m.has(t)) m.set(t, new Set()); m.get(t)!.add(l); },
        removeEventListener(t: string, l: (e?: unknown) => void) { m.get(t)?.delete(l); },
        emit(t: string, e?: unknown) { m.get(t)?.forEach((l) => l(e)); },
      };
    };
    const w = window as unknown as { __swMessages: string[]; __fakeSW: unknown };
    w.__swMessages = [];
    const worker = (version: string) => Object.assign(emitter(), {
      state: 'installed',
      postMessage(msg: { type: string }, ports?: MessagePort[]) {
        w.__swMessages.push(msg.type);
        if (msg.type === 'GET_VERSION') ports?.[0]?.postMessage({ version });
      },
    });
    type W = ReturnType<typeof worker>;
    const reg = Object.assign(emitter(), {
      waiting: (opts.waiting ? worker('v2') : null) as W | null,
      installing: null as W | null,
      update: async () => {
        if (opts.failUpdate) throw new TypeError('Failed to fetch');
        if (opts.waitOnUpdate && !reg.waiting) reg.waiting = worker('v2');
      },
    });
    const container = Object.assign(emitter(), { controller: {}, register: async () => reg });
    Object.defineProperty(Navigator.prototype, 'serviceWorker', { get: () => container, configurable: true });
    w.__fakeSW = {
      makeWaiting() {
        const nw = worker('v3');
        nw.state = 'installing';
        reg.installing = nw;
        reg.emit('updatefound');
        nw.state = 'installed';
        reg.installing = null;
        reg.waiting = nw;
        nw.emit('statechange');
      },
      controllerchange() { container.emit('controllerchange'); },
    };
  }, opts);
}

test('a new version: the pop-up, Later (Escape) snoozes it, Update now posts SKIP_WAITING and reloads once', async ({ page }, info) => {
  await fakeServiceWorker(page, { waiting: true });
  await page.goto('/scenes?demo=1');
  const pop = page.getByTestId('update-pop');
  await expect(pop).toBeVisible();
  await expect(pop).toHaveAttribute('role', 'status');
  await expect(pop).toContainText('A new version of Lumen is ready.');
  const now = pop.getByRole('button', { name: 'Update now' });
  const later = pop.getByRole('button', { name: 'Later' });
  await expect(now).toBeFocused();
  for (const b of [now, later]) expect(await b.evaluate((e) => (e as HTMLElement).offsetHeight)).toBeGreaterThanOrEqual(48);
  expect(await pop.evaluate((el) => getComputedStyle(el).cursor)).toBe('default');
  await page.screenshot({ path: `${SHOTS}/update-${info.project.name}.png`, animations: 'disabled' });

  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('lumen.update.snooze')))!)).toMatchObject({ version: 'v2' });

  // The next launch shows it again.
  await page.reload();
  await expect(pop).toBeVisible();
  await later.click();
  await expect(pop).toHaveCount(0);
  await page.reload();
  await expect(pop).toBeVisible();

  await page.evaluate(() => { (window as unknown as { __before: boolean }).__before = true; });
  await now.click();
  expect(await page.evaluate(() => (window as unknown as { __swMessages: string[] }).__swMessages)).toContain('SKIP_WAITING');
  await Promise.all([
    page.waitForEvent('load'),
    page.evaluate(() => (window as unknown as { __fakeSW: { controllerchange: () => void } }).__fakeSW.controllerchange()),
  ]);
  await expect(page).toHaveURL(/\/scenes\?demo=1$/);
  expect(await page.evaluate(() => (window as unknown as { __before?: boolean }).__before)).toBeUndefined();
  expect(await page.evaluate(() => sessionStorage.getItem('lumen.update.reloadedAt'))).not.toBeNull();
});

test('the pop-up waits while a dialog is open and while the Plan is open, then shows elsewhere', async ({ page }, info) => {
  await fakeServiceWorker(page, { waiting: false });
  await page.goto('/plan?demo=1');
  await page.waitForFunction(() => (window as unknown as { __lumenStore?: { get: () => { status: string } } }).__lumenStore?.get().status === 'ready');
  if (isPhone(info)) {
    const expand = page.getByRole('button', { name: 'Expand the inspector' });
    if (await expand.isVisible()) await expand.click({ timeout: 5000 }).catch(() => {}); // the sheet may open by itself first
  }
  await page.getByRole('button', { name: 'Start from an empty plan' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => (window as unknown as { __fakeSW: { makeWaiting: () => void } }).__fakeSW.makeWaiting());
  await page.waitForTimeout(1200);
  await expect(page.getByTestId('update-pop')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // Still on the Plan: it would cover the Plan's sheet or inspector, so it keeps waiting.
  await page.waitForTimeout(1200);
  await expect(page.getByTestId('update-pop')).toHaveCount(0);
  await page.evaluate(() => { history.pushState(null, '', '/scenes?demo=1'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.getByTestId('update-pop')).toBeVisible();
});

test('the pop-up never takes focus from a field, and Escape outside it is not Later', async ({ page }) => {
  await fakeServiceWorker(page, { waiting: false });
  await page.goto('/scenes?demo=1');
  await page.waitForFunction(() => (window as unknown as { __lumenStore?: { get: () => { status: string } } }).__lumenStore?.get().status === 'ready');
  // A field the owner is typing in (any text field behaves the same).
  await page.evaluate(() => {
    const i = document.createElement('input');
    i.id = 'typing'; i.type = 'text';
    document.body.appendChild(i);
    i.focus();
  });
  await page.evaluate(() => (window as unknown as { __fakeSW: { makeWaiting: () => void } }).__fakeSW.makeWaiting());
  await page.waitForTimeout(1200);
  await expect(page.getByTestId('update-pop')).toHaveCount(0);
  // Done typing: focus leaves the field, the pop-up appears, and doesn't grab focus from the button pressed.
  await page.evaluate(() => { const i = document.getElementById('typing')!; i.blur(); i.remove(); });
  const pop = page.getByTestId('update-pop');
  await expect(pop).toBeVisible();
  await expect(pop.getByRole('button', { name: 'Update now' })).toBeFocused(); // nothing had focus
  // Escape somewhere else on the page does not snooze.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('Escape');
  await expect(pop).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('lumen.update.snooze'))).toBeNull();
});

test('Help → Check for updates: "newest version", or the pop-up when one is found', async ({ page }) => {
  await fakeServiceWorker(page, { waiting: false });
  await page.goto('/settings/help?demo=1');
  const check = page.getByRole('button', { name: 'Check for updates' });
  await check.click();
  await expect(page.getByTestId('update-check')).toHaveText('You have the newest version.');
  await expect(page.getByTestId('update-pop')).toHaveCount(0);

  const fresh = await page.context().newPage();
  await fakeServiceWorker(fresh, { waiting: false, waitOnUpdate: true });
  await fresh.goto('/settings/help?demo=1');
  await fresh.getByRole('button', { name: 'Check for updates' }).click();
  await expect(fresh.getByTestId('update-pop')).toBeVisible();

  // Offline: says so plainly instead of "newest version".
  const offline = await page.context().newPage();
  await fakeServiceWorker(offline, { waiting: false, failUpdate: true });
  await offline.goto('/settings/help?demo=1');
  await offline.getByRole('button', { name: 'Check for updates' }).click();
  await expect(offline.getByTestId('update-check')).toHaveText("Couldn't check right now. Are you online? Try again later.");
});

test('the welcome card steps aside while the update pop-up is up, and comes back after Later', async ({ page }, info) => {
  await fakeServiceWorker(page, { waiting: false });
  await page.goto('/?demo=1&nudge=1');
  const card = page.getByTestId('welcome');
  const pop = page.getByTestId('update-pop');
  await expect(card).toBeVisible();
  await page.evaluate(() => (window as unknown as { __fakeSW: { makeWaiting: () => void } }).__fakeSW.makeWaiting());
  await expect(pop).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/update-home-${info.project.name}.png`, animations: 'disabled' });
  await pop.getByRole('button', { name: 'Later' }).click();
  await expect(pop).toHaveCount(0);
  await expect(card).toBeVisible();
});

test('Settings → Me shows this version', async ({ page }) => {
  await page.goto('/settings/me?demo=1');
  await expect(page.getByTestId('app-version')).toHaveText(/^This version: \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  await expect(page.getByTestId('desktop-version')).toHaveCount(0);
});

// ---------- the phone Plan's words and looks ----------

test('phone Plan: touch words, the sheet hides the scale bar, only the active tool looks chosen', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone');
  await page.goto('/plan?demo=1');
  await page.waitForFunction(() => (window as unknown as { __lumenStore?: { get: () => { status: string } } }).__lumenStore?.get().status === 'ready');
  const bar = page.getByRole('toolbar', { name: 'Plan tools' });
  await bar.getByRole('button', { name: 'Wall', exact: true }).click();
  // Straight away (no fade): Select is not lit while Wall is.
  const bg = (name: string) => bar.getByRole('button', { name, exact: true }).evaluate((b) => getComputedStyle(b).backgroundColor);
  expect(await bg('Select')).toBe('rgba(0, 0, 0, 0)');
  expect(await bg('Wall')).not.toBe('rgba(0, 0, 0, 0)');

  await page.getByRole('button', { name: 'Expand the inspector' }).click();
  const help = page.locator('.plan-tool-help');
  await expect(help).toContainText('Tap where a wall starts');
  await expect(help).not.toContainText(/click|Esc|Shift|double/i);
  await expect(page.locator('.plan-panel')).not.toContainText(/Esc\b|double-click|Shift/);
  // The open sheet is solid and on top: the scale bar's "Sizes in cm" can't show through it.
  const covered = await page.locator('.plan-scale-unit').evaluate((u) => {
    const r = u.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!top?.closest('.plan-panel');
  });
  expect(covered).toBe(true);
  expect(await page.locator('.plan-panel').evaluate((p) => getComputedStyle(p).backgroundColor)).toBe('rgb(27, 22, 18)');

  for (const t of ['Door', 'Furniture', 'Lamp']) {
    await bar.getByRole('button', { name: t, exact: true }).click();
    const expand = page.getByRole('button', { name: 'Expand the inspector' });
    if (await expand.isVisible()) await expand.click({ timeout: 5000 }).catch(() => {}); // the sheet may open by itself first
    await expect(page.locator('.plan-tool-help').first()).not.toContainText(/click|Esc|Shift|double/i);
  }
  await page.screenshot({ path: `${SHOTS}/plan-tools-${info.project.name}.png` });
});

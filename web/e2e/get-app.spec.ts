import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

/** Get the app (docs/INSTALL-AND-SETTINGS.md §1). Screenshots for review in web/review. */
const SHOTS = 'review';
mkdirSync(SHOTS, { recursive: true });

const phone = (name: string) => name.startsWith('iphone');

/** The tile this browser should light up: the phone project is an iPhone; desktops run on the host. */
function expected(project: string): { device: string; line: RegExp; label: string } {
  if (phone(project)) return { device: 'ios', line: /Your iPhone · Safari/, label: 'iPhone' };
  if (process.platform === 'win32') return { device: 'windows', line: /Your Windows computer · Chrome/, label: 'Windows' };
  if (process.platform === 'linux') return { device: 'linux', line: /Your Linux computer · Chrome/, label: 'Linux' };
  return { device: 'mac', line: /Your Mac · Chrome/, label: 'Mac' };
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
  const want = expected(info.project.name);
  await openGetApp(page);
  const card = page.getByTestId('getapp-this');
  await expect(card).toContainText(want.line);
  await expect(card).toContainText("You're on this one");
  await expect(card).toHaveCSS('border-top-color', 'rgb(242, 179, 92)');

  const tiles = page.locator('.getapp-tile');
  await expect(tiles).toHaveCount(6);
  await expect(page.locator('.getapp-tile[data-current]')).toHaveCount(1);
  await expect(page.locator(`.getapp-tile[data-device="${want.device}"]`)).toHaveAttribute('data-current', 'true');
  await expect(page.locator(`.getapp-tile[data-device="${want.device}"]`)).toContainText('This one');

  if (phone(info.project.name)) {
    // iPhone: the 3 picture steps, Share → Add to Home Screen → Add. The tab bar keeps its 5 tabs.
    await expect(card.locator('.getapp-step')).toHaveCount(3);
    await expect(card).toContainText('Add to Home Screen');
    await expect(page.locator('nav.tabbar .tab')).toHaveCount(5);
    await expect(page.locator('nav.tabbar .tab[aria-current="page"]')).toHaveText(/Settings/);
  } else {
    // No install dialog from the browser yet: the menu steps instead.
    await expect(card.locator('.getapp-step').first()).toBeVisible();
    await expect(page.locator('.side-getapp')).toHaveText(`Get the app for ${want.label}`);
    await expect(page.locator('.side-getapp')).toHaveAttribute('aria-current', 'page');
  }

  // Each tile opens its steps.
  const other = phone(info.project.name) ? 'windows' : 'ios';
  await page.locator(`.getapp-tile[data-device="${other}"]`).click();
  await expect(page.locator(`.getapp-tile[data-device="${other}"]`)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId(`getapp-steps-${other}`)).toBeVisible();
  await expect(page.getByTestId(`getapp-steps-${other}`).getByRole('button', { name: 'Copy link' })).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.locator(`.getapp-tile[data-device="${other}"]`).click(); // close it again for the picture
  await page.screenshot({ path: `${SHOTS}/getapp-${info.project.name}.png`, fullPage: true });
});

test('the browser install dialog: one button shows it; dismissed keeps the button and adds the menu steps', async ({ page }, info) => {
  test.skip(phone(info.project.name), 'iPhone installs from the Share menu; there is no install dialog');
  await page.goto('/?demo=1');
  await expect(page.locator('.side-getapp')).toBeVisible();
  await offerInstall(page, 'dismissed');
  await page.locator('.side-getapp').click();
  await expect(page).toHaveURL(/\/get-app$/);
  const install = page.getByRole('button', { name: 'Install Lumen' });
  await expect(install).toBeVisible();
  await expect(page.getByTestId('getapp-this').locator('.getapp-step')).toHaveCount(0);
  await install.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(1);
  await expect(install).toBeVisible();
  await expect(page.getByTestId('getapp-this').locator('.getapp-fallback .getapp-step').first()).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/getapp-${info.project.name}-dismissed.png` });

  // Accepting the next offer means installed: the offer goes away.
  await offerInstall(page, 'accepted');
  await install.click();
  await expect(page.getByTestId('getapp-this')).toContainText('Lumen is on this');
  await expect(page.locator('.side-getapp')).toHaveCount(0);
});

test('appinstalled hides the offer; a quiet note shows once', async ({ page }, info) => {
  await page.goto('/?demo=1');
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  expect(await page.evaluate(() => localStorage.getItem('lumen.installed'))).toBe('1');
  if (!phone(info.project.name)) {
    await expect(page.locator('.side-getapp')).toHaveCount(0);
    await expect(page.locator('.side-installed')).toHaveText('Lumen is installed. Open it from your desktop.');
    await page.screenshot({ path: `${SHOTS}/getapp-${info.project.name}-installed-note.png` });
  }
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Scenes' })).toBeVisible();
  await expect(page.locator('.side-getapp')).toHaveCount(0);
  await expect(page.locator('.side-installed')).toHaveCount(0);
  // In the browser, the page itself says so instead of offering it again.
  await openGetApp(page);
  await expect(page.getByTestId('getapp-this')).toContainText(/Lumen is on this (Mac|Windows|Linux|iPhone)/);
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

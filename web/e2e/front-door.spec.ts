import { expect, test, type Page } from './test';
import { SHOTS } from './helpers';
import { deflateSync } from 'node:zlib';

/** The pages somebody meets first: password reset, the phone camera's page, and adding real picture files. */

const LONG = 'a.very.long.address.that.goes.on.and.on.and.on.and.on@averyverylongdomainname.example.com';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' };

async function deployed(page: Page) {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/config.json', (r) => r.fulfill({ json: { apiBase: '/api', region: 'eu-north-1', auth: { clientId: 'testclient' } } }));
  await page.route('https://cognito-idp.eu-north-1.amazonaws.com/', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors });
    sent.push(r.request().postDataJSON() as Record<string, unknown>);
    return r.fulfill({ headers: cors, json: {} });
  });
  return sent;
}

test('forgot password: a long address stays in the card, a pasted code keeps its digits, an invited person is told where to look', async ({ page }, info) => {
  const sent = await deployed(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await page.getByLabel('Email').fill(LONG);
  await page.getByRole('button', { name: 'Send code' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect(page.getByText('If you were invited and have never signed in', { exact: false })).toBeVisible();
  const card = (await page.locator('.auth-card').boundingBox())!;
  const text = await page.locator('.auth-card .splash-text').evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect().right; });
  expect(text).toBeLessThanOrEqual(card.x + card.width);
  await page.screenshot({ path: `${SHOTS}/front-${info.project.name}-reset.png` });

  // As pasted from the email, words and all.
  await page.getByLabel('Code from the email').fill('Your code is 123 456.');
  await expect(page.getByLabel('Code from the email')).toHaveValue('123456');
  await page.getByLabel('New password').fill('A-much-better-Passw0rd');
  await page.getByRole('button', { name: 'Set password' }).click();
  await expect(page.getByRole('status')).toHaveText('Password changed. Sign in with your new one.');
  expect(sent.at(-1)).toMatchObject({ ConfirmationCode: '123456' });
});

test('phone camera page with no internet: says so, and Try again opens the tour’s next word', async ({ page }) => {
  await deployed(page);
  let online = false;
  await page.route('**/api/snap/session', (r) => (online
    ? r.fulfill({ status: 410, json: { error: { code: 'pairing_expired', message: 'Gone.' } } })
    : r.abort('internetdisconnected')));
  await page.goto(`/snap#${'a'.repeat(22)}`);
  await expect(page.getByRole('heading', { name: 'The photo tour did not open' })).toBeVisible();
  const again = page.getByRole('button', { name: 'Try again' });
  expect((await again.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
  online = true;
  await again.click();
  // A code that really is over says that, and offers no try that cannot work.
  await expect(page.getByRole('heading', { name: 'This code does not work' })).toBeVisible();
  await expect(again).toHaveCount(0);
});

/** A real PNG, made here: grey lines on a see-through sheet. */
function png(w: number, h: number): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x % 100 < 6 || y % 100 < 6) raw.set([60, 60, 60, 255], y * (w * 4 + 1) + 1 + x * 4);
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length); out.write(type, 4); data.copy(out, 8);
    let c = 0xffffffff;
    for (const v of out.subarray(4, data.length + 8)) c = table[(c ^ v) & 0xff]! ^ (c >>> 8);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, data.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('floor plan files: broken ones say what to do, a big PNG and a bare SVG open', async ({ page }) => {
  // The demo has no AI: the picture goes straight to the measuring line.
  await page.goto('/?demo=1');
  await page.goto('/plan/import');
  const input = page.locator('label.imp-file input[type=file]');
  const add = (name: string, mimeType: string, buffer: Buffer) => input.setInputFiles({ name, mimeType, buffer });
  const line = page.getByRole('group', { name: 'Your floor plan with the measuring line' });
  const other = page.getByRole('button', { name: 'Pick another picture' });

  for (const [name, type, says] of [['empty.jpg', 'image/jpeg', 'take a screenshot'], ['photo.heic', '', 'HEIC|screenshot'], ['notes.txt', 'text/plain', 'not a picture']] as const) {
    await add(name, type, name === 'empty.jpg' ? Buffer.alloc(0) : Buffer.from('not a picture at all'));
    await expect(page.getByRole('alert')).toContainText(new RegExp(says, 'i'));
  }
  await add('plan.png', 'image/png', png(3000, 2000));
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute('viewBox', '0 0 2048 1365');

  // A file let go beside the picture is refused: the browser would open it in place of Lumen.
  const refused = await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'second.png', { type: 'image/png' }));
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data });
    document.body.dispatchEvent(drop);
    return drop.defaultPrevented;
  });
  expect(refused).toBe(true);
  await other.click();

  // As copied out of a web page: no xmlns.
  await add('plan.svg', 'image/svg+xml', Buffer.from('<svg width="800" height="600"><path d="M50 50H750V550H50Z" fill="none" stroke="#000" stroke-width="12"/></svg>'));
  await expect(line).toBeVisible();
  await expect(line).toHaveAttribute('viewBox', '0 0 2048 1536');
});

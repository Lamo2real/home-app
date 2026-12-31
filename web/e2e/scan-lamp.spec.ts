/**
 * Scan a lamp (docs/HUE.md "Scan a lamp"): the whole way in the demo, from the code to a table lamp on its table, and
 * the reader library reading a real picture of a made-up code. No camera, no network, no real code.
 */
import { deflateSync, crc32 } from 'node:zlib';
import qrcode from 'qrcode-generator';
import { isPhone, layout, openPanel, SHOTS, stopsMoving, storeReady, tool, watchErrors } from './helpers';
import { expect, test, type Page } from './test';

/** A made-up lamp code of the Hue shape. The demo knows the address ending 01, and finds 02 when it searches. */
const hue = (end: '01' | '02') => `HUE:Z:${'0'.repeat(36)} M:00000000000000${end} D:L3B A:1234`;

/** A PNG of a QR code, black on white with its quiet border. */
function qrPng(text: string, dot = 8): Buffer {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const modules = code.getModuleCount(), side = (modules + 8) * dot;
  const raw = Buffer.alloc((side + 1) * side, 255);
  for (let y = 0; y < side; y++) {
    raw[y * (side + 1)] = 0;
    for (let x = 0; x < side; x++) {
      const row = Math.floor(y / dot) - 4, col = Math.floor(x / dot) - 4;
      if (row >= 0 && col >= 0 && row < modules && col < modules && code.isDark(row, col)) raw[y * (side + 1) + 1 + x] = 0;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length);
    out.write(type, 4);
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(side, 0);
  head.writeUInt32BE(side, 4);
  head[8] = 8; // bit depth; colour type 0 (grey) is already in place
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const photo = (page: Page, text: string) =>
  page.locator('.scan-lamp input[type="file"]').setInputFiles({ name: 'code.png', mimeType: 'image/png', buffer: qrPng(text) });

/** Every visible control of the sheet shorter than a finger needs, and whether it is wider than its box. */
const badly = (page: Page) => page.evaluate(() => {
  const sheet = document.querySelector<HTMLElement>('.scan-lamp')!;
  const small = [...sheet.querySelectorAll<HTMLElement>('button, summary, label.btn, input.input')]
    .filter((e) => e.offsetHeight > 0 && e.offsetHeight < 48).map((e) => `${e.textContent!.trim()} ${e.offsetHeight}px`);
  return sheet.scrollWidth > sheet.clientWidth ? [...small, 'sideways'] : small;
});

const sheet = (page: Page) => page.getByRole('dialog');

test('scan a lamp in the demo: add it, say it is a table lamp, tap a table, and it is never placed twice', async ({ page }, info) => {
  const errors = watchErrors(page);
  // The test hook: what the browser's own reader says it sees.
  await page.addInitScript((text) => {
    Object.defineProperty(window, 'BarcodeDetector', {
      configurable: true,
      value: class {
        static getSupportedFormats = async () => ['qr_code'];
        detect = async () => [{ rawValue: text }];
      },
    });
  }, hue('02'));
  await page.goto('/settings/lights?demo=1');
  await storeReady(page);
  const mine = async () => (await layout(page)).fixtures.filter((f) => f.hueLightId === 'demo-qr-lamp');

  await page.getByRole('button', { name: 'Scan a lamp' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Open the camera' })).toBeVisible();
  expect(await badly(page)).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/scan-1-${info.project.name}.png`, animations: 'disabled' });

  await photo(page, hue('02'));
  await expect(sheet(page)).toContainText('Got it.');
  await expect(sheet(page)).toHaveAttribute('data-state', 'got');
  await expect(sheet(page).getByRole('listitem')).toHaveCount(1);
  // The same one again: told, and still in the tray once.
  await photo(page, hue('02'));
  await expect(sheet(page).getByRole('alert')).toHaveText('You just scanned this one.');
  await expect(sheet(page).getByRole('listitem')).toHaveCount(1);
  expect(await badly(page)).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/scan-2-add-${info.project.name}.png` });

  await sheet(page).getByRole('button', { name: 'Add this lamp' }).click();
  await expect(sheet(page)).toContainText('Searching…');
  await expect(sheet(page)).toContainText('Found your new lamp.', { timeout: 30_000 });
  await sheet(page).getByRole('button', { name: 'Office' }).click();
  await expect(sheet(page)).toContainText('It is in Office.');
  expect(await badly(page)).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/scan-3-found-${info.project.name}.png` });

  await sheet(page).getByRole('button', { name: 'Next' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'What is it?' })).toBeVisible();
  await expect(sheet(page).getByRole('group', { name: 'Type of lamp' }).getByRole('button')).toHaveText(['Ceiling', 'Hanging', 'Wall', 'Floor', 'Table', 'Strip']);
  await sheet(page).getByText('More', { exact: true }).click();
  await expect(sheet(page).getByRole('button', { name: 'Chandelier' })).toBeVisible();
  expect(await badly(page)).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/scan-4-kind-${info.project.name}.png` });

  await sheet(page).getByRole('button', { name: 'Table', exact: true }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/plan/);
  await expect(page.locator('.plan-drawing')).toContainText('Scanned lamp');
  expect(await mine()).toEqual([]);
  const table = page.locator('[data-hit="furniture"][data-id="living-coffee"]');
  await stopsMoving(table);
  await page.screenshot({ path: `${SHOTS}/scan-5-place-${info.project.name}.png` });
  const box = (await table.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(async () => (await mine()).length).toBe(1);
  expect((await mine())[0]).toMatchObject({ kind: 'table_lamp', standsOn: 'living-coffee' });
  await expect(page.getByTestId('stand-note')).toContainText('On the coffee table.');
  // One lamp was asked for: the tool does not go on to another.
  await expect(page.getByRole('toolbar', { name: 'Plan tools' }).getByRole('button', { name: 'Select', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: `${SHOTS}/scan-6-placed-${info.project.name}.png` });

  // The table is in the living room and Office was picked: the sheet comes back and says so.
  await expect(sheet(page)).toContainText('You put the lamp in the Living room.');
  await expect(sheet(page)).toContainText('But you picked the Office for it. It still goes on and off with the Office.');
  expect(await badly(page)).toEqual([]);
  await page.screenshot({ path: `${SHOTS}/scan-6-elsewhere-${info.project.name}.png`, animations: 'disabled' });
  await sheet(page).getByRole('button', { name: 'Leave it there' }).click();
  await expect(sheet(page)).toHaveCount(0);
  expect((await mine())[0]).toMatchObject({ standsOn: 'living-coffee' });

  // Scanned again, from the Plan's own list: it is known, and shown where it is.
  await tool(page, 'Lamp');
  if (isPhone(info)) await openPanel(page);
  await page.locator('.plan-panel').getByRole('button', { name: 'Scan a lamp' }).click();
  await photo(page, hue('02'));
  await expect(sheet(page).getByRole('alert')).toHaveText('This lamp is already added.');
  await expect(sheet(page)).toContainText('Scanned lamp is already added');
  await expect(sheet(page).getByRole('button', { name: /^Add/ })).toHaveCount(0);
  await page.screenshot({ path: `${SHOTS}/scan-7-known-${info.project.name}.png` });
  await sheet(page).getByRole('button', { name: 'Show it on the plan' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__lumenStore!.get().planSelection)).toEqual({ type: 'fixture', id: (await mine())[0]!.id });
  expect((await mine()).length).toBe(1);
  expect(errors).toEqual([]);
});

test('a real picture of a code is read where the browser has no reader of its own', async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.addInitScript(() => { Object.defineProperty(window, 'BarcodeDetector', { configurable: true, value: undefined }); });
  await page.goto('/settings/lights?demo=1');
  await storeReady(page);
  await page.getByRole('button', { name: 'Scan a lamp' }).click();
  await photo(page, hue('01'));
  await expect(sheet(page)).toContainText('Arc lamp is already added', { timeout: 30_000 });
  await expect(sheet(page).getByRole('button', { name: 'Show it on the plan' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/scan-library-${info.project.name}.png` });
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

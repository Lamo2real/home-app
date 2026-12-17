import { describe, expect, it, vi } from 'vitest';
import { downloadFile, photoFileName, savePhotos, saveWay } from '../src/lib/save-photos';

/** docs/LAYOUT-IMPORT.md "Look back, choose, save": "Save to my phone". */
const file = (name = 'a.jpg') => new File([new Uint8Array(3)], name, { type: 'image/jpeg' });

describe('save to my phone', () => {
  it('names each photo after its room and shot', () => {
    expect(photoFileName('Living room', 0)).toBe('living-room-1.jpg');
    expect(photoFileName("Emma's room", 11, 'image/jpeg')).toBe('emma-s-room-12.jpg');
    expect(photoFileName('Kök', 2, 'image/heic')).toBe('kok-3.heic');
    expect(photoFileName('  ', 0, 'image/png')).toBe('room-1.png');
  });
  it('shares the files where the browser can, else downloads them one by one', async () => {
    const files = [file(), file('b.jpg')];
    const share = vi.fn(async () => {});
    expect(saveWay({ share, canShare: () => true }, files)).toBe('share');
    expect(saveWay({ share, canShare: () => false }, files)).toBe('download');
    expect(saveWay({}, files)).toBe('download');
    expect(saveWay({ share, canShare: () => { throw new Error('no'); } }, files)).toBe('download');
    const download = vi.fn();
    expect(await savePhotos(files, { share, canShare: () => true }, download)).toBe('shared');
    expect(share).toHaveBeenCalledWith({ files });
    expect(download).not.toHaveBeenCalled();
    expect(await savePhotos(files, {}, download)).toBe('downloaded');
    expect(download.mock.calls.map((c) => (c[0] as File).name)).toEqual(['a.jpg', 'b.jpg']);
    expect(await savePhotos([], {}, download)).toBe('nothing');
  });
  it('a closed share sheet is not an error; a refused one downloads nothing after the tap (the page asks for a new tap)', async () => {
    const download = vi.fn();
    const abort = Object.assign(new Error('closed'), { name: 'AbortError' });
    expect(await savePhotos([file()], { share: async () => { throw abort; }, canShare: () => true }, download)).toBe('cancelled');
    expect(download).not.toHaveBeenCalled();
    const refused = Object.assign(new Error('no'), { name: 'NotAllowedError' });
    expect(await savePhotos([file()], { share: async () => { throw refused; }, canShare: () => true }, download)).toBe('refused');
    expect(download).not.toHaveBeenCalled();
  });
  it('downloads straight away, inside the tap, when the browser cannot share files', () => {
    const download = vi.fn();
    void savePhotos([file(), file()], { canShare: () => false, share: async () => {} }, download);
    expect(download).toHaveBeenCalledTimes(2);
  });
  it('opens the share sheet before anything is awaited (inside the tap)', () => {
    const share = vi.fn(() => new Promise<void>(() => {}));
    void savePhotos([file()], { share, canShare: () => true });
    expect(share).toHaveBeenCalledTimes(1);
  });
  it('a download is a link with the file name, clicked once', () => {
    URL.createObjectURL ??= () => 'blob:x';
    URL.revokeObjectURL ??= () => {};
    const clicks: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicks.push(this.download); });
    downloadFile(file('living-room-1.jpg'));
    expect(clicks).toEqual(['living-room-1.jpg']);
    expect(document.querySelectorAll('a[download]')).toHaveLength(0);
    click.mockRestore();
  });
});

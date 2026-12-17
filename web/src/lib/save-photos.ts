/**
 * "Save to my phone" in the photo tour (docs/LAYOUT-IMPORT.md "Look back, choose, save"). A web page can't put a
 * photo into the phone's Photos by itself, so the photos taken with the camera in the tour are kept in this page
 * (memory only) and handed over when the owner taps: the share sheet where the browser can share files (on an
 * iPhone it has "Save N images", which puts them in Photos), else a download of each one.
 */

/** "living-room-3.jpg": the room's name in plain letters and the shot's number (from 1). */
export function photoFileName(room: string, shot: number, type = 'image/jpeg'): string {
  const slug = room.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'room';
  const ext = /heic/.test(type) ? 'heic' : /heif/.test(type) ? 'heif' : /png/.test(type) ? 'png' : /webp/.test(type) ? 'webp' : 'jpg';
  return `${slug}-${shot + 1}.${ext}`;
}

/** What the page needs of the browser to share files. */
export type ShareNav = {
  canShare?: (data: ShareData) => boolean;
  share?: (data: ShareData) => Promise<void>;
};

/** How the photos would be saved here: the share sheet, or downloads. */
export function saveWay(nav: ShareNav, files: File[]): 'share' | 'download' {
  try {
    return files.length > 0 && typeof nav.share === 'function' && !!nav.canShare?.({ files }) ? 'share' : 'download';
  } catch {
    return 'download';
  }
}

/** Downloads one file with a link (a[download]); its address is let go of a minute later. */
export function downloadFile(file: File, doc: Document = document): void {
  const url = URL.createObjectURL(file);
  const a = doc.createElement('a');
  a.href = url;
  a.download = file.name;
  a.rel = 'noopener';
  a.style.display = 'none';
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * Saves `files`. Call it straight from the tap (the browser only shares or downloads inside one): the share sheet
 * is opened, or the downloads start, before anything is awaited. A share the owner closes is 'cancelled', not an
 * error. A share the browser refuses is 'refused': nothing is downloaded then, because the tap is over by the time
 * the browser says no (Safari would block the downloads); the page offers a new tap ("Download them") instead.
 */
export async function savePhotos(files: File[], nav: ShareNav = navigator, download: (f: File) => void = downloadFile): Promise<'shared' | 'downloaded' | 'cancelled' | 'refused' | 'nothing'> {
  if (!files.length) return 'nothing';
  if (saveWay(nav, files) === 'share') {
    try {
      await nav.share!({ files });
      return 'shared';
    } catch (e) {
      return (e as { name?: string } | null)?.name === 'AbortError' ? 'cancelled' : 'refused';
    }
  }
  for (const f of files) download(f);
  return 'downloaded';
}

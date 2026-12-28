/**
 * New from a photo (docs/MODES.md, D11): pick or take a photo, five of its colours, try them, keep them. The photo is
 * read here and thrown away; it never leaves the device (lib/photo-colours.ts).
 */
import { Camera, Images, Play, Star } from 'lucide-react';
import { useRef, useState } from 'react';
import { photoColours, type PhotoColour } from '../../lib/photo-colours';
import { Sheet } from './Sheet';
import { Dots } from './Share';

/** A small copy of the picture: its colours are the same, and it is read at once. */
const SIDE = 64;

async function coloursOf(file: File): Promise<PhotoColour[]> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIDE;
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bitmap, 0, 0, SIDE, SIDE);
    return photoColours(g.getImageData(0, 0, SIDE, SIDE).data);
  } finally {
    bitmap.close();
  }
}

export function FromPhoto({ onTry, onKeep, onClose }: {
  onTry: (colours: PhotoColour[]) => void; onKeep: (colours: PhotoColour[]) => Promise<void>; onClose: () => void;
}) {
  const take = useRef<HTMLInputElement>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [colours, setColours] = useState<PhotoColour[] | null>(null);
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const read = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = ''; // the same photo can be picked again
    if (!file) return;
    setBad(false);
    try {
      const got = await coloursOf(file);
      setColours(got.length ? got : null);
      setBad(!got.length);
    } catch {
      setColours(null);
      setBad(true);
    }
  };
  return (
    <Sheet title="New from a photo" onClose={onClose}>
      <p className="scene-sheet-text">Lumen picks the colours. The photo stays on this device.</p>
      <div className="scene-sheet-keys">
        <button type="button" className="btn" onClick={() => take.current?.click()}><Camera size={18} aria-hidden="true" /> Take a photo</button>
        <button type="button" className="btn" onClick={() => pick.current?.click()}><Images size={18} aria-hidden="true" /> Pick a photo</button>
      </div>
      <input ref={take} type="file" accept="image/*" capture="environment" hidden data-testid="photo-take" onChange={(e) => void read(e.currentTarget)} />
      <input ref={pick} type="file" accept="image/*" hidden data-testid="photo-pick" onChange={(e) => void read(e.currentTarget)} />
      {bad && <p className="scene-sheet-text" role="alert">Lumen can’t find colours in that photo. Try another one.</p>}
      {colours && (
        <>
          <Dots colours={colours.map((c) => c.hex)} label={`${colours.length} colours from your photo`} />
          <div className="scene-sheet-keys">
            <button type="button" className="btn" onClick={() => onTry(colours)}><Play size={18} aria-hidden="true" /> Try it</button>
            <button type="button" className="btn primary" disabled={busy}
              onClick={async () => { setBusy(true); await onKeep(colours); setBusy(false); }}><Star size={18} aria-hidden="true" /> Keep it</button>
          </div>
        </>
      )}
    </Sheet>
  );
}

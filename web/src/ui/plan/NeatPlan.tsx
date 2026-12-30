/**
 * "Make it neat" on the Plan: one key joins near corners and straightens near-straight walls, as one undo step, and
 * a small plate says what was done, with "Keep it" and "Put it back" (docs/LAYOUT-EDITOR.md "Make it neat").
 */
import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import { neatLayout } from '../../lib/neat';
import { photosUrl, roomPhotoCount, roomPhotosSupported } from '../../lib/room-photos';
import { playSound } from '../../lib/sound';
import type { HomeLayout } from '../../../../shared/contract';
import type { useAppStore } from '../context';
import { navigate } from '../context';

type Store = ReturnType<typeof useAppStore>;

/** What the plate says, and the drawing it speaks of. */
export interface Neat { text: string; after: string; changed: boolean }

/** The drawing alone: saving it gives it a new version, which is not a change. */
const drawingOf = (l: HomeLayout) => JSON.stringify({ ...l, version: 0, updatedAt: 0 });

const many = (n: number, one: string, more: string) => (n ? [`${n} ${n === 1 ? one : more}`] : []);

export function neatWords(r: ReturnType<typeof neatLayout>): string {
  const done = [
    ...many(r.joined, 'corner joined', 'corners joined'),
    ...many(r.straightened, 'wall made straight', 'walls made straight'),
    ...many(r.linedUp, 'wall lined up', 'walls lined up'),
    ...many(r.rooms, 'room fitted to its walls', 'rooms fitted to their walls'),
  ].join(', ');
  // Rounded up: what it says must be true.
  const cm = Math.ceil(r.most * 100 - 1e-4);
  return `${done ? `${done}. ` : ''}Nothing moved more than ${Math.max(1, cm)} cm.`;
}

export function useNeat(store: Store) {
  const [neat, setNeat] = useState<Neat | null>(null);
  const press = () => {
    const was = store.get().layout;
    const result = neatLayout(was);
    const changed = result.layout !== was;
    // A refusal has its own words and sound.
    if (changed && !store.editLayout(() => result.layout, { trusted: true })) return;
    playSound('success');
    setNeat({ text: changed ? neatWords(result) : 'Your plan is already neat.', after: drawingOf(store.get().layout), changed });
  };
  return { neat, press, close: () => setNeat(null) };
}

export function NeatKey({ onPress }: { onPress: () => void }) {
  return (
    <button type="button" className="plan-tool plan-neat" onClick={onPress} aria-label="Make it neat" title="Make it neat: join corners and straighten walls">
      <Sparkles size={18} strokeWidth={1.8} aria-hidden="true" /><span className="plan-tool-label">Make it neat</span>
    </button>
  );
}

export function NeatNote({ store, layout, neat, onClose }: { store: Store; layout: HomeLayout; neat: Neat; onClose: () => void }) {
  const untouched = neat.changed && drawingOf(layout) === neat.after;
  // A room to hold against real photos: the first with none seen on this device.
  const room = layout.rooms.find((r) => roomPhotosSupported(r.id) && roomPhotoCount(r.id) === 0);
  return (
    <div className="plan-drawing plan-neat-note glass" data-testid="neat-note">
      <span role="status">{neat.text}</span>
      {room && (
        <button type="button" className="btn small ghost" onClick={() => { playSound('success'); navigate(photosUrl(room.id)); }}>
          Check {room.name} with photos
        </button>
      )}
      {untouched && (
        // Undo makes its own sound.
        <button type="button" className="btn small ghost" onClick={() => { store.undoLayout(); onClose(); }}>Put it back</button>
      )}
      <button type="button" className="btn small" onClick={() => { playSound('success'); onClose(); }}>{untouched ? 'Keep it' : 'OK'}</button>
    </div>
  );
}

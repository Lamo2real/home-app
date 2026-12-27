/**
 * The Rooms page's search (docs/LOOK.md "Pages", lib/search.ts): type a few letters, press a row, and the room, group,
 * lamp or scene opens. Return opens the first one; Esc empties the box.
 */
import { ChevronRight, Lamp, Layers, LayoutGrid, Lightbulb, Search as Glass, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { search, type Hit, type HitKind } from '../../lib/search';
import { navigate, useApp, useAppStore } from '../context';

const SIGNS: Record<HitKind, typeof Lamp> = { room: LayoutGrid, group: Layers, lamp: Lightbulb, scene: Lamp };
const ASK = 'Find a lamp, room or scene';

export function Search() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const prefs = useApp((s) => s.prefs);
  const custom = useApp((s) => s.customScenes);
  const [q, setQ] = useState('');
  const hits = useMemo(() => (home ? search(q, { home, prefs, scenes: store.scenes }) : []), [q, home, prefs, custom, store]);
  const open = (hit: Hit) => {
    setQ('');
    if ('lamp' in hit.open) store.select({ kind: 'light', id: hit.open.lamp });
    else navigate(hit.open.path);
  };
  return (
    <div className="rooms-search" role="search">
      <div className="rooms-search-box">
        <Glass className="rooms-search-sign" size={20} aria-hidden="true" />
        <input
          className="input" type="text" value={q} placeholder={ASK} aria-label={ASK} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && q) { e.preventDefault(); setQ(''); }
            if (e.key === 'Enter' && hits[0]) { e.preventDefault(); open(hits[0]); }
          }}
        />
        {q && <button type="button" className="btn icon rooms-search-clear" aria-label="Clear the search" onClick={() => setQ('')}><X size={20} aria-hidden="true" /></button>}
      </div>
      {q.trim() !== '' && (
        hits.length ? (
          <ul className="plate rooms-hits" aria-label="Found">
            {hits.map((hit) => {
              const Sign = SIGNS[hit.kind];
              return (
                <li key={`${hit.kind}:${hit.id}`}>
                  <button type="button" className="rooms-hit" onClick={() => open(hit)}>
                    <Sign size={20} aria-hidden="true" />
                    <span className="rooms-hit-text">
                      <span className="rooms-hit-name">{hit.name}</span>{' '}
                      <span className="rooms-hit-sub">{hit.sub}</span>
                    </span>
                    <ChevronRight size={20} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : <p className="plate rooms-hits rooms-none" role="status">Nothing found. Try another word.</p>
      )}
    </div>
  );
}

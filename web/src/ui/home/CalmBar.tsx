/**
 * Home on a phone held upright (docs/LOOK.md "A calm Home"): one low bar with three keys, and the home has the rest of the
 * screen. Auto (ui/AutoKey.tsx) turns the lamps over to the day, the middle key says which scene is on and opens the
 * others, More opens everything else. What opens is one sheet from below: a tap beside it, its cross, Escape or Back closes it.
 */
import { Building2, ChevronUp, DoorOpen, Eclipse, Ellipsis, Hand, House, Lightbulb, Play, SunMoon, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { LiveView } from '../../state/live';
import { askForCard } from '../../lib/daylight';
import { afterStepOut, dropCardStep } from '../../lib/home-history';
import { AutoKey } from '../AutoKey';
import { liveSelected } from '../../state/store';
import { navigate, useApp, useAppStore } from '../context';
import { useSheetKeys } from '../room/SheetOver';
import { LivePrompt, SkyReadout } from '../SkyReadout';
import { TimeOfDayKeys } from '../TimeOfDayMenu';
import { GetAppRow } from '../Welcome';
import { ShortcutTiles } from './ShortcutTiles';

/** One line of the More sheet: its sign, its name, what it does, all of it read aloud, and the press. */
export type MenuRow = (Icon: LucideIcon, name: string, says: string, label: string, act: () => void) => ReactNode;

type Open = 'scenes' | 'more' | null;

export type CalmBarProps = {
  visible: boolean;
  /** Where the Automatic key says something for a moment: the row at the top, kept free of the home. */
  sayAt: RefObject<HTMLElement | null>;
  /** The More key: the keyboard comes back to it after the tour. */
  moreRef: RefObject<HTMLButtonElement | null>;
  /** The name of the scene that is on, or null. */
  scene: string | null;
  /** Every scene as a key; null while there is no lamp for one. */
  scenes: (() => ReactNode) | null;
  view: LiveView | null;
  outside: boolean;
  onOutside?: () => void;
  onInside?: () => void;
  onHome?: () => void;
  onArrange?: () => void;
  onTour?: () => void;
};

export function CalmBar(p: CalmBarProps) {
  const store = useAppStore();
  /** Now is chosen and nobody has said where the home is: More says so, with the way there. */
  const lost = useApp((s) => liveSelected(s) && !s.layout.site);
  const [open, setOpen] = useState<Open>(null);
  const scenesKey = useRef<HTMLButtonElement>(null);
  // The owner's buttons are read before the sheet asks for them.
  useEffect(() => { if (store.get().prefsStatus !== 'ok') void store.prefs.load(); }, [store]);
  useEffect(() => { if (!p.visible) setOpen(null); }, [p.visible]);
  const close = () => setOpen(null);
  // Closed first, with its step for Back: what the row does may open a page of its own.
  const go = (what: () => void) => () => { flushSync(close); dropCardStep(); if (!afterStepOut(what)) what(); };
  const row: MenuRow = (Icon, name, says, label, act) => (
    <button type="button" className="tod-row" aria-label={label} onClick={go(act)}>
      <Icon className="tod-row-icon" size={22} strokeWidth={1.8} aria-hidden="true" />
      <span className="tod-row-text"><span className="tod-row-name">{name}</span><span className="tod-row-sub">{says}</span></span>
    </button>
  );
  return (
    <>
      <div className="calm-bar plate near" role="group" aria-label="Your home">
        <AutoKey visible={p.visible} sayAt={p.sayAt} />
        {p.scenes ? (
          <button ref={scenesKey} type="button" className="calm-key calm-scene" aria-expanded={open === 'scenes'} aria-haspopup="dialog"
            aria-label={p.scene ? `Scenes: ${p.scene} is on` : 'Scenes'} onClick={() => setOpen('scenes')}>
            <Lightbulb size={22} strokeWidth={1.8} aria-hidden="true" />
            <span className="calm-scene-name">{p.scene ?? 'Scenes'}</span>
            <ChevronUp size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        ) : <span />}
        <button ref={p.moreRef} type="button" className="calm-key calm-more more-key" aria-expanded={open === 'more'} aria-haspopup="dialog" aria-label="More" onClick={() => setOpen('more')}>
          <Ellipsis size={22} strokeWidth={2.2} aria-hidden="true" /><span>More</span>
        </button>
      </div>
      {open === 'scenes' && p.scenes && (
        <CalmSheet title="Scenes" onClose={close}>
          <nav className="calm-scenes" aria-label="Scenes">{p.scenes()}</nav>
          <ShortcutTiles where="home" active={p.visible} grid />
        </CalmSheet>
      )}
      {open === 'more' && (
        <CalmSheet title="More" onClose={close}>
          <div className="calm-rows">
            {p.outside
              ? p.onInside && row(DoorOpen, 'Go inside', 'See your rooms', 'Go inside your home', p.onInside)
              : p.onOutside && row(Building2, 'Outside', 'See the whole building', 'Outside: show the whole building', p.onOutside)}
            {p.onHome && row(House, 'All rooms', 'See your whole home', 'Show the whole home', p.onHome)}
            {p.onArrange && row(Hand, 'Move things', 'Drag lamps and furniture', 'Arrange lamps and furniture', p.onArrange)}
            {p.onTour && row(Play, 'Tour', 'Lumen shows you round', 'Take a tour of your home', p.onTour)}
            {row(SunMoon, 'Automatic lamps', 'Choose how they follow the day', 'Settings for automatic lamps', () => { askForCard(); navigate('/settings/sun'); })}
            {row(Eclipse, 'My day', 'How warm and how strong, hour by hour', 'My day: choose the light through the day', () => navigate('/settings/day'))}
            <GetAppRow row={row} />
          </div>
          <TimeOfDayKeys view={p.view} go={(what) => go(what)()} />
          {p.view ? <SkyReadout view={p.view} /> : lost && <LivePrompt />}
        </CalmSheet>
      )}
    </>
  );
}

function CalmSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null), from = useRef<number | null>(null), close = useRef(onClose);
  close.current = onClose;
  useSheetKeys(box, close);
  return (
    <>
      <div className="tod-scrim" aria-hidden="true" onClick={onClose} />
      <section ref={box} className="calm-sheet plate near" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}>
        <header className="calm-sheet-head"
          onPointerDown={(e) => { from.current = e.clientY; }}
          onPointerUp={(e) => { if (from.current !== null && e.clientY - from.current > 40) onClose(); from.current = null; }}
          onPointerCancel={() => { from.current = null; }}>
          <span className="sheet-handle" aria-hidden="true" />
          <h2>{title}</h2>
          <button type="button" className="btn icon ghost" onClick={onClose} aria-label="Close"><X size={20} aria-hidden="true" /></button>
        </header>
        <div className="calm-sheet-body">{children}</div>
      </section>
    </>
  );
}

/**
 * A room's or group's light: how bright, how warm, colour, Keep this (`store.setGroup`, docs/LOOK.md "A room on Home").
 * Content only: whoever mounts it gives the plate.
 * `home`: on Home, inside RoomView's plate: head, the light, its lamps, and on a phone its scenes.
 * `page`: the light alone: the room's own screen, and a new button's room.
 */
import { ArrowLeft, ChevronLeft, Flame, Link2, ListChecks, Palette, Smartphone, Star } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { GroupId } from '../../../../shared/contract';
import { askedKelvin, askKelvin, changeWords, roomLight } from '../../lib/buttons';
import { groupById, HOME_GROUP, inOrder, type Group } from '../../lib/groups';
import { draggedGroup, planLook, type Look } from '../../lib/looks';
import { matchRooms } from '../../lib/placement';
import { playSound } from '../../lib/sound';
import { useApp, useAppStore } from '../context';
import { moveRoom } from '../../lib/moving-light';
import { Effects, EFFECTS } from '../lamp/Effects';
import { JoinLamps } from '../lamp/JoinLamps';
import { MultiColour } from '../lamp/MultiColour';
import { nearestBead } from '../look/words';
import { useMediaQuery, PHONE_QUERY } from '../media';
import { useWave } from '../motion';
import { useGlow } from '../parts/lamp';
import { BrightBlock, WarmBlock, warmNote, WHITE_ONLY } from '../parts/light-keys';
import { ColourBeads } from '../parts/ColourBeads';
import { NumberPad } from '../parts/NumberPad';
import { LampRow, RoomWords, useRoomSum } from '../parts/room';
import { RoomScenes } from '../parts/room-scenes';
import { noteUndo, useUndoNote } from '../undo-note';
import { KeepSheet } from './KeepSheet';
import { PhoneSteps } from './PhoneSteps';

export type RoomSheetProps = {
  groupId: GroupId;
  variant: 'home' | 'page';
  /** A line on top: "Set the light, then press Keep this." */
  hint?: string;
  /** A button was saved from Keep this. */
  onSaved?: () => void;
  /** The name to say, when it is not the group's own (a room of the floor plan). */
  name?: string;
  /** The lamps listed, when they are not the group's own: all there is for a room Hue does not have. */
  lampIds?: string[];
};

type View = 'moving' | 'light' | 'bright' | 'warm' | 'colour' | 'keep' | 'phone' | 'several' | 'join';

export function RoomSheet({ groupId, variant, hint, onSaved, name: given, lampIds }: RoomSheetProps) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const layout = useApp((s) => s.layout);
  const group = useApp((s) => (s.home ? groupById(s.home, s.prefs, groupId) : undefined));
  const name = given ?? group?.name ?? 'This room';
  const lightOrder = useApp((s) => s.prefs.lightOrder);
  const ids = lampIds ?? group?.lightIds ?? [];
  // The owner's order of this room's lamps (A20), here as on the Rooms page.
  const sum = useRoomSum(inOrder(ids, lightOrder[groupId], (lamp) => lamp));
  const own = useRoomSum(group?.lightIds ?? ids);
  const isHome = groupId === HOME_GROUP;
  const key = group?.id ?? ids.join();
  const light = roomLight(own.views, askedKelvin(key));
  const glow = useGlow();
  const phone = useMediaQuery(PHONE_QUERY);
  const [view, setView] = useState<View>('light');
  /** The button just kept from here: it can be put on the phone while nothing else has been changed. */
  const [kept, setKept] = useState<{ id: string; at: number } | null>(null);
  const [wave, startWave] = useWave<true>();
  const said = useUndoNote();
  const buttons = useApp((s) => s.prefs.shortcuts);
  const id = useId();

  // The next thing said forgets it for good: the Undo bar going away does not bring it back.
  useEffect(() => {
    if (view !== 'phone' && kept && said && said.at > kept.at + 50) setKept(null);
  }, [view, kept, said]);

  // Esc goes back to the light first, not out of the room.
  const away = view === 'colour' || view === 'moving' || view === 'keep' || view === 'phone' || view === 'several' || view === 'join';
  useEffect(() => {
    if (!away) return;
    const on = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setView('light');
    };
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, [away]);

  // A new page of the sheet starts at its top, however far down the key to it was.
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const at = top.current;
    if (!at) return;
    at.scrollTop = 0;
    const body = at.querySelector('.room-body');
    if (body) body.scrollTop = 0;
  }, [view]);

  if (!home) return null;
  const lamps = own.views.map((v) => v.light);
  const reach = lamps.filter((l) => l.reachable);
  const dimmable = reach.some((l) => l.supports.dimming), warm = reach.some((l) => l.supports.ct), colours = reach.some((l) => l.supports.color);
  const silent = !!lamps.length && !reach.length ? 'These lamps don’t answer.' : null;
  const none = !lamps.length ? 'There are no lamps here yet.' : null;

  /** The light asked for: the whole group at once, or lamp by lamp for a room Hue does not have. */
  const apply = (look: Look, slide = false) => {
    if (look.kelvin !== undefined) askKelvin(key, look.kelvin);
    if (group) store.setGroup(group.id, look, { slide });
    else {
      const now = store.get().home!;
      const own: Group = { id: '', kind: 'room', name, archetype: 'other', lightIds: ids };
      const { expected } = planLook(now, slide ? draggedGroup(now, own, look) : own, look, 400);
      // One gesture for all of them, so that one Undo puts every lamp back.
      if (slide) for (const [lamp, target] of expected) store.adjustLight(lamp, target, `group:${key}`);
      else store.setLamps(Object.fromEntries(expected));
    }
    noteUndo(changeWords(isHome ? null : name, look, look.xy ? nearestBead(look.xy).name : undefined));
  };

  const back = (title: string, to: View = 'light') => (
    <div className="sheet-head">
      <button type="button" className="btn icon" onClick={() => setView(to)} aria-label="Back" title="Back"><ChevronLeft size={22} aria-hidden="true" /></button>
      <h3 className="sheet-title">{title}</h3>
    </div>
  );

  if (view === 'bright' || view === 'warm') {
    const bright = view === 'bright';
    return (
      <div className="room-sheet" data-variant={variant} data-view={view} ref={top}>
        <NumberPad
          kind={bright ? 'bright' : 'warm'} value={bright ? light.brightness : light.kelvin} name={name}
          light={{ xy: light.xy, mirek: light.mirek, brightness: light.brightness }}
          onStep={(n) => apply(bright ? { brightness: n } : { kelvin: n })}
          onDone={(n) => apply(bright ? { brightness: n } : { kelvin: n })}
          onBack={() => setView('light')}
        />
      </div>
    );
  }
  const movers = own.views.filter((v) => v.light.reachable && v.light.effects?.some((e) => EFFECTS.some(([id]) => id === e)));
  if (view === 'moving') {
    const names = EFFECTS.map(([id]) => id).filter((id) => movers.some((v) => v.light.effects!.includes(id)));
    // (A candle may stand beside a fire: then it is the fire that was asked for.)
    const plays = movers.filter((v) => v.shown.on).flatMap((v) => (v.shown.effect && v.shown.effect.name !== 'no_effect' ? [v.shown.effect] : []));
    const playing = plays.find((e) => e.name !== 'candle') ?? plays[0] ?? null;
    const still = own.views.length - movers.length;
    return (
      <div className="room-sheet" data-variant={variant} data-view={view} ref={top}>
        <Effects name={name} effects={names} running={playing} paced={movers.some((v) => v.light.effectColour)} dims={movers.some((v) => v.light.supports.dimming)}
          onBack={() => setView('light')}
          onPick={(what, speed) => {
            store.setLamps(moveRoom(movers.map((v) => ({ light: v.light, on: v.shown.on, effect: v.shown.effect })), what, speed));
            noteUndo(what === 'no_effect' ? `${name} is still.` : `${EFFECTS.find(([id]) => id === what)![1]} in ${isHome ? 'the whole home' : name}.`);
          }} />
        {still > 0 && <p className="light-why">{still === 1 ? '1 lamp here can’t move its light.' : `${still} lamps here can’t move their light.`} It stays as it is.</p>}
      </div>
    );
  }
  if (view === 'keep') {
    return (
      <div className="room-sheet" data-variant={variant} data-view={view} ref={top}>
        <KeepSheet groupId={groupId} onClose={() => setView('light')} onSaved={() => {
          const made = store.get().prefs.shortcuts.at(-1);
          if (made) setKept({ id: made.id, at: Date.now() });
          onSaved?.();
        }} />
      </div>
    );
  }
  if (view === 'phone' && kept) {
    return (
      <div className="room-sheet" data-variant={variant} data-view={view} ref={top}>
        {back('Put on my phone')}
        <PhoneSteps id={kept.id} />
      </div>
    );
  }

  const whyColour = silent ?? none ?? (colours ? null : WHITE_ONLY);
  const whyKeep = none ?? (group ? null : 'Link this room to Hue to keep it.');
  const rows = variant === 'home' && sum.views.length > 0;
  // The layout's room that shows this Hue room: its photographs are of it.
  const planRoom = variant === 'home' && group ? matchRooms(layout, home).get(group.id)?.id ?? null : null;
  // Only while that button is there: an Undo, or a save that failed, takes it away again.
  const justKept = !!kept && (!said || said.at <= kept.at + 50) && buttons.some((b) => b.id === kept.id);

  const section = (
    <div className="room-light">
      {view === 'colour' ? (
        <>
          {back('Colour')}
          {/* The wheel is a slider: paced (Hue takes about one group command a second), one Undo and one sound a drag. */}
          <ColourBeads value={light.xy} disabled={!!whyColour} why={whyColour} onPick={(xy) => apply({ xy })} onWhite={(kelvin) => apply({ kelvin })}
            onDrag={(xy) => apply({ xy }, true)} onDragEnd={() => playSound('success')} />
        </>
      ) : (
        <>
          <BrightBlock
            value={light.brightness} off={light.off} mixed={light.brightMixed} label={`${name} brightness`} light={{ xy: light.xy, mirek: light.mirek }}
            disabled={!dimmable} why={dimmable ? null : silent ?? none ?? 'These lamps only turn on and off.'}
            onKey={(brightness) => apply({ brightness })} onSlide={(brightness) => apply({ brightness }, true)} onType={() => setView('bright')}
          />
          <WarmBlock
            kelvin={light.kelvin} mixed={light.warmMixed} colour={light.colour} disabled={!warm}
            why={warm ? warmNote(lamps) : silent ?? none ?? warmNote(lamps) ?? 'These lamps can’t change warmth.'}
            onKey={(kelvin) => apply({ kelvin })} onSlide={(kelvin) => apply({ kelvin }, true)} onType={() => setView('warm')}
          />
          <div className="room-light-keys">
            <button type="button" className="btn" disabled={!!whyColour} aria-describedby={whyColour ? `${id}-colour` : undefined} onClick={() => setView('colour')}>
              <Palette size={20} aria-hidden="true" /> Colour
            </button>
            {/* That light was just kept: the same spot offers the next step, in sight on the smallest phone. */}
            {justKept ? (
              <button type="button" className="btn primary room-kept" onClick={() => setView('phone')}><Smartphone size={18} aria-hidden="true" /> Put on my phone</button>
            ) : (
              <button type="button" className="btn primary" disabled={!!whyKeep} aria-describedby={whyKeep ? `${id}-keep` : undefined} onClick={() => setView('keep')}>
                <Star size={20} aria-hidden="true" /> Keep this
              </button>
            )}
          </div>
          {/* (Not while a button is made: a button keeps how bright and how warm, not what moves.) */}
          {movers.length > 0 && !onSaved && (
            <button type="button" className="btn room-moving" onClick={() => setView('moving')}><Flame size={20} aria-hidden="true" /> Candle, fire and more</button>
          )}
          {whyColour && <p className="light-why" id={`${id}-colour`}>Colour: {whyColour}</p>}
          {whyKeep && <p className="light-why" id={`${id}-keep`}>{whyKeep}</p>}
        </>
      )}
    </div>
  );

  if (variant === 'page') {
    return (
      <div className="room-sheet" data-variant={variant} data-view={view} ref={top}>
        {hint && <p className="room-hint">{hint}</p>}
        {section}
      </div>
    );
  }
  const anyOn = sum.lit.length > 0;
  return (
    <div className="room-sheet" data-variant={variant} data-view={view} ref={top}>
      <div className="insp-head">
        <button className="btn icon" onClick={() => store.setFocusRoom(null)} aria-label="Back to the whole home" title="Back to the whole home (Esc)">
          <ArrowLeft size={20} aria-hidden="true" />
        </button>
        <div className="insp-title">
          <h2 className="insp-name">{name}</h2>
          <p className="insp-sub num"><RoomWords sum={sum} /></p>
        </div>
        {sum.views.length > 0 && (
          <button className="switch worded" role="switch" aria-checked={anyOn} aria-label={`All of ${name}`} style={sum.lit[0] ? glow(sum.lit[0].shown) : undefined}
            data-wave={wave || undefined} onClick={() => {
              startWave(true);
              if (group) store.setRoomOn(group.id, !anyOn);
              else apply({ on: !anyOn });
              noteUndo(changeWords(name, { on: !anyOn }));
            }}><span className="switch-word" aria-hidden="true">{anyOn ? 'On' : 'Off'}</span></button>
        )}
      </div>
      <div className="room-body">
        {hint && <p className="room-hint">{hint}</p>}
        {view === 'several' ? <MultiColour groupId={groupId} onClose={() => setView('light')} />
          : view === 'join' ? <JoinLamps groupId={groupId} onClose={() => setView('light')} /> : section}
        {view !== 'several' && view !== 'join' && rows && (
          <>
            <div className="light-rows">{sum.rows.map((v, i) => <LampRow key={v.light.id} v={v} index={i} />)}</div>
            {group && sum.rows.length > 1 && (
              <div className="room-lamp-keys">
                <button type="button" className="btn" onClick={() => setView('several')}><ListChecks size={20} aria-hidden="true" /> Pick several lamps</button>
                <button type="button" className="btn" onClick={() => setView('join')}><Link2 size={20} aria-hidden="true" /> Join lamps</button>
              </div>
            )}
          </>
        )}
        {view === 'light' && phone && group && (
          <div onClick={(e) => {
            const scene = (e.target as Element).closest('button');
            if (scene) noteUndo(`${scene.textContent} is on.`);
          }}>
            <RoomScenes room={{ id: group.id, name, lightIds: group.lightIds }} planRoom={planRoom} always />
          </div>
        )}
      </div>
    </div>
  );
}

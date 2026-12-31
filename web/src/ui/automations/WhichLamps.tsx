/**
 * "Which lamps?", the first question of every form (docs/AUTOMATIONS.md "Which lamps?"): the room keys, several at once,
 * then one row that says what is chosen and opens every lamp by its room: On, Off or Leave it.
 */
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useId, useState } from 'react';
import type { AutoTargets, Fixture, HomeState, LumenZone } from '../../../../shared/contract';
import {
  chooseLamps, chooseRooms, chosenWords, choiceOf, groupPressed, pressGroup, type Kind, type LampChoice,
} from '../../lib/automations';
import type { LampRoom } from '../../lib/daylight';
import type { Group } from '../../lib/groups';

/** What each word does, in this kind of form. */
const HELP: Record<Exclude<Kind, 'timer'>, string> = {
  wake: 'On: it wakes you with its light. Off: it goes off when it starts to get light. Leave it: nothing happens to it.',
  sleep: 'On: it gets dark slowly. Off: it goes off at once. Leave it: nothing happens to it.',
  schedule: 'On: it gets the light you pick below. Off: it goes off at that time. Leave it: nothing happens to it.',
  day: 'On: it changes at each time. Off: it goes off at each time. Leave it: nothing happens to it.',
};
const ONE: readonly [LampChoice, string][] = [['on', 'On'], ['off', 'Off'], ['leave', 'Leave it']];
const ALL: readonly [LampChoice, string][] = [['on', 'All on'], ['off', 'All off'], ['leave', 'Leave all']];

function Tray({ label, words, value, onPick }: { label: string; words: typeof ONE; value: LampChoice | null; onPick: (c: LampChoice) => void }) {
  return (
    <div className="segmented clock-tray" role="group" aria-label={label}>
      {words.map(([choice, word]) => (
        <button type="button" key={choice} className="seg" aria-pressed={value === choice} onClick={() => onPick(choice)}>{word}</button>
      ))}
    </div>
  );
}

/** "On", "Not touched", "2 on, 1 off". */
function roomWords(each: readonly (LampChoice | null)[]): string {
  const n = (c: LampChoice) => each.filter((x) => x === c).length;
  const on = n('on'), off = n('off');
  if (on === each.length) return 'On';
  if (off === each.length) return 'Off';
  return [on && `${on} on`, off && `${off} off`].filter(Boolean).join(', ') || (each.includes(null) ? 'Some on' : 'Not touched');
}

/** `guess`: the room was picked by the form, so the first key pressed takes its place. */
export function WhichLamps({ kind, targets, guess, rooms, home, zones, fixtures, onChange }: {
  kind: Exclude<Kind, 'timer'>; targets: AutoTargets; guess: boolean; rooms: readonly Group[];
  home: HomeState; zones: LumenZone[]; fixtures: readonly Fixture[]; onChange: (t: AutoTargets) => void;
}) {
  const said = useId(), list = useId();
  const [choosing, setChoosing] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const pick = (ids: readonly string[]) => choiceOf(targets, ids, home, zones);
  const lampsOf = (r: LampRoom) => r.lamps.flatMap((l) => l.ids);
  const byRoom = choosing ? chooseRooms(targets, home, zones, fixtures, rooms) : [];

  const onGroup = (id: string) => {
    if (guess) { onChange({ groupIds: [id], lightIds: [] }); }
    else onChange(pressGroup(targets, id, home, zones));
    setOpen((was) => new Set([...was, id]));
  };
  const onChoosing = () => {
    if (!choosing) {
      // The rooms that are in it stand open, unless they are many.
      const mine = chooseRooms(targets, home, zones, fixtures, rooms).filter((r) => pick(lampsOf(r)) !== 'leave');
      setOpen(new Set(mine.length <= 2 ? mine.map((r) => r.id) : []));
    }
    setChoosing(!choosing);
  };
  const choose = (ids: readonly string[], choice: LampChoice) => onChange(chooseLamps(targets, ids, choice, home, zones));

  return (
    <>
      <div className="clock-choices clock-rooms" role="group" aria-label="Which lamps?">
        {rooms.map((g) => (
          <button type="button" key={g.id} className="chip" aria-pressed={groupPressed(targets, g)} onClick={() => onGroup(g.id)}>{g.name}</button>
        ))}
      </div>
      <button type="button" className="btn clock-choose" aria-label="Choose lamps" aria-describedby={said} aria-expanded={choosing}
        aria-controls={choosing ? list : undefined} onClick={onChoosing}>
        <span className="clock-row-text">
          <span className="clock-row-name">Choose lamps</span>
          <span className="clock-row-sub" id={said}>{chosenWords(targets, home, zones, fixtures)}</span>
        </span>
        {choosing ? <ChevronUp size={22} aria-hidden="true" /> : <ChevronDown size={22} aria-hidden="true" />}
      </button>
      {choosing && (
        <div className="clock-lamps" id={list}>
          <p className="clock-say">{HELP[kind]}</p>
          {byRoom.map((r) => {
            const shown = open.has(r.id), words = roomWords(r.lamps.map((l) => pick(l.ids)));
            return (
              <section key={r.id} className="clock-lamps-room" aria-label={`Lamps in ${r.name}`}>
                <button type="button" className="clock-lamps-head" aria-label={`Lamps in ${r.name}: ${words}`} aria-expanded={shown}
                  onClick={() => setOpen((was) => { const next = new Set(was); if (!next.delete(r.id)) next.add(r.id); return next; })}>
                  <span className="clock-row-name">{r.name}</span>
                  <span className="clock-row-sub">{words}</span>
                  {shown ? <ChevronUp size={20} aria-hidden="true" /> : <ChevronDown size={20} aria-hidden="true" />}
                </button>
                {shown && (
                  <>
                    {r.lamps.length > 1 && <Tray label={`All in ${r.name}`} words={ALL} value={pick(lampsOf(r))} onPick={(c) => choose(lampsOf(r), c)} />}
                    <ul className="clock-lamps-rows">
                      {r.lamps.map((l) => (
                        <li key={l.key} className="clock-lamp">
                          <span className="clock-lamp-name" aria-hidden="true">{l.name}</span>
                          <Tray label={`${l.name}, ${r.name}`} words={ONE} value={pick(l.ids)} onPick={(c) => choose(l.ids, c)} />
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

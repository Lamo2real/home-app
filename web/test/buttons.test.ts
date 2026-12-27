// What the owner's buttons and a room's light say (src/lib/buttons.ts).
import { describe, expect, it } from 'vitest';
import type { HomeState, Shortcut } from '../../shared/contract';
import {
  askedKelvin, askKelvin, buttonShows, changeWords, dragLevel, ranWords, roomLight, tileLine, tileName, type Shown,
} from '../src/lib/buttons';
import { shortcutFacts, shortcutName } from '../src/lib/shortcuts';
import { hueHome, light } from './fake-provider';

const shown = (l: ReturnType<typeof light>): Shown => ({ light: l, shown: { on: l.on, brightness: l.brightness, mirek: l.mirek, xy: l.xy } });
const lit = (id: string, extra = {}) => light(id, { on: true, brightness: 40, mirek: 370, ...extra });
const set = (over: Partial<Extract<Shortcut['action'], { type: 'set' }>> = {}): Shortcut => ({
  id: 's1', name: 'x', pinned: true, action: { type: 'set', groupId: 'r1', on: true, brightness: 40, kelvin: 2700, ...over },
});

describe('one brightness and one warmth for a room', () => {
  it('is the mean of the lamps that are on, and says so when they differ', () => {
    const got = roomLight([shown(lit('a', { brightness: 20 })), shown(lit('b', { brightness: 60 })), shown(light('c'))]);
    expect(got).toMatchObject({ brightness: 40, off: false, brightMixed: true, kelvin: 2700, warmMixed: false, colour: false });
  });
  it('is off with no lamp on', () => expect(roomLight([shown(light('a'))]).off).toBe(true));
  it('keeps the Kelvin asked for while every lamp is as near to it as it can get', () => {
    const narrow = lit('a', { mirek: 454, mirekRange: [153, 454] }), wide = lit('b', { mirek: 500 });
    expect(roomLight([shown(narrow), shown(wide)], 2000).kelvin).toBe(2000);
    expect(roomLight([shown(narrow), shown(wide)], 2000).warmMixed).toBe(false);
    expect(roomLight([shown(lit('a', { mirek: 300 }))], 2000).kelvin).not.toBe(2000);
    askKelvin('r1', 3150);
    expect(askedKelvin('r1')).toBe(3150);
    expect(roomLight([shown(lit('a', { mirek: 317 }))], askedKelvin('r1')).kelvin).toBe(3150);
  });
});

describe('a button', () => {
  const lamps = [lit('a'), lit('b')];
  const home: HomeState = hueHome(lamps);
  const context = { home, zones: [], scenes: [] };

  it('is named by its room alone while it has the name it was given', () => {
    const s = set();
    s.name = shortcutName(s.action, context);
    expect(tileName(s, context)).toBe('Living');
    expect(tileLine(s, shortcutFacts(s.action, context))).toBe('40 % · 2700 K');
    expect(tileName({ ...s, name: 'Cosy' }, context)).toBe('Cosy');
  });
  it('says Off when it turns lamps off', () => {
    const s = set({ on: false, brightness: undefined, kelvin: undefined });
    expect(tileLine(s, shortcutFacts(s.action, context))).toBe('Off');
  });
  it('shows as on while the lamps are what it asks for', () => {
    expect(buttonShows(set(), lamps.map(shown), home, [], [])).toBe(true);
    expect(buttonShows(set({ brightness: 70 }), lamps.map(shown), home, [], [])).toBe(false);
    expect(buttonShows(set({ on: false }), lamps.map(shown), home, [], [])).toBe(false);
    expect(buttonShows(set({ on: false }), [shown(light('a')), shown(light('b'))], home, [], [])).toBe(true);
    expect(buttonShows(set({ groupId: 'gone' }), lamps.map(shown), home, [], [])).toBe(false);
  });
  it('says what it did', () => {
    const s = set();
    s.name = shortcutName(s.action, context);
    expect(ranWords(s, context)).toBe('Living is 40 % bright, 2700 K.');
    expect(ranWords({ ...s, name: 'Cosy' }, context)).toBe('Cosy is on.');
    expect(ranWords(set({ on: false }), context)).toBe('Living is off.');
  });
});

it('says a change in plain words', () => {
  expect(changeWords(null, { on: false })).toBe('All lamps are off.');
  expect(changeWords('Sofa', { brightness: 40 })).toBe('Sofa is 40 % bright.');
  expect(changeWords('Sofa', { kelvin: 2700 })).toBe('Sofa is 2700 K.');
  expect(changeWords('Sofa', { xy: { x: 0.6, y: 0.3 } }, 'Light blue')).toBe('Sofa is light blue.');
  expect(changeWords('Sofa', { on: true })).toBe('Sofa is on.');
});

it('dims a card by how far it is dragged, between 1 and 100', () => {
  expect(dragLevel(40, 30, 150)).toBe(60);
  expect(dragLevel(40, -300, 150)).toBe(1);
  expect(dragLevel(40, 300, 150)).toBe(100);
});

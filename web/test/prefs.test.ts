// Lumen's own document and the changes made to it (src/lib/prefs.ts).
import { describe, expect, it } from 'vitest';
import {
  cleanPrefs, emptyPrefs, moveShortcut, newZoneId, prefsFault, saveShortcut, sectionsInOrder, setGroupHidden, setReadyScene,
} from '../src/lib/prefs';
import { BUILT_IN_SCENES, readyScenes } from '../src/lib/scenes';

const shortcut = (id: string, name = id) => ({ id, name, pinned: false, action: { type: 'scene' as const, sceneId: 'night' } });

describe('prefs', () => {
  it('fills what a kept document leaves out, and refuses what is not one', () => {
    expect(cleanPrefs({ version: 3, shortcuts: 'no' })).toEqual({ ...emptyPrefs(), version: 3 });
    for (const bad of [null, 'x', [], {}]) expect(cleanPrefs(bad)).toBeNull();
  });

  it('saves a shortcut in place, and moves it', () => {
    const p = [saveShortcut(shortcut('a')), saveShortcut(shortcut('b')), saveShortcut(shortcut('a', 'A')), moveShortcut('b', 0)].reduce((d, f) => f(d), emptyPrefs());
    expect(p.shortcuts.map((s) => s.name)).toEqual(['b', 'A']);
  });

  it('hides a group once', () => {
    const hide = setGroupHidden('r1', true);
    expect(hide(hide(emptyPrefs())).hiddenGroups).toEqual(['r1']);
    expect(setGroupHidden('r1', false)(hide(emptyPrefs())).hiddenGroups).toEqual([]);
  });

  it('knows what the API would refuse', () => {
    expect(prefsFault(emptyPrefs())).toBeNull();
    expect(prefsFault({ ...emptyPrefs(), shortcuts: Array.from({ length: 51 }, (_, i) => shortcut(`${i}`)) })).toBe('prefs_too_large');
    expect(prefsFault(saveShortcut(shortcut('a', ' '))(emptyPrefs()))).toBe('invalid_request');
    expect(prefsFault(saveShortcut({ ...shortcut('a'), action: { type: 'set', groupId: 'home', on: true, kelvin: 1999 } })(emptyPrefs()))).toBe('invalid_request');
  });

  it('changes a ready-made scene and resets it', () => {
    const changed = setReadyScene('evening', { default: { on: true, brightness: 5 } })(emptyPrefs());
    const evening = readyScenes(changed.readyScenes).find((s) => s.id === 'evening')!;
    expect(evening.default).toEqual({ on: true, brightness: 5 });
    expect(evening.archetypes).toBeUndefined(); // the new setting is for every kind of room
    const reset = setReadyScene('evening', null)(changed);
    expect(readyScenes(reset.readyScenes)).toEqual(BUILT_IN_SCENES);
  });

  it('orders the room screen’s sections, and makes a zone id as the API wants it', () => {
    expect(sectionsInOrder(['lamps'])).toEqual(['lamps', 'scenes', 'switches', 'automations']);
    expect(newZoneId()).toMatch(/^z_[0-9a-f]{16}$/);
  });
});

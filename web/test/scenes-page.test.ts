// docs/MODES.md: the Scenes page's More key, folders, order, reset, mix and a shared link, on the demo home.
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shareLink } from '../src/lib/share-scene';
import { DemoProvider } from '../src/providers/demo';
import { resetUndoNoteForTests, undoNote } from '../src/ui/undo-note';
import { StoreContext } from '../src/ui/context';
import { ScenesPage } from '../src/ui/ScenesPage';
import { sceneChanges } from '../src/ui/scenes/HueSceneEditor';
import { speedWord } from '../src/ui/scenes/Playing';
import { fewColours } from '../src/ui/scenes/Share';
import { bootStore } from './helpers';
import { draw, named, press, undraw } from './react';

beforeEach(() => {
  vi.stubGlobal('localStorage', new (class { private m = new Map<string, string>(); getItem(k: string) { return this.m.get(k) ?? null; } setItem(k: string, v: string) { this.m.set(k, v); } removeItem(k: string) { this.m.delete(k); } clear() { this.m.clear(); } })());
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/scenes');
});
afterEach(async () => {
  await undraw();
  resetUndoNoteForTests();
  vi.unstubAllGlobals();
});

/** The names on the cards of one shelf: the ready-made one unless another part is given. */
const names = (el: Element) => [...(el.querySelector('[aria-labelledby="ready-made"]') ?? el).querySelectorAll('.scene-card-name')].map((e) => e.textContent);
/** The plate that is open: its keys share words with the page behind it. */
const sheet = () => document.querySelector('[role="dialog"]')!;
const settle = () => act(async () => { await new Promise((ok) => setTimeout(ok, 700)); });
const doc = () => document.body;
const open = async () => {
  const store = await bootStore(new DemoProvider([0, 0]));
  await store.prefs.load();
  const el = await draw(createElement(StoreContext.Provider, { value: store }, createElement(ScenesPage)));
  return { store, el };
};

describe('Scenes page, More on a card', () => {
  it('a ready-made scene of each kind; a changed one says so and Reset puts it back', async () => {
    const { store, el } = await open();
    await press(named(el, 'Colours'));
    expect(names(el)).toEqual(['Sea', 'Forest', 'Party', 'Berry']);
    await press(named(el, 'Every day'));
    expect(names(el).slice(0, 3)).toEqual(['Reading', 'Work', 'Movie']);
    await press(named(el, 'More for Reading'));
    await press(named(sheet(), 'Change'));
    await press(named(sheet(), 'Save'));
    await settle();
    expect(store.get().prefs.readyScenes.reading).toBeDefined();
    expect(el.textContent).toContain('Changed by you');
    await press(named(el, 'More for Reading'));
    await press(named(sheet(), 'Reset'));
    await settle();
    expect(store.get().prefs.readyScenes.reading).toBeUndefined();
    expect(undoNote()?.text).toBe('Reading is as new.');
  });

  it('moves a card Earlier and Later, and copies it to a room', async () => {
    const { store, el } = await open();
    await press(named(el, 'More for Work'));
    await press(named(sheet(), 'Earlier'));
    await settle();
    expect(names(el).slice(0, 2)).toEqual(['Work', 'Reading']);
    await press(named(el, 'More for Work'));
    expect(named(sheet(), 'Earlier').disabled).toBe(true);
    expect(doc().textContent).toContain('It is the first one.');
    await press(named(sheet(), 'Copy to a room'));
    await press(named(sheet(), 'Bedroom'));
    await settle();
    expect(store.get().customScenes.map((s) => s.name)).toEqual(['Work in Bedroom']);
    expect(undoNote()?.text).toBe('Copied to Bedroom.');
  });

  it('puts a scene in a new folder, shows only that folder, and a deleted folder keeps its scenes', async () => {
    const { store, el } = await open();
    await press(named(el, 'More for Evening'));
    await press(named(sheet(), 'Move to folder'));
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Folder name"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Nights');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(named(sheet(), 'Make folder'));
    await settle();
    expect(store.get().prefs.sceneFolders).toMatchObject([{ name: 'Nights', sceneIds: ['evening'] }]);
    const mine = () => el.querySelector('[aria-labelledby="your-modes"]')!;
    await press(named(el, 'Nights'));
    expect(names(mine())).toEqual(['Evening']);
    await press(named(el, 'Change folder'));
    await press(named(sheet(), 'Delete folder'));
    await settle();
    expect(store.get().prefs.sceneFolders).toEqual([]);
  });

  it('Mix it up is greyed with the reason when every lamp is alike', async () => {
    const { el } = await open();
    await press(named(el, 'More for Work'));
    expect(named(sheet(), 'Mix it up').disabled).toBe(false); // the office has its own
    await press(named(sheet(), 'Close'));
    await press(named(el, 'Night'));
    await press(named(el, 'More for Sleepy'));
    expect(named(sheet(), 'Mix it up').disabled).toBe(true);
    expect(doc().textContent).toContain('so there is nothing to mix');
  });

  it('finds a scene of any kind by its name', async () => {
    const { el } = await open();
    const find = el.querySelector<HTMLInputElement>('input[aria-label="Find a scene"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(find, 'st');
      find.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(names(el.querySelector('[aria-labelledby="found-scenes"]')!)).toEqual(['Story time', 'Forest']);
  });

  it('opens a shared link, takes it out of the address, and keeps the scene', async () => {
    history.replaceState(null, '', shareLink({ v: 1, name: 'From a friend', swatch: '#00ff00', targets: [{ on: true, brightness: 30, xy: { x: 0.2, y: 0.65 } }] }, ''));
    const { store } = await open();
    expect(location.hash).toBe('');
    expect(doc().textContent).toContain('Someone sent you a scene');
    await press(named(sheet(), 'Keep it'));
    await settle();
    expect(store.get().customScenes.map((s) => s.name)).toEqual(['From a friend']);
    expect(doc().textContent).not.toContain('Someone sent you a scene');
  });
});

describe('the dots of a sent scene', () => {
  it('shows each colour once, six at most, the first and the last among them', () => {
    expect(fewColours(['#a', '#a', '#b'])).toEqual(['#a', '#b']);
    const many = Array.from({ length: 14 }, (_, i) => `#${i}`);
    expect(fewColours(many)).toEqual(['#0', '#3', '#5', '#8', '#10', '#13']);
  });
});

describe('the Hue app’s scenes', () => {
  it('Save sends only what changed', () => {
    const was = { id: 's', name: 'A', roomId: 'r', dynamic: true, speed: 0.5, lights: { l: { on: true, brightness: 40 } }, palette: [] };
    expect(sceneChanges(was, { ...was, name: ' A ' })).toEqual({});
    expect(sceneChanges(was, { ...was, speed: 0.9, lights: { l: { on: false } } })).toEqual({ speed: 0.9, lights: { l: { on: false } } });
    expect([speedWord(undefined), speedWord(0.1), speedWord(0.8)]).toEqual(['Normal', 'Slow', 'Fast']);
  });
});

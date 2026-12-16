import { afterEach, describe, expect, it } from 'vitest';
import { focusIsFree, mayInterrupt, planGestureActive, setPlanDraft, setPlanGesture, setWalkActive, subscribeActivity, typingNow, walkingNow, type Activity } from '../src/lib/activity';

describe('what the owner is in the middle of', () => {
  afterEach(() => { setPlanGesture(false); setPlanDraft(false); setWalkActive(false); document.body.innerHTML = ''; });

  it('an unfinished Plan drawing counts as busy, like a press-drag', () => {
    let told = 0;
    const off = subscribeActivity(() => { told++; });
    expect(planGestureActive()).toBe(false);
    setPlanDraft(true);
    expect(planGestureActive()).toBe(true);
    setPlanDraft(false);
    expect(planGestureActive()).toBe(false);
    setPlanGesture(true);
    expect(planGestureActive()).toBe(true);
    expect(told).toBe(3);
    off();
  });

  it('walking inside a room counts as busy, and says so once per change', () => {
    let told = 0;
    const off = subscribeActivity(() => { told++; });
    expect(walkingNow()).toBe(false);
    setWalkActive(true);
    setWalkActive(true);
    expect(walkingNow()).toBe(true);
    setWalkActive(false);
    expect(walkingNow()).toBe(false);
    expect(told).toBe(2);
    off();
  });

  it('typing in a field counts as busy; a focused button does not', () => {
    document.body.innerHTML = '<input id="n" type="number"><input id="c" type="checkbox"><button id="b">x</button><textarea id="t"></textarea>';
    expect(typingNow()).toBe(false);
    expect(focusIsFree()).toBe(true);
    (document.getElementById('n') as HTMLInputElement).focus();
    expect(typingNow()).toBe(true);
    expect(focusIsFree()).toBe(false);
    (document.getElementById('t') as HTMLTextAreaElement).focus();
    expect(typingNow()).toBe(true);
    (document.getElementById('c') as HTMLInputElement).focus();
    expect(typingNow()).toBe(false);
    (document.getElementById('b') as HTMLButtonElement).focus();
    expect(typingNow()).toBe(false);
    expect(focusIsFree()).toBe(false);
  });
});

describe('never interrupt', () => {
  const calm: Activity = { signingIn: false, homeLoaded: true, planGesture: false, savePending: false, dialogOpen: false };
  it('waits for sign-in, a Plan gesture, a dialog', () => {
    expect(mayInterrupt(calm)).toBe(true);
    expect(mayInterrupt({ ...calm, signingIn: true })).toBe(false);
    expect(mayInterrupt({ ...calm, planGesture: true })).toBe(false);
    expect(mayInterrupt({ ...calm, dialogOpen: true })).toBe(false);
    expect(mayInterrupt({ ...calm, typing: true })).toBe(false);
    expect(mayInterrupt({ ...calm, walking: true })).toBe(false);
  });
  it('waits for the home to load and a save when asked', () => {
    expect(mayInterrupt({ ...calm, homeLoaded: false })).toBe(true);
    expect(mayInterrupt({ ...calm, homeLoaded: false }, { needsHome: true })).toBe(false);
    expect(mayInterrupt({ ...calm, savePending: true })).toBe(true);
    expect(mayInterrupt({ ...calm, savePending: true }, { waitForSave: true })).toBe(false);
  });
});

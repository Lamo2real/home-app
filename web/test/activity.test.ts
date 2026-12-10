import { afterEach, describe, expect, it } from 'vitest';
import { focusIsFree, planGestureActive, setPlanDraft, setPlanGesture, subscribeActivity, typingNow } from '../src/lib/activity';

describe('what the owner is in the middle of', () => {
  afterEach(() => { setPlanGesture(false); setPlanDraft(false); document.body.innerHTML = ''; });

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

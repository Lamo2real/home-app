import { afterEach, describe, expect, it } from 'vitest';
import { keepOneArrow, pointerLook } from '../src/lib/pointer';

/** docs/SOUNDS-AND-CURSOR.md "Cursor". */
describe('one arrow', () => {
  let off = () => {};
  afterEach(() => off());
  it('stops the browser dragging a link itself, even where something under it stops the event', () => {
    const a = document.body.appendChild(document.createElement('a'));
    a.addEventListener('dragstart', (e) => e.stopPropagation());
    const drag = () => a.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
    expect(drag()).toBe(true);
    off = keepOneArrow();
    expect(drag()).toBe(false);
    a.remove();
  });
  it('stops the middle button scrolling with its own pointer, and leaves the other buttons alone', () => {
    off = keepOneArrow();
    const press = (button: number) => document.body.dispatchEvent(new MouseEvent('mousedown', { button, bubbles: true, cancelable: true }));
    expect([press(0), press(1), press(2)]).toEqual([true, false, true]);
  });
  it('the drawn arrow looks like the computer\'s own', () => {
    expect(pointerLook('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toEqual(['#000', '#fff']);
    expect(pointerLook('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toEqual(['#fff', '#000']);
  });
});

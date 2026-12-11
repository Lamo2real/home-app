import { describe, expect, it } from 'vitest';
import { parseCm, parseDeg } from '../src/ui/plan/fields';

describe('number fields fit what is typed instead of refusing it', () => {
  it('reads centimetres, metres and millimetres', () => {
    expect(parseCm('81', 10, 300)).toEqual({ ok: true, value: 81, note: undefined });
    expect(parseCm('81 cm', 10, 300)).toMatchObject({ ok: true, value: 81 });
    expect(parseCm('0.81 m', 10, 300)).toMatchObject({ ok: true, value: 81, note: 'That is 81 cm.' });
    expect(parseCm('4,5 m', 10, 3000)).toMatchObject({ ok: true, value: 450 });
    expect(parseCm('810 mm', 10, 300)).toMatchObject({ ok: true, value: 81 });
    expect(parseCm('−20', -100, 100)).toMatchObject({ ok: true, value: -20 });
  });

  it('rounds to whole centimetres and says so', () => {
    expect(parseCm('81.5', 10, 300)).toMatchObject({ ok: true, value: 82, note: 'Rounded to 82 cm.' });
  });

  it('makes a value that is too big or too small fit, and says so', () => {
    expect(parseCm('500', 10, 325)).toMatchObject({ ok: true, value: 325, note: 'Made it 325 cm, the most it can be here.' });
    expect(parseCm('2', 10, 325)).toMatchObject({ ok: true, value: 10, note: 'Made it 10 cm, the least it can be here.' });
  });

  it('only refuses text that is not a number', () => {
    expect(parseCm('wide', 10, 300).ok).toBe(false);
    expect(parseCm('', 10, 300).ok).toBe(false);
    expect(parseDeg('12.25')).toMatchObject({ ok: true, value: 12.3 });
    expect(parseDeg('abc').ok).toBe(false);
  });
});

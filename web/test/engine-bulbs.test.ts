/** One lamp with several bulbs in the 3D home (docs/HUE.md "One lamp, several bulbs"). */
import { describe, expect, it } from 'vitest';
import { lampLight } from '../src/engine';
import { light } from './fake-provider';

const byId = (...l: ReturnType<typeof light>[]) => new Map(l.map((x) => [x.id, x]));
const lamp = { hueLightId: 'a', bulbs: ['b'] };

describe('lampLight', () => {
  it('gives the light itself for one bulb', () => {
    const a = light('a', { brightness: 37 });
    expect(lampLight({ hueLightId: 'a' }, byId(a))).toBe(a);
    expect(lampLight({}, byId(a))).toBeUndefined();
  });

  it('is on when any bulb is, as bright as the mean of the lit ones', () => {
    const got = lampLight(lamp, byId(light('a', { on: false, brightness: 90 }), light('b', { on: true, brightness: 40 })));
    expect(got).toMatchObject({ id: 'b', on: true, brightness: 40 });
    const both = lampLight(lamp, byId(light('a', { on: true, brightness: 20 }), light('b', { on: true, brightness: 60 })));
    expect(both).toMatchObject({ id: 'b', on: true, brightness: 40 });
  });

  it('is off when no bulb is lit', () => {
    expect(lampLight(lamp, byId(light('a', { on: false }), light('b', { on: true, reachable: false })))).toMatchObject({ on: false });
  });
});

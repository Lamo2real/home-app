/** How the figure moves its body: feet that stay where they are put, hips, arms (docs/WALK.md "The figure"). */
import { describe, expect, it } from 'vitest';
import { bodyPose, hipJoint, hipsAtEase, LEG, type Blend, type BodyPose, type Legs } from '../src/lib/gait';
import { strideLength } from '../src/lib/third-person';

const STANDING: Blend = { go: 0, run: 0, turn: 0 };
const WALKING: Blend = { go: 1, run: 0, turn: 0 };
const RUNNING: Blend = { go: 1, run: 1, turn: 0 };
const TURNING: Blend = { go: 0, run: 0, turn: 1 };

/** Where the joints of a leg end up, from its angles: as the figure's own bones do it. */
function legPoints(b: BodyPose, i: 0 | 1, L: Legs = LEG) {
  const h = hipJoint(b.hips, i, L), l = b.legs[i];
  const shin = l.swing - l.knee, pitch = shin + l.foot;
  const down = L.thigh * Math.cos(l.swing) + L.shin * Math.cos(shin);
  const ankle = {
    fwd: h.fwd + L.thigh * Math.sin(l.swing) + L.shin * Math.sin(shin),
    up: h.up - down * Math.cos(l.out), x: h.x + down * Math.sin(l.out),
  };
  /** A point of the sole, `ahead` of the ankle. */
  const sole = (ahead: number) => ({
    fwd: ankle.fwd + ahead * Math.cos(pitch) + L.ankle * Math.sin(pitch),
    up: ankle.up + ahead * Math.sin(pitch) - L.ankle * Math.cos(pitch),
  });
  const ball = sole(L.ball);
  return { ankle, pitch, heel: sole(L.heel), ball, toe: { up: ball.up + (L.toe - L.ball) * Math.sin(pitch + l.toes) } };
}
/** The code-built figure, and a character from a file: shorter thighs than shins, a higher ankle, a longer shoe. */
const BODIES: { who: string; L: Legs }[] = [
  { who: 'built', L: LEG },
  { who: 'from a file', L: { thigh: 0.383, shin: 0.411, ankle: 0.099, heel: -0.052, ball: 0.141, toe: 0.219, hip: 0.085 } },
];
/** Every number of a pose in a row. */
const flat = (b: BodyPose) => [
  b.hips.x, b.hips.up, b.hips.yaw, b.hips.roll, b.lean, b.twist,
  ...b.legs.flatMap((l) => Object.values(l)), ...b.arms.flatMap((a) => Object.values(a)),
];
const PACES = [
  { name: 'strolling', speed: 0.5, b: WALKING, down: 0.62 },
  { name: 'walking', speed: 1.4, b: WALKING, down: 0.62 },
  { name: 'running', speed: 2.8, b: RUNNING, down: 0.36 },
];

describe('the feet', () => {
  it.each(BODIES)('a foot on the floor stays where it is: it never slides more than 1.5 cm ($who)', ({ L }) => {
    for (const { name, speed, b, down } of PACES) {
      const stride = strideLength(speed);
      for (const i of [0, 1] as const) {
        const at: number[] = [];
        for (let s = 0; s <= 1.0001; s += 0.02) {
          const phase = (s * down + (i ? 0.5 : 0)) % 1;
          const f = legPoints(bodyPose(phase, speed, 0, b, L), i, L);
          // What touches the floor: the heel first, then all of it, then the ball. The body has come this far meanwhile.
          const touch = s < 0.16 ? f.heel.fwd - L.heel : f.ball.fwd - L.ball;
          at.push(touch + s * down * stride);
          expect(Math.abs(Math.min(f.heel.up, f.ball.up)), `${name}, foot ${i} at ${s.toFixed(2)}`).toBeLessThan(0.015);
        }
        expect(Math.max(...at) - Math.min(...at), `${name}, foot ${i}`).toBeLessThan(0.015);
      }
    }
  });

  it.each(BODIES)('no foot goes through the floor, and in the air it is lifted ($who)', ({ L }) => {
    for (const { name, speed, b, down } of [...PACES, { name: 'turning', speed: 0, b: TURNING, down: 0.6 }]) {
      for (const i of [0, 1] as const) {
        let most = 0;
        for (let p = 0; p < 1; p += 0.01) {
          const f = legPoints(bodyPose((p + (i ? 0.5 : 0)) % 1, speed, 2, b, L), i, L);
          for (const [part, q] of Object.entries({ heel: f.heel, ball: f.ball, toe: f.toe })) {
            expect(q.up, `${name}: the ${part} of foot ${i} at ${p.toFixed(2)}`).toBeGreaterThan(-0.02);
          }
          if (p > down) most = Math.max(most, Math.min(f.heel.up, f.ball.up));
        }
        expect(most, name).toBeGreaterThan(speed > 1 ? 0.03 : 0.015);
      }
    }
  });

  it('one foot is always down when it walks or turns; both are in the air for a moment when it runs', () => {
    const air = (speed: number, b: Blend) => {
      let n = 0;
      for (let p = 0; p < 1; p += 0.01) {
        const pose = bodyPose(p, speed, 2, b);
        const low = ([0, 1] as const).map((i) => { const f = legPoints(pose, i); return Math.min(f.heel.up, f.ball.up); });
        if (Math.min(...low) > 0.02) n++;
      }
      return n;
    };
    expect(air(1.4, WALKING)).toBe(0);
    expect(air(0, TURNING)).toBe(0);
    expect(air(2.8, RUNNING)).toBeGreaterThan(6);
  });

  it.each(BODIES)('standing: both flat on the floor, a little apart, and the legs almost straight ($who)', ({ L }) => {
    const b = bodyPose(0.3, 0, 0, STANDING, L);
    const [l, r] = [legPoints(b, 0, L), legPoints(b, 1, L)];
    for (const f of [l, r]) {
      expect(f.ankle.up).toBeCloseTo(L.ankle, 3);
      expect(f.pitch).toBeCloseTo(0, 6);
    }
    expect(b.hips.up).toBeCloseTo(hipsAtEase(L), 9);
    expect(r.ankle.x - l.ankle.x).toBeGreaterThan(0.15);
    for (const leg of b.legs) { expect(leg.knee).toBeGreaterThan(0.05); expect(leg.knee).toBeLessThan(0.35); }
    // It is the same wherever the stride stopped: the figure stands still, not in the middle of a step.
    flat(bodyPose(0.8, 0, 0, STANDING, L)).forEach((v, k) => expect(v).toBeCloseTo(flat(b)[k]!, 9));
  });
});

describe('the body', () => {
  it('knees and elbows only bend the way they can', () => {
    for (const { speed, b } of [...PACES, { speed: 0, b: TURNING }, { speed: 0, b: STANDING }, { speed: 1, b: { go: 0.4, run: 0.3, turn: 0.2 } }]) {
      for (let p = 0; p < 1; p += 0.02) {
        const pose = bodyPose(p, speed, 1.8, b);
        for (const l of pose.legs) { expect(l.knee).toBeGreaterThanOrEqual(0); expect(l.knee).toBeLessThan(2.2); }
        for (const a of pose.arms) { expect(a.elbow).toBeGreaterThan(0); expect(a.elbow).toBeLessThan(2.2); }
        for (const l of pose.legs) expect(Math.abs(l.out)).toBeLessThan(0.2);
      }
    }
  });

  it('half a stride later it is its own mirror image', () => {
    for (const { speed, b } of PACES) {
      for (let p = 0; p < 0.5; p += 0.1) {
        const a = bodyPose(p, speed, 0, b), c = bodyPose(p + 0.5, speed, 0, b);
        expect(c.legs[1].swing).toBeCloseTo(a.legs[0].swing, 9);
        expect(c.legs[1].knee).toBeCloseTo(a.legs[0].knee, 9);
        expect(c.legs[1].out).toBeCloseTo(-a.legs[0].out, 9);
        expect(c.arms[1].swing).toBeCloseTo(a.arms[0].swing, 9);
        expect(c.hips.yaw).toBeCloseTo(-a.hips.yaw, 9);
        expect(c.hips.up).toBeCloseTo(a.hips.up, 9);
      }
    }
  });

  it('the arms go with the leg of the other side, and the shoulders against the hips', () => {
    for (const { speed, b } of PACES) {
      const landing = bodyPose(0, speed, 0, b); // the left foot lands ahead
      expect(landing.arms[0].swing).toBeLessThan(landing.arms[1].swing);
      expect(hipJoint(landing.hips, 0).fwd).toBeGreaterThan(hipJoint(landing.hips, 1).fwd);
      expect(landing.hips.yaw * landing.twist).toBeLessThan(0);
    }
  });

  it('it hardly bobs walking, and more when it runs, leaning forward', () => {
    const range = (speed: number, b: Blend) => {
      const up = Array.from({ length: 50 }, (_, i) => bodyPose(i / 50, speed, 0, b).hips.up);
      return Math.max(...up) - Math.min(...up);
    };
    expect(range(1.4, WALKING)).toBeGreaterThan(0.02);
    expect(range(1.4, WALKING)).toBeLessThan(0.045);
    expect(range(2.8, RUNNING)).toBeGreaterThan(0.025);
    expect(range(2.8, RUNNING)).toBeLessThan(0.08);
    expect(bodyPose(0, 2.8, 0, RUNNING).lean).toBeGreaterThan(bodyPose(0, 1.4, 0, WALKING).lean * 2);
    expect(bodyPose(0, 0, 0, STANDING).hips.up).toBeCloseTo(hipsAtEase(LEG), 2);
    // Into a turn, never further than it could without falling.
    expect(bodyPose(0, 2.8, 2, RUNNING).bank).toBeGreaterThan(0);
    expect(bodyPose(0, 2.8, 50, RUNNING).bank).toBeLessThanOrEqual(0.1);
  });

  it('never jumps from one frame to the next', () => {
    // At 60 frames a second, whatever moment of the stride they fall on; degrees (and centimetres for the hips).
    for (const { name, speed, b, most } of [
      { ...PACES[0]!, most: 6 }, { ...PACES[1]!, most: 9 }, { ...PACES[2]!, most: 15 }, { name: 'turning', speed: 0, b: TURNING, most: 7 },
    ]) {
      const frame = 1 / 60 / (speed ? strideLength(speed) / speed : 1.3);
      for (let p = 0; p < 1; p += 0.004) {
        const was = flat(bodyPose(p, speed, 1.8, b)), now = flat(bodyPose((p + frame) % 1, speed, 1.8, b));
        now.forEach((v, k) => expect(Math.abs(v - was[k]!) * (k < 2 ? 100 : 180 / Math.PI), `${name}, number ${k} at ${p.toFixed(3)}`).toBeLessThan(most));
      }
    }
  });
});

/**
 * The person you walk with (docs/WALK.md "The figure"): a character from a file, moved by the same walking maths as the
 * figure built from code (lib/gait.ts), on his own legs. So his feet stay where they land at every speed, and at rest
 * nothing moves. He is a CC0 model; public/assets/person/CREDITS.txt says who made what of him.
 *
 * lib/gait.ts gives angles from standing straight with everything hanging down. He is measured once in that pose: each
 * bone's turn in it is what those angles are put on.
 */
import * as THREE from 'three';
import { AT_REST, hipsAtEase, moveOn, tipOf, type BodyPose, type Legs } from '../lib/gait';
import { STANDING, type Avatar, type AvatarPose, type Sole } from './avatar';
import { readPerson, type PersonFile } from './person-file';
import { reachTo, type Arm } from './person-reach';

type V = THREE.Vector3;
type Turn = THREE.Quaternion;

/** His legs, measured on his skin, m. */
export const PERSON_LEGS: Legs = { thigh: 0.383, shin: 0.411, ankle: 0.099, heel: -0.066, ball: 0.141, toe: 0.219, hip: 0.085, joint: 0.0145, loose: true };
/** From his wrist to where his fingers touch, m. */
const HAND = 0.15;
/** His head and neck are held a little further back than the file has them, radians. */
const NECK_BACK = (7 * Math.PI) / 180;
/**
 * The light of his own: this share of each colour. His back is to the lamps you walk towards, and at night they may all
 * be off: you never lose yourself. Dark cloth and hair need more of it to be seen at all.
 */
const OWN_LIGHT: Record<string, number> = { jeans: 0.12, hair: 0.24, fade: 0.24 };
const OWN = 0.07;
/** In the home's light everything keeps the same small share of its colour (light/home-light.ts `own`); these this many times that. */
const OWN_MORE: Record<string, number> = { jeans: 1.6, hair: 8, fade: 8 };
/**
 * Fine hairs stand off cloth, skin and hair, and catch the light of the room where you look along them: a soft edge, as bright as the
 * light that falls there, this much of it. So he stands off a dark room too, and no light is added that the room does not have.
 */
const FUZZ: Record<string, number> = { sweater: 0.16, rib: 0.16, jeans: 0.12, hair: 0.15, fade: 0.08, skin: 0.1 };
const fuzzy = (m: THREE.MeshStandardMaterial, much: number) => {
  m.onBeforeCompile = (s) => {
    s.uniforms.fuzz = { value: much };
    s.fragmentShader = `uniform float fuzz;\n${s.fragmentShader}`.replace('#include <aomap_fragment>', `#include <aomap_fragment>
      reflectedLight.indirectDiffuse += ( reflectedLight.indirectDiffuse + reflectedLight.directDiffuse ) / max( diffuseColor.rgb, vec3( 0.01 ) )
        * fuzz * pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 );`);
  };
  m.customProgramCacheKey = () => 'lumen-fuzz';
};
/** His sleeves are thick: his arms hang this much further out than the gait has them, clear of his body, radians. */
const ARMS_OUT = 0.015;
/**
 * His left hand in the pocket of his jeans, from between his hip joints: where the wrist is (right, up, back, m), which way the hand
 * points from there, and which way the elbow goes.
 */
const POCKET = { wrist: new THREE.Vector3(-0.186, 0.012, -0.022), hand: new THREE.Vector3(0.3, -1, -0.16).normalize(), elbow: new THREE.Vector3(-1, 0, 0.8) } as const;
/** How much further each finger bends when his hands hang, radians. */
const CURL = [['index', 0.12], ['middle', 0.2], ['ring', 0.26], ['pinky', 0.3]] as const;
/**
 * His neck and shoulders as the file has them are a shop window dummy's: a long thin neck out of a wide collar, on shoulders like a coat
 * hanger. So, in the file's own measure (1 is about 0.9 m; `y` up from his middle): the neck is this much thicker between the collar and
 * the hair, the cloth beside it rises by `lift` at the neck, down to nothing at the shoulders, and the collar comes in by `collar` at the sides and stands off by `nape` behind.
 */
const NECK = { thick: 0.09, from: 0.62, full: 0.67, thins: 0.74, to: 0.82, lift: 0.042, collar: 0.02, nape: 0.012, near: 0.075, far: 0.19, axis: [[0.6, -0.055], [0.7, -0.03], [0.8, 0]] } as const;
const smooth = (v: number, from: number, to: number) => { const k = THREE.MathUtils.clamp((v - from) / (to - from), 0, 1); return k * k * (3 - 2 * k); };

/** Where a point of him goes for that. `cloth`: of his sweater or its ribs, else of his skin and hair. */
function shaped(x: number, y: number, z: number, cloth: boolean): [number, number, number] {
  const [low, mid, top] = NECK.axis, k = THREE.MathUtils.clamp((y - low[0]) / 0.1, 0, 2);
  const mz = k < 1 ? low[1] + (mid[1] - low[1]) * k : mid[1] + (top[1] - mid[1]) * (k - 1), dz = z - mz, r = Math.hypot(x, dz);
  if (!cloth) {
    const s = 1 + NECK.thick * smooth(y, NECK.from, NECK.full) * (1 - smooth(y, NECK.thins, NECK.to)) * (1 - smooth(r, 0.12, 0.17));
    return [x * s, y, mz + dz * s];
  }
  const near = (1 - smooth(r, NECK.near, NECK.far)) * smooth(y, 0.5, 0.62), in_ = r ? near / r : 0;
  // It rises beside and behind the neck, not at the throat.
  return [x - x * in_ * NECK.collar, y + NECK.lift * near * (1 - smooth(dz, 0.01, 0.06)), z + Math.min(dz, 0) * in_ * NECK.nape];
}

/** Puts a mesh of him in that shape, once, as it comes from the file. */
function shape(m: THREE.SkinnedMesh) {
  const { name } = m.material as THREE.Material, cloth = /^(sweater|rib)$/.test(name);
  if (!cloth && !/^(skin|hair|fade)$/.test(name)) return;
  const g = m.geometry, from = g.getAttribute('position'), n = g.getAttribute('normal'), to = new Float32Array(from.count * 3), turned = new Float32Array(from.count * 3), e = 1e-3;
  const j = new THREE.Matrix3(), v = new THREE.Vector3();
  for (let i = 0; i < from.count; i++) {
    const x = from.getX(i), y = from.getY(i), z = from.getZ(i), p = shaped(x, y, z, cloth);
    to.set(p, i * 3);
    v.fromBufferAttribute(n, i);
    if (y > 0.45 && Math.hypot(x, z) < 0.35) {
      const [a, b, c] = [shaped(x + e, y, z, cloth), shaped(x, y + e, z, cloth), shaped(x, y, z + e, cloth)].map((q) => q.map((w, k) => (w - p[k]!) / e)) as [number[], number[], number[]];
      v.applyMatrix3(j.set(a[0]!, b[0]!, c[0]!, a[1]!, b[1]!, c[1]!, a[2]!, b[2]!, c[2]!).invert().transpose()).normalize();
    }
    v.toArray(turned, i * 3);
  }
  g.setAttribute('position', new THREE.BufferAttribute(to, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(turned, 3));
}

/** Too small to see in his shadow. */
const NO_SHADOW = /^(eye|lace|fade)$/;

const DOWN = new THREE.Vector3(0, -1, 0), AHEAD = new THREE.Vector3(1, 0, 0), UP = new THREE.Vector3(0, 1, 0);
const euler = (x: number, y: number, z: number, order: THREE.EulerOrder = 'XYZ'): Turn => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, order));
const about = (axis: V, a: number): Turn => new THREE.Quaternion().setFromAxisAngle(axis, a);

export class Person implements Avatar {
  readonly object = new THREE.Group();
  readonly person = true;
  private readonly bones: Record<string, THREE.Object3D> = {};
  /** How each bone is turned when he stands straight, arms and legs hanging. */
  private readonly rest: Record<string, Turn> = {};
  private readonly skeleton: THREE.Skeleton;
  private readonly meshes: THREE.SkinnedMesh[] = [];
  /** From his pelvis to between his hip joints, and from his own frame to that of what the pelvis hangs on. */
  private readonly toHips: V;
  private readonly toPelvis: THREE.Matrix4;
  private readonly arm: Arm;
  /** His right hand, bone by bone: relaxed, and reaching. */
  private readonly hand: [bone: THREE.Object3D, relaxed: Turn, reaching: Turn][];
  /** Left, right: how his hands hang from his arms. */
  private readonly wrists: Turn[] = [];
  private pose: AvatarPose = STANDING;
  private moving = AT_REST;

  constructor(file: PersonFile) {
    const { object, bones, rest } = this, { body } = file;
    object.name = 'you';
    body.rotation.y = Math.PI; // the file faces +z, a figure -z
    object.add(body);
    body.traverse((o) => {
      if (o.name) bones[o.name] = o;
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const material = m.material as THREE.MeshStandardMaterial;
      this.meshes.push(m);
      shape(m);
      m.castShadow = !NO_SHADOW.test(material.name);
      m.receiveShadow = true;
      m.frustumCulled = false; // its box is that of the file's pose
      material.emissive.copy(material.color);
      material.emissiveMap = material.map;
      material.emissiveIntensity = OWN_LIGHT[material.name] ?? OWN;
      material.userData.own = OWN_MORE[material.name];
      const fuzz = FUZZ[material.name];
      if (fuzz) fuzzy(material, fuzz);
      material.alphaToCoverage = false; // his hair is cut out: with soft edges light specks showed all over it from a few steps away
    });
    this.skeleton = this.meshes[0]!.skeleton;
    object.updateMatrixWorld(true);
    const at = (n: string) => bones[n]!.getWorldPosition(new THREE.Vector3()), turned = (n: string) => bones[n]!.getWorldQuaternion(new THREE.Quaternion());
    for (const n of ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head']) rest[n] = turned(n);
    /** Turns a bone, as it is, until the next one hangs under it: straight down, or an arm as far from the body as he holds it. */
    const hang = (n: string, next: string, arm: boolean) => {
      const d = at(next).sub(at(n)).normalize(), to = arm ? new THREE.Vector3(d.x, -Math.sqrt(1 - d.x * d.x), 0) : DOWN;
      rest[n] = new THREE.Quaternion().setFromUnitVectors(d, to).multiply(turned(n));
      if (arm) rest[`${n} straight`] = new THREE.Quaternion().setFromUnitVectors(d, DOWN).multiply(turned(n));
    };
    for (const s of ['l', 'r']) {
      // His feet point straight ahead: how far out they go comes with the gait.
      const toes = at(`ball_${s}`).sub(at(`foot_${s}`)), straight = about(UP, Math.atan2(toes.x, -toes.z));
      for (const n of [`foot_${s}`, `ball_${s}`]) rest[n] = straight.clone().multiply(turned(n));
      hang(`thigh_${s}`, `calf_${s}`, false); hang(`calf_${s}`, `foot_${s}`, false);
      hang(`upperarm_${s}`, `lowerarm_${s}`, true); hang(`lowerarm_${s}`, `hand_${s}`, true);
    }
    // His hand is in line with his arm.
    rest['hand_l straight'] = rest['lowerarm_l straight']!.clone().multiply(turned('lowerarm_l').invert()).multiply(turned('hand_l'));
    this.toHips = at('thigh_l').add(at('thigh_r')).multiplyScalar(0.5).sub(at('pelvis'));
    this.toPelvis = bones.pelvis!.parent!.matrixWorld.clone().invert();
    this.arm = { upper: at('upperarm_r').distanceTo(at('lowerarm_r')), lower: at('lowerarm_r').distanceTo(at('hand_r')), hand: HAND };
    // Hanging, his fingers are a little more bent than in the file, the outer ones most, and his thumb lies nearer to them.
    for (const s of ['l', 'r']) for (const [finger, bent] of CURL) for (const [n, k] of [['01', 0.6], ['02', 1], ['03', 0.7]] as const) bones[`${finger}_${n}_${s}`]!.quaternion.multiply(about(AHEAD, bent * k));
    for (const s of ['l', 'r']) { bones[`thumb_01_${s}`]!.quaternion.multiply(about(AHEAD, 0.45)); this.wrists.push(bones[`hand_${s}`]!.quaternion.clone()); }
    this.hand = Object.entries(file.hand).map(([n, q]) => [bones[n]!, bones[n]!.quaternion.clone(), new THREE.Quaternion(...q)]);
    this.tick(0);
  }

  async load() { /* his file is here */ }

  setPose(pose: AvatarPose) { this.pose = pose; }

  tick(dt: number): boolean {
    const { moving, body, busy } = moveOn(this.moving, this.pose, dt, PERSON_LEGS);
    this.moving = moving;
    this.apply(body);
    return busy;
  }

  /** Puts the body as it is now on his bones, from the pelvis out. */
  private apply(b: BodyPose) {
    const { pos, heading, reach } = this.pose, { yaw: [yaw], pitch: [pitch] } = this.moving, { bones, object } = this;
    object.position.set(pos[0], 0, pos[1]);
    object.rotation.y = heading;
    const hips = euler(0, b.hips.yaw, b.hips.roll), twist = b.twist + yaw * 0.16, chest = euler(-b.lean, twist, b.bank);
    /** How each bone set so far is turned in his own frame. */
    const done = new Map<THREE.Object3D, Turn>();
    const inFrame = (o: THREE.Object3D | null): Turn => {
      if (!o || o === object) return new THREE.Quaternion();
      return done.get(o) ?? inFrame(o.parent).clone().multiply(o.quaternion);
    };
    const set = (n: string, turn: Turn, rest = this.rest[n]!, share = 1) => {
      const o = bones[n]!, w = turn.clone().multiply(rest), local = inFrame(o.parent).clone().invert().multiply(w);
      if (share < 1) { o.quaternion.slerp(local, share); done.set(o, inFrame(o.parent).clone().multiply(o.quaternion)); } else { o.quaternion.copy(local); done.set(o, w); }
    };
    set('pelvis', hips);
    bones.pelvis!.position.set(b.hips.x, b.hips.up, 0).sub(this.toHips.clone().applyQuaternion(hips)).applyMatrix4(this.toPelvis);
    set('spine_01', hips.clone().slerp(chest, 0.35)); set('spine_02', hips.clone().slerp(chest, 0.7)); set('spine_03', chest);
    // The head does most of the looking round, the neck and the shoulders the rest; and it stays level when the body leans.
    const neck = chest.clone().multiply(euler(b.lean * 0.4 + pitch * 0.3 + NECK_BACK * 0.6, (yaw - twist) * 0.4, 0));
    set('neck_01', neck);
    set('Head', neck.clone().multiply(euler(b.lean * 0.6 + pitch * 0.7 - NECK_BACK * 0.35, (yaw - twist) * 0.6, -b.bank * 0.6)));
    b.legs.forEach((l, i) => {
      const s = i ? 'r' : 'l', hip = euler(l.swing, 0, l.out, 'ZXY'), knee = hip.clone().multiply(about(AHEAD, -l.knee)), foot = euler(tipOf(l), l.turn, 0, 'YXZ');
      set(`thigh_${s}`, hip); set(`calf_${s}`, knee); set(`foot_${s}`, foot); set(`ball_${s}`, foot.clone().multiply(about(AHEAD, l.toes)));
    });
    b.arms.forEach((a, i) => {
      const s = i ? 'r' : 'l', shoulder = chest.clone().multiply(euler(a.swing, a.inward * 0.5, a.out + (i ? ARMS_OUT : -ARMS_OUT), 'ZXY'));
      set(`upperarm_${s}`, shoulder); set(`lowerarm_${s}`, shoulder.clone().multiply(about(AHEAD, a.elbow)));
    });
    // His hands go along with his arms, loosely.
    b.arms.forEach((a, i) => bones[`hand_${i ? 'r' : 'l'}`]!.quaternion.copy(this.wrists[i]!).multiply(about(AHEAD, 0.05 + a.swing * 0.35)));
    for (const [bone, relaxed, reaching] of this.hand) { if (bone !== bones.hand_r) bone.quaternion.copy(relaxed); bone.quaternion.slerp(reaching, reach?.k ?? 0); }
    object.updateMatrixWorld(true);
    if (b.pocket) this.pocket(b, hips, set);
    if (reach?.k) {
      const from = object.worldToLocal(bones.upperarm_r!.getWorldPosition(new THREE.Vector3())), at = object.worldToLocal(new THREE.Vector3(...reach.at));
      const [upper, lower] = reachTo(from, at, this.arm);
      set('upperarm_r', upper, this.rest['upperarm_r straight'], reach.k);
      set('lowerarm_r', lower, this.rest['lowerarm_r straight'], reach.k);
      bones.upperarm_r!.updateMatrixWorld(true);
    }
    // The skin follows here and now (avatar.ts says why).
    this.skeleton.update();
  }

  /** His left arm goes to his pocket and the hand in it, as far as `b` says. */
  private pocket(b: BodyPose, hips: Turn, set: (n: string, turn: Turn, rest?: Turn, share?: number) => void) {
    const { bones, object, arm: { upper, lower } } = this, from = object.worldToLocal(bones.upperarm_l!.getWorldPosition(new THREE.Vector3()));
    const way = POCKET.wrist.clone().applyQuaternion(hips).add(new THREE.Vector3(b.hips.x, b.hips.up, 0)).sub(from), far = Math.min(way.length(), upper + lower - 1e-3);
    way.normalize();
    // The elbow is off the straight line from shoulder to wrist, the way it bends.
    const along = (upper * upper + far * far - lower * lower) / (2 * far), off = Math.sqrt(Math.max(0, upper * upper - along * along));
    const side = POCKET.elbow.clone().addScaledVector(way, -POCKET.elbow.dot(way)).normalize(), elbow = way.clone().multiplyScalar(along).addScaledVector(side, off), fore = way.clone().multiplyScalar(far).sub(elbow).normalize();
    const to = (d: V, roll: number) => about(d, roll).multiply(new THREE.Quaternion().setFromUnitVectors(DOWN, d));
    set('upperarm_l', to(elbow.normalize(), 0), this.rest['upperarm_l straight'], b.pocket);
    set('lowerarm_l', to(fore, 0), this.rest['lowerarm_l straight'], b.pocket);
    set('hand_l', to(POCKET.hand.clone().applyQuaternion(hips), 0), this.rest['hand_l straight'], b.pocket);
    bones.upperarm_l!.updateMatrixWorld(true);
  }

  soles(): readonly Sole[] {
    const { ankle, heel, toe, joint = 0 } = PERSON_LEGS, middle = (heel + toe) / 2;
    return ['l', 'r'].map((s) => {
      const [a, b] = ['foot', 'ball'].map((n) => this.object.worldToLocal(this.bones[`${n}_${s}`]!.getWorldPosition(new THREE.Vector3()))) as [V, V];
      const far = Math.hypot(b.x - a.x, b.z - a.z) || 1, x = (b.x - a.x) / far, z = (b.z - a.z) / far;
      return { x: a.x + x * middle, z: a.z + z * middle, up: (a.y - ankle + b.y - joint) / 2, turn: Math.atan2(-x, -z) };
    });
  }

  dispose() {
    for (const m of this.meshes) {
      const material = m.material as THREE.MeshStandardMaterial;
      m.geometry.dispose();
      for (const t of [material.map, material.normalMap]) { t?.dispose(); (t?.image as ImageBitmap | undefined)?.close?.(); }
      material.dispose();
    }
    this.skeleton.dispose();
  }
}

/** How high his hips are when he stands, m: tests hold his bones to it. */
export const PERSON_HIPS = hipsAtEase(PERSON_LEGS);

/** Fetches him. Rejects when he can't be had, whole. */
export const loadPerson = async (url: string): Promise<Avatar> => new Person(await readPerson(url));

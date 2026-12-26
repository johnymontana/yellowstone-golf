/**
 * The golfer. Clips (tools/blender/golfer_clips.py) give the movement; everything that must touch something is
 * solved here every frame: the club to the ball, the hands to the club, the feet to the ground. All of it happens in
 * the golfer's own frame (x to the toes, y up, target at -z); left-handers are the same figure mirrored.
 */
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Hole } from '../course/hole.ts';
import { heading } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { ClubId, ShotType, V3 } from '../physics/types.ts';
import { deckHeight } from './course.ts';
import { loadModel } from './models.ts';
import { attach, shared } from './shared.ts';
import type { GolferActor, World } from './types.ts';

const { min, max, abs, sqrt, sin, cos, PI } = Math;
const RAD = PI / 180;
const BALL = 0.02135;
/** How far ball.ts lifts a ball on a tee peg. */
const PEG = 0.024;
/** Samples per phase unit of the swing clips, and per second of the reactions. */
const RATE = 32;
const HZ = 20;
const clamp = (x: number, a = 0, b = 1): number => min(max(x, a), b);
const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

type Mood = 'good' | 'bad' | 'holed';
type SwingName = 'driver' | 'iron' | 'wedge' | 'pitch' | 'chip' | 'putt';

/** Written by golfer_export.py next to the skeleton. */
export interface RigNotes {
  joints: string[];
  parents: number[];
  height: number;
  swings: Record<SwingName, { length: number }>;
  /** Wrist position and hand rotation in the club's frame. */
  grip: Record<'l' | 'r', { at: V3; turn: [number, number, number, number] }>;
  /** Trail-hand finger rotations against the grip: open and closed. */
  hands: Record<'relax' | 'fist', Record<string, [number, number, number, number]>>;
  fist: Record<Mood, [number, number][]>;
  twist: Record<string, V3>;
  face: V3;
  tail?: { dir: V3; length: number };
}

type HeadName = 'driver' | 'wood' | 'hybrid' | 'iron-long' | 'iron-mid' | 'iron-short' | 'wedge' | 'putter';
/**
 * Heads as modelled: lie; middle of the face toward the toe; ball centre above the ground and in front of the shaft when it
 * touches the face with the sole on the grass; gap to the ball at address.
 */
const HEADS: Record<HeadName, { lie: number; toe: number; up: number; front: number; gap: number }> = {
  driver: { lie: 57.5, toe: 0.04, up: 0.032, front: 0.027, gap: 0.012 },
  wood: { lie: 57, toe: 0.034, up: BALL, front: 0.0272, gap: 0.008 },
  hybrid: { lie: 58.5, toe: 0.031, up: BALL, front: 0.0265, gap: 0.007 },
  'iron-long': { lie: 61.5, toe: 0.037, up: BALL, front: 0.0186, gap: 0.006 },
  'iron-mid': { lie: 62.5, toe: 0.037, up: BALL, front: 0.0203, gap: 0.006 },
  'iron-short': { lie: 63.5, toe: 0.037, up: BALL, front: 0.0236, gap: 0.006 },
  wedge: { lie: 64, toe: 0.036, up: BALL, front: 0.0272, gap: 0.006 },
  putter: { lie: 70, toe: 0.012, up: BALL, front: 0.0339, gap: 0.007 },
};
const CLUB: Record<ClubId, [length: number, head: HeadName]> = {
  dr: [1.143, 'driver'],
  '3w': [1.092, 'wood'],
  '5w': [1.067, 'wood'],
  '4h': [1.02, 'hybrid'],
  '4i': [0.978, 'iron-long'],
  '5i': [0.965, 'iron-long'],
  '6i': [0.953, 'iron-mid'],
  '7i': [0.94, 'iron-mid'],
  '8i': [0.927, 'iron-short'],
  '9i': [0.914, 'iron-short'],
  pw: [0.908, 'iron-short'],
  gw: [0.902, 'wedge'],
  sw: [0.895, 'wedge'],
  lw: [0.889, 'wedge'],
  pt: [0.876, 'putter'],
};

/** How each kind of shot is played. ends: phase where a full-power follow-through stops; open: degrees of open face. */
const PLAY: Record<
  ShotType,
  { down: number; through: number; ends: number; top: number; open: number; ease: number }
> = {
  full: { down: 0.27, through: 0.58, ends: 3, top: 1, open: 0, ease: 3 },
  knockdown: { down: 0.26, through: 0.42, ends: 2.62, top: 0.86, open: 0, ease: 3 },
  stinger: { down: 0.26, through: 0.42, ends: 2.56, top: 0.9, open: 0, ease: 3 },
  pitch: { down: 0.3, through: 0.55, ends: 3, top: 1, open: 0, ease: 2.4 },
  chip: { down: 0.32, through: 0.5, ends: 3, top: 1, open: 0, ease: 2.4 },
  flop: { down: 0.3, through: 0.6, ends: 3, top: 1, open: 24, ease: 2.4 },
  splash: { down: 0.29, through: 0.6, ends: 3, top: 1, open: 18, ease: 2.4 },
  putt: { down: 0.36, through: 0.42, ends: 3, top: 1, open: 0, ease: 1.6 },
};

const UP = new THREE.Vector3(0, 1, 0);
const X = new THREE.Vector3(1, 0, 0);
const SIDES = [0, 1] as const;
const LR = ['l', 'r'] as const;
const v0 = new THREE.Vector3();
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const v3 = new THREE.Vector3();
const v4 = new THREE.Vector3();
const v5 = new THREE.Vector3();
const v6 = new THREE.Vector3();
const q0 = new THREE.Quaternion();
const q1 = new THREE.Quaternion();
const q3 = new THREE.Quaternion();
const ONE = new THREE.Quaternion();

/**
 * Cloth that lay folded in the armpit at address unfolds in the swing, and its normals then point anywhere: where they
 * leave the surface as drawn, take that surface instead. While the arms hang it is crumpled deep in the fold, where the
 * shadow map is too coarse to keep the sun out. Slivers of the far side show along every outline and are lit
 * like the near side.
 */
const NORMAL = THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0').replace(
  'vec3 normal = normalize( vNormal );',
  `vec3 normal = normalize( vNormal );
  float open_ = 1.0;
  if (gl_FrontFacing) {
    vec3 flat_ = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
    float fold = smoothstep(0.6, 0.1, dot(normal, flat_));
    normal = normalize(mix(normal, flat_, fold));
    open_ = 1.0 - 0.9 * fold * uHang;
    diffuseColor.rgb *= open_;
  }`,
);
/** A bump may not turn away from the eye: the glare there has no bound. */
const BUMP = `if (gl_FrontFacing) { vec3 v_ = normalize(vViewPosition); normal = normalize(normal + v_ * max(0.1 - dot(normal, v_), 0.0)); }`;
/** Fibres, and skin to a lesser degree, hide the glare that a hard surface has against a low sun. */
const CLOTH = `{ float cloth = smoothstep(0.6, 0.85, roughnessFactor);
  material.specularF90 = gl_FrontFacing ? mix(mix(1.0, 0.3, smoothstep(0.4, 0.55, roughnessFactor)), 0.12, cloth) * open_ : 0.0;
  material.specularColor *= gl_FrontFacing ? mix(1.0, 0.5, cloth) * open_ : 0.0; }`;

/** A texel of the shadow map is about as wide as an arm's curve is deep: look further off the cloth, or it shades itself. */
const SHADOW = THREE.ShaderChunk.shadowmap_vertex.replace(
  'directionalLightShadows[ i ].shadowNormalBias',
  '1.8 * directionalLightShadows[ i ].shadowNormalBias',
);

/** What a clip prescribes at one moment, before anything is fitted to ball and ground. */
class Pose {
  readonly turn: THREE.Quaternion[];
  readonly pelvis = new THREE.Vector3();
  readonly club = new THREE.Quaternion();
  /** Butt of the club. */
  readonly butt = new THREE.Vector3();
  readonly ankle = [new THREE.Vector3(), new THREE.Vector3()] as const;
  readonly ball = [new THREE.Vector3(), new THREE.Vector3()] as const;
  /** Trail hand on the club, 0-1. */
  hold = 1;
  fist = 0;
  /** Share of the ground's slope the body leans with. */
  lean = 1;
  /** Lowers the hips so that the arms reach. */
  crouch = 0;
  /** Moves the club from where the clip has it to where the ball is. */
  readonly fix = new THREE.Vector3();
  /** Hanging club: keep the head just off the grass. */
  hang = 0;

  constructor(n: number) {
    this.turn = Array.from({ length: n }, () => new THREE.Quaternion());
  }

  /** this = a + (b - a) t; a or b may be this. */
  blend(a: Pose, b: Pose, t: number): this {
    for (let i = 0; i < this.turn.length; i++) nlerp(this.turn[i]!, a.turn[i]!, b.turn[i]!, t);
    nlerp(this.club, a.club, b.club, t);
    this.pelvis.lerpVectors(a.pelvis, b.pelvis, t);
    this.butt.lerpVectors(a.butt, b.butt, t);
    this.fix.lerpVectors(a.fix, b.fix, t);
    for (const s of SIDES) {
      this.ankle[s].lerpVectors(a.ankle[s], b.ankle[s], t);
      this.ball[s].lerpVectors(a.ball[s], b.ball[s], t);
    }
    this.hold = mix(a.hold, b.hold, t);
    this.fist = mix(a.fist, b.fist, t);
    this.lean = mix(a.lean, b.lean, t);
    this.crouch = mix(a.crouch, b.crouch, t);
    this.hang = mix(a.hang, b.hang, t);
    return this;
  }
}

function nlerp(out: THREE.Quaternion, a: THREE.Quaternion, b: THREE.Quaternion, t: number): void {
  const s = a.dot(b) < 0 ? -t : t;
  const r = 1 - t;
  out.set(a.x * r + b.x * s, a.y * r + b.y * s, a.z * r + b.z * s, a.w * r + b.w * s).normalize();
}

/** A clip resampled on an even grid: body rotations, club rotation, pelvis, butt, ankles, balls of the feet. */
interface Clip {
  rate: number;
  count: number;
  data: Float32Array;
  /** Angle the shaft has swept since phase 0, radians. */
  sweep: Float32Array;
}

/** Elbow or knee for a limb from a to b that bends toward `pole`. */
function bend(
  out: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  l1: number,
  l2: number,
  pole: THREE.Vector3,
): void {
  const d = v5.subVectors(b, a);
  const n = max(d.length(), 1e-6);
  const r = min(n, (l1 + l2) * 0.9995);
  d.divideScalar(n);
  if (n > r) b.copy(a).addScaledVector(d, r);
  const x = (l1 * l1 - l2 * l2 + r * r) / (2 * r);
  const h = sqrt(max(l1 * l1 - x * x, 0));
  v6.copy(pole).addScaledVector(d, -pole.dot(d)).normalize();
  out.copy(a).addScaledVector(d, x).addScaledVector(v6, h);
}

export interface Parts {
  figure: GLTF;
  clubs: GLTF;
}

/** Depth of the water a step from the bank, metres. */
const WADE = 0.2;

export class Golfer implements GolferActor {
  readonly object = new THREE.Group();
  /** Joints by name, for tests and close-ups. */
  readonly bones: Record<string, THREE.Object3D> = {};
  private readonly hole: Hole;
  private readonly notes: RigNotes;
  private readonly joints: THREE.Object3D[];
  /** Vector from the parent joint, in the address pose where all rotations are zero. */
  private readonly offset: THREE.Vector3[];
  private readonly rest: THREE.Vector3[];
  private readonly body: number[];
  private readonly clips = new Map<string, Clip>();
  private readonly size: number;
  private readonly club = new THREE.Group();
  private readonly heads = new Map<ClubId, THREE.Group>();
  private readonly clubParts: GLTF;
  private readonly clubMaterial: THREE.Material;
  private readonly materials: THREE.Material[] = [];
  private readonly shades: THREE.Mesh[] = [];
  private readonly fade = { value: 1 };
  /** 1 with both arms down, 0 with one raised. */
  private readonly hang = { value: 1 };
  private readonly owned: { dispose(): void }[] = [];

  // Joints by role: [lead, trail].
  private readonly ix: {
    pelvis: number;
    spine: number[];
    neck: number;
    head: number;
    tail: number;
    clavicle: number[];
    upper: number[];
    lower: number[];
    hand: number[];
    thigh: number[];
    calf: number[];
    foot: number[];
    toe: number[];
    upperTw: number[];
    thighTw: number[];
    lowerTw1: number[];
    lowerTw2: number[];
  };
  private readonly fingers: { i: number; side: number; relax: THREE.Quaternion; fist: THREE.Quaternion }[] =
    [];
  private readonly grip = LR.map(() => ({ at: new THREE.Vector3(), turn: new THREE.Quaternion() }));
  private readonly hinge = LR.map(() => new THREE.Vector3());
  private readonly knee = LR.map(() => new THREE.Vector3());
  private readonly twist: Record<
    string,
    { parent: THREE.Vector3; limb: THREE.Vector3; back: THREE.Quaternion }
  > = {};

  // The stroke.
  private _lefty = false;
  private at: V3 = [NaN, 0, 0];
  private aim = 0;
  private id: ClubId = 'dr';
  private type: ShotType = 'full';
  private a: Clip;
  private b: Clip;
  private share = 0;
  private readonly tilt = new THREE.Quaternion();
  private base = 0;
  private cos = 1;
  private sin = 0;
  /** Ball centre in the golfer's frame. */
  private readonly target = new THREE.Vector3();
  /** Ball centre and sole in the club's frame. */
  private readonly touch = new THREE.Vector3();
  private readonly sole = new THREE.Vector3();
  private readonly fix0 = new THREE.Vector3();
  private readonly fix2 = new THREE.Vector3();
  private crouch0 = 0;
  private crouch2 = 0;
  private short = 0;
  private readonly pull = new THREE.Vector3();
  /** Lead ankle after the swing. */
  private readonly planted = new THREE.Vector3();

  // Where we are in it.
  private state: 'address' | 'back' | 'follow' | 'lift' | 'down' | 'through' | 'hold' | 'lower' | 'stand' =
    'address';
  private k = 0;
  private t = 0;
  private from = 0;
  private power = 1;
  private end = 3;
  private hit: (() => void) | null = null;
  private mood: Mood | null = null;
  private next: Mood | null = null;
  private moodT = 0;
  private idle = 1;
  private clock = 0;

  private readonly pose: Pose;
  private readonly other: Pose;
  private readonly past: Pose;
  private pastT = 1;
  private pastLength = 1;
  /** The feet at address: world x and z of the ball of the foot, heading, and the step being taken. */
  private readonly feet = SIDES.map(() => ({
    x: 0,
    z: 0,
    yaw: 0,
    fromX: 0,
    fromZ: 0,
    fromYaw: 0,
    t: 1,
    wait: 0,
    high: 0,
    time: 0.2,
  }));
  private readonly gaze = new THREE.Quaternion();
  private readonly tail = { at: new THREE.Vector3(), v: new THREE.Vector3(), set: false };

  constructor(world: Pick<World, 'hole'>, parts: Parts) {
    this.hole = world.hole!;
    const scene = clone(parts.figure.scene);
    const root = scene.getObjectByName('golfer')!;
    const notes = (this.notes = root.userData as RigNotes);
    this.object.add(scene, this.club);
    this.joints = notes.joints.map((n) => root.getObjectByName(n)!);
    notes.joints.forEach((n, i) => (this.bones[n] = this.joints[i]!));
    this.rest = this.joints.map((j) => j.position.clone());
    this.offset = this.rest.map((p, i) =>
      notes.parents[i]! < 0 ? p.clone() : p.clone().sub(this.rest[notes.parents[i]!]!),
    );
    const at = (n: string): number => notes.joints.indexOf(n);
    const both = (n: string): number[] => LR.map((s) => at(`${n}_${s}`));
    const ix = (this.ix = {
      pelvis: at('pelvis'),
      spine: [at('spine_01'), at('spine_02'), at('spine_03')],
      neck: at('neck_01'),
      head: at('head'),
      tail: at('ponytail'),
      clavicle: both('clavicle'),
      upper: both('upperarm'),
      lower: both('lowerarm'),
      hand: both('hand'),
      thigh: both('thigh'),
      calf: both('calf'),
      foot: both('foot'),
      toe: both('ball'),
      upperTw: both('upperarm_tw'),
      thighTw: both('thigh_tw'),
      lowerTw1: both('lowerarm_tw1'),
      lowerTw2: both('lowerarm_tw2'),
    });
    this.size = notes.swings.iron.length / 0.94;
    LR.forEach((s, k) => {
      this.grip[k]!.at.fromArray(notes.grip[s].at);
      this.grip[k]!.turn.fromArray(notes.grip[s].turn);
      this.hinge[k]!.crossVectors(this.offset[ix.lower[k]!]!, this.offset[ix.hand[k]!]!).normalize();
      // Knees are bent at address: the kneecap shows which way.
      const leg = v0.addVectors(this.offset[ix.calf[k]!]!, this.offset[ix.foot[k]!]!).normalize();
      this.knee[k]!.copy(this.offset[ix.calf[k]!]!)
        .addScaledVector(leg, -leg.dot(this.offset[ix.calf[k]!]!))
        .normalize();
      for (const [n, limb] of [
        ['upperarm_tw', ix.lower[k]!],
        ['thigh_tw', ix.calf[k]!],
      ] as const) {
        const parent = new THREE.Vector3().fromArray(notes.twist[`${n}_${s}`]!);
        const l = this.offset[limb]!.clone().normalize();
        this.twist[`${n}_${s}`] = {
          parent,
          limb: l,
          back: new THREE.Quaternion().setFromUnitVectors(parent, l).invert(),
        };
      }
    });
    notes.joints.forEach((n, i) => {
      if (!/^(index|middle|ring|pinky|thumb)_/.test(n)) return;
      const q = (m: 'relax' | 'fist'): THREE.Quaternion =>
        new THREE.Quaternion().fromArray(notes.hands[m][n] ?? [0, 0, 0, 1]);
      this.fingers.push({ i, side: n.endsWith('_l') ? 0 : 1, relax: q('relax'), fist: q('fist') });
    });

    const tracks = parts.figure.animations[0]!.tracks.map((t) => t.name).filter(
      (n) => n.endsWith('.quaternion') && !n.startsWith('club'),
    );
    this.body = tracks.map((n) => at(n.split('.')[0]!));
    for (const c of parts.figure.animations)
      this.clips.set(c.name, this.bake(c, c.name in notes.swings ? RATE : HZ));
    this.pose = new Pose(this.body.length);
    this.other = new Pose(this.body.length);
    this.past = new Pose(this.body.length);
    this.a = this.b = this.clips.get('driver')!;

    scene.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      m.castShadow = m.receiveShadow = true;
      m.frustumCulled = false;
      m.material = this.dress(m.material as THREE.MeshStandardMaterial);
    });
    this.clubParts = parts.clubs;
    let steel: THREE.Material | null = null;
    parts.clubs.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) steel ??= m.material as THREE.Material;
    });
    this.clubMaterial = this.dress(steel as unknown as THREE.MeshStandardMaterial);
    this.footShade();
    this.setClub('dr', 'full');
    this.teeUp();
  }

  // ---- setting up

  /** Own copy of a material, joined to the world's light and able to dissolve near the camera. */
  private dress(source: THREE.MeshStandardMaterial): THREE.Material {
    const m = source.clone();
    m.envMapIntensity = source.envMapIntensity;
    // The near side must cast too, or the sun behind him shines through to the far lip and collar.
    m.shadowSide = THREE.DoubleSide;
    attach(m, {
      key: 'golfer',
      patch: (s) => {
        s.uniforms.uFade = this.fade;
        s.uniforms.uHang = this.hang;
        s.vertexShader = s.vertexShader.replace('#include <shadowmap_vertex>', SHADOW);
        s.fragmentShader = s.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform float uFade, uHang;')
          .replace('#include <normal_fragment_begin>', NORMAL)
          .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + BUMP)
          .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n' + CLOTH)
          .replace(
            '#include <clipping_planes_fragment>',
            '#include <clipping_planes_fragment>\nif (uFade < 1.0 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) >= uFade) discard;',
          );
      },
    });
    this.materials.push(m);
    this.owned.push(m);
    return m;
  }

  /** Soft dark patches that seat the shoes on the grass where the shadow map is too coarse. */
  private footShade(): void {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-PI / 2);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.MultiplyBlending,
      premultipliedAlpha: true,
      uniforms: { uFade: this.fade },
      vertexShader: `varying vec2 vAt; void main() { vAt = uv * 2.0 - 1.0; vec4 p = modelViewMatrix * vec4(position, 1.0);
        // The ground mesh is coarser than the height field: take the depth of a point nearer to the eye.
        float d = length(p.xyz); gl_Position = projectionMatrix * p; vec4 n = projectionMatrix * vec4(p.xyz * (1.0 - min((0.03 + 0.004 * d) / d, 0.3)), 1.0); gl_Position.z = n.z / n.w * gl_Position.w; }`,
      fragmentShader: `varying vec2 vAt; uniform float uFade; void main() { float r = dot(vAt, vAt); float k = smoothstep(1.0, 0.25, r); gl_FragColor = vec4(vec3(1.0 - 0.68 * k * uFade), 1.0); }`,
    });
    this.owned.push(geo, mat);
    for (const s of SIDES) {
      const m = new THREE.Mesh(geo, mat);
      m.scale.set(0.4, 1, 0.23);
      m.renderOrder = 2;
      this.shades[s] = m;
      this.object.add(m);
    }
  }

  /** Stand on the first tee until told otherwise. */
  private teeUp(): void {
    const j = this.hole.json;
    const tee = Object.values(j.tees)[0]!.at;
    const pin = j.pins[0]!;
    const to = j.path[0] ?? [pin[0], pin[1]];
    this.address([tee[0], this.hole.ground.height(tee[0], tee[1]), tee[1]], heading(tee, to), 'dr', 'full');
  }

  private bake(c: THREE.AnimationClip, rate: number): Clip {
    const n = this.body.length;
    const count = Math.round(c.duration * rate) + 1;
    const stride = n * 4 + 22;
    const data = new Float32Array(count * stride);
    const sweep = new Float32Array(count);
    const find = (name: string) =>
      c.tracks
        .find((t) => t.name === name)!
        .InterpolantFactoryMethodLinear(new Float32Array(name.endsWith('position') ? 3 : 4));
    const turns = this.body
      .map((i) => c.tracks.find((t) => t.name === `${this.notes.joints[i]}.quaternion`)!)
      .map((t) => t.InterpolantFactoryMethodLinear(new Float32Array(4)));
    const hips = find('pelvis.position');
    const club = find('club.quaternion');
    const butt = find('club.position');
    const { pelvis, thigh, calf, foot, toe } = this.ix;
    const q = this.notes.joints.map(() => new THREE.Quaternion());
    for (let k = 0; k < count; k++) {
      const t = min(k / rate, c.duration);
      const o = k * stride;
      turns.forEach((f, j) => {
        const r = f.evaluate(t) as Float32Array;
        data.set(r, o + j * 4);
        q[this.body[j]!]!.fromArray(r);
      });
      data.set(club.evaluate(t) as Float32Array, o + n * 4);
      data.set(hips.evaluate(t) as Float32Array, o + n * 4 + 4);
      data.set(butt.evaluate(t) as Float32Array, o + n * 4 + 7);
      for (const s of SIDES) {
        // Feet follow from the leg bones; kept as places so that blending cannot make them slide.
        v0.fromArray(data, o + n * 4 + 4);
        v0.add(v1.copy(this.offset[thigh[s]!]!).applyQuaternion(q[pelvis]!));
        v0.add(v1.copy(this.offset[calf[s]!]!).applyQuaternion(q[thigh[s]!]!));
        v0.add(v1.copy(this.offset[foot[s]!]!).applyQuaternion(q[calf[s]!]!));
        v0.toArray(data, o + n * 4 + 10 + s * 6);
        v0.add(v1.copy(this.offset[toe[s]!]!).applyQuaternion(q[foot[s]!]!));
        v0.toArray(data, o + n * 4 + 13 + s * 6);
      }
      v2.copy(UP).applyQuaternion(q0.fromArray(data, o + n * 4));
      if (k) sweep[k] = sweep[k - 1]! + v2.angleTo(v3);
      v3.copy(v2);
    }
    return { rate, count, data, sweep };
  }

  private sample(c: Clip, t: number, p: Pose): Pose {
    const n = this.body.length;
    const stride = n * 4 + 22;
    const x = clamp(t * c.rate, 0, c.count - 1);
    const i = min(Math.floor(x), c.count - 2);
    const f = x - i;
    const d = c.data;
    const o = i * stride;
    for (let j = 0; j <= n; j++) {
      q0.fromArray(d, o + j * 4);
      q1.fromArray(d, o + stride + j * 4);
      nlerp(j < n ? p.turn[j]! : p.club, q0, q1, f);
    }
    const place = (v: THREE.Vector3, k: number): void => {
      v.set(
        mix(d[o + k]!, d[o + stride + k]!, f),
        mix(d[o + k + 1]!, d[o + stride + k + 1]!, f),
        mix(d[o + k + 2]!, d[o + stride + k + 2]!, f),
      );
    };
    place(p.pelvis, n * 4 + 4);
    place(p.butt, n * 4 + 7);
    for (const s of SIDES) {
      place(p.ankle[s], n * 4 + 10 + s * 6);
      place(p.ball[s], n * 4 + 13 + s * 6);
    }
    return p;
  }

  private setClub(id: ClubId, type: ShotType): void {
    this.id = id;
    this.type = type;
    const [length, head] = CLUB[id];
    const pick = (a: string, b = a, s = 0): void => {
      this.a = this.clips.get(a)!;
      this.b = this.clips.get(b)!;
      this.share = s;
    };
    if (type === 'putt' || id === 'pt') pick('putt');
    else if (type === 'chip') pick('chip');
    else if (type === 'pitch' || type === 'flop' || type === 'splash') pick('pitch');
    else if (length > 0.94) pick('iron', 'driver', (length - 0.94) / (1.143 - 0.94));
    else pick('iron', 'wedge', min((0.94 - length) / 0.045, 1));
    const h = HEADS[head];
    const L = length * this.size;
    const l = h.lie * RAD;
    // The head's own axes (toe along the ground, up) seen in the club's frame.
    this.sole.set(h.toe * sin(l), -L - h.toe * cos(l), 0);
    this.touch.set(h.toe * sin(l) + h.up * cos(l), -L - h.toe * cos(l) + h.up * sin(l), -h.front);
    for (const g of this.heads.values()) g.visible = false;
    let g = this.heads.get(id);
    if (!g) {
      g = new THREE.Group();
      // In a holder of its own: packing gave the meshes offsets and scales that must stay.
      const add = (n: string): THREE.Object3D => {
        const m = (this.clubParts.scene.getObjectByName(n) as THREE.Mesh).clone();
        m.material = this.clubMaterial;
        m.castShadow = m.receiveShadow = true;
        const holder = new THREE.Group().add(m);
        g!.add(holder);
        return holder;
      };
      add(head === 'putter' ? 'grip-putter' : 'grip');
      add(
        head === 'driver' || head === 'wood' || head === 'hybrid' ? 'shaft-graphite' : 'shaft-steel',
      ).scale.y = L - 0.055;
      add(head).position.y = -L;
      this.heads.set(id, g);
      this.club.add(g);
    }
    g.visible = true;
  }

  /** Height of what one can stand on. The survey ends at the surface of a river: whoever plays from its edge has his shoes in it. */
  private floor(x: number, z: number, wade = WADE): number {
    const d = deckHeight(x, z);
    const { ground, light } = this.hole;
    const g = ground.height(x, z) - (wade * this.hole.plane(light[2]!, x, z)) / 255;
    return d > g ? d : g;
  }

  /** The same in the golfer's frame. */
  private under(x: number, z: number): number {
    const m = this._lefty ? -x : x;
    const p = this.object.position;
    return this.floor(p.x + m * this.cos + z * this.sin, p.z - m * this.sin + z * this.cos) - this.base;
  }

  /** Stand so that this club, held as the clip holds it, sits behind the ball. */
  private settle(): void {
    const { at, pose, object } = this;
    const turn = -this.aim * RAD;
    this.cos = cos(turn);
    this.sin = sin(turn);
    object.rotation.set(0, turn, 0);
    object.scale.set(this._lefty ? -1 : 1, 1, 1);
    const ground = this.floor(at[0], at[2], 0);
    const lift = this.hole.surfaceAt(at[0], at[2]) === Surface.tee ? PEG : 0;
    this.tilt.identity();
    this.fix0.set(0, 0, 0);
    this.fix2.set(0, 0, 0);
    this.crouch0 = this.crouch2 = 0;
    this.swing(4, pose);
    this.planted.copy(pose.ankle[0]);
    this.swing(0, pose);
    const gap = HEADS[CLUB[this.id][1]].gap;
    for (let i = 0; i < 4; i++) {
      // Ball centre as the clip has it, then the root that brings it to the real ball.
      this.onBall(pose, v0);
      const x = this._lefty ? -v0.x : v0.x;
      const z = v0.z - gap;
      object.position.set(at[0] - (x * this.cos + z * this.sin), 0, at[2] - (-x * this.sin + z * this.cos));
      this.target.set(v0.x, 0, z);
      // The plane through both feet and the ball.
      this.base = 0;
      const [l, r] = [pose.ball[0], pose.ball[1]];
      const hl = this.under(l.x, l.z);
      const hr = this.under(r.x, r.z);
      const hb = ground;
      const [ax, az, bx, bz] = [r.x - l.x, r.z - l.z, v0.x - l.x, z - l.z];
      const det = ax * bz - az * bx;
      const gx = ((hr - hl) * bz - (hb - hl) * az) / det;
      const gz = ((hb - hl) * ax - (hr - hl) * bx) / det;
      this.base = hl - gx * l.x - gz * l.z;
      const s = Math.hypot(gx, gz);
      const k = s > 1e-5 ? Math.tan(min(Math.atan(s), 9 * RAD)) / s : 0;
      this.tilt.setFromUnitVectors(UP, v1.set(-gx * k, 1, -gz * k).normalize());
    }
    object.position.y = this.base;
    this.target.y = ground - this.base + BALL + lift;
    object.updateMatrix();
    // What is still missing at address and at impact: moved into the club, and into the knees if arms run short.
    this.swing(0, pose);
    this.place(pose, this.sole, v0);
    this.fix0.y = this.under(v0.x, v0.z) - v0.y + (this.id === 'dr' ? 0.004 : 0.001);
    this.swing(2, pose);
    this.onBall(pose, v0);
    this.fix2.subVectors(this.target, v0);
    for (let i = 0; i < 3; i++) {
      for (const u of [0, 2] as const) {
        this.swing(u, pose);
        this.solve(pose, 0);
        if (u) this.crouch2 = min(this.crouch2 + this.short * 1.15, 0.11);
        else this.crouch0 = min(this.crouch0 + this.short * 1.15, 0.11);
      }
    }
  }

  /** A point of the club's frame in the golfer's, slope included. */
  private place(p: Pose, local: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    q0.copy(ONE).slerp(this.tilt, p.lean);
    return out.copy(local).applyQuaternion(p.club).add(p.butt).applyQuaternion(q0).add(p.fix);
  }

  private onBall(p: Pose, out: THREE.Vector3): THREE.Vector3 {
    const open = PLAY[this.type].open * RAD;
    v1.copy(this.touch).applyAxisAngle(UP, open);
    // An open face turns round the middle of the head, not the shaft.
    v1.x = this.touch.x;
    v1.z = this.touch.z;
    return this.place(p, v1, out);
  }

  // ---- the stroke by phase: 0 address, 1 top, 2 impact, 3 finish, 4 club lowered

  private swing(u: number, p: Pose): Pose {
    this.sample(this.a, u, p);
    if (this.share > 0) p.blend(p, this.sample(this.b, u, this.other), this.share);
    p.hold = 1;
    p.fist = 0;
    p.hang = 0;
    p.lean = 1 - 0.8 * smooth(2.05, 3, u);
    const w0 = 1 - smooth(0, 0.6, u);
    const w2 = smooth(1.3, 1.92, u) * (1 - smooth(2.02, 2.5, u));
    p.fix.copy(this.fix0).multiplyScalar(w0).addScaledVector(this.fix2, w2);
    p.crouch = this.crouch0 * w0 + this.crouch2 * w2;
    return p;
  }

  private sweep(u: number): number {
    const at = (c: Clip): number => {
      const x = clamp(u * c.rate, 0, c.count - 1.001);
      const i = Math.floor(x);
      return mix(c.sweep[i]!, c.sweep[i + 1]!, x - i);
    };
    return mix(at(this.a), at(this.b), this.share);
  }

  /** Phase between lo and hi where the shaft has swept s. */
  private phase(s: number, lo: number, hi: number): number {
    for (let i = 0; i < 18; i++) {
      const m = (lo + hi) / 2;
      if (this.sweep(m) < s) lo = m;
      else hi = m;
    }
    return (lo + hi) / 2;
  }

  /** Upright beside the finish of the swing, club in the lead hand. */
  private standing(p: Pose): Pose {
    const mood = this.mood;
    const c = this.clips.get(mood ?? 'good')!;
    const t = mood ? this.moodT : 0;
    this.sample(c, t, p);
    // The lead foot stays where the swing left it; the other steps up to it.
    v1.subVectors(this.planted, p.ankle[0]).setY(0);
    for (const v of [p.pelvis, p.butt, ...p.ankle, ...p.ball]) v.add(v1);
    p.hold = 0;
    p.fist = mood ? table(this.notes.fist[mood], t) : 0;
    p.lean = 0.12;
    p.crouch = 0;
    p.fix.set(0, 0, 0);
    p.hang = 1;
    return p;
  }

  // ---- what the game calls

  get lefty(): boolean {
    return this._lefty;
  }

  set lefty(v: boolean) {
    if (v === this._lefty) return;
    this._lefty = v;
    this.settle();
  }

  address(ball: V3, aimDeg: number, club: ClubId, type: ShotType): void {
    const far = !(Math.hypot(ball[0] - this.at[0], ball[2] - this.at[2]) <= 0.05);
    const same = club === this.id && type === this.type;
    if (!far && same && aimDeg === this.aim && this.state === 'address') return;
    // A new club or the end of a stroke is a movement; a new place is a cut.
    if (!far && !(same && this.state === 'address')) this.keep(0.35);
    else if (far) this.pastT = 1;
    this.at = [ball[0], ball[1], ball[2]];
    this.aim = aimDeg;
    if (!same) this.setClub(club, type);
    const { position, rotation } = this.object;
    const from = position.clone();
    const turned = rotation.y;
    this.settle();
    if (this.pastT < 1) this.carry(from, turned);
    if (far) {
      this.feet.forEach((f) => (f.yaw = NaN));
      this.gaze.identity();
      this.tail.set = false;
      this.swing(0, this.pose);
    }
    if (this.state !== 'address') {
      this.idle = far ? 1 : 0;
      this.clock = 0;
    }
    this.state = 'address';
    this.k = 0;
    this.hit = null;
    this.mood = this.next = null;
  }

  backswing(k: number): void {
    if (this.state !== 'address' && this.state !== 'back' && this.state !== 'follow') return;
    // The thumb has turned round once more: up again from where the club is.
    if (this.state === 'follow') this.keep(0.12);
    this.state = 'back';
    this.k = clamp(k);
  }

  downswing(x: number): void {
    if (this.state === 'back') {
      this.from = this.turnAt();
      // The hands start down before the club does.
      this.keep(0.09);
      this.state = 'follow';
    }
    if (this.state === 'follow') this.t = clamp(x);
  }

  strike(power: number, onImpact: () => void): void {
    if (this.hit) return;
    if (this.state === 'follow') {
      this.hit = onImpact;
      this.power = clamp(power, 0.05, 1);
      this.finish();
      // The thumb is at the ball: so is the club, in the next picture.
      this.pastT = 1;
      this.state = 'down';
      this.t = Infinity;
      return;
    }
    if (this.state !== 'back' && this.state !== 'address') {
      this.state = 'address';
      this.k = 0;
    }
    this.hit = onImpact;
    this.power = clamp(power, 0.05, 1);
    this.t = 0;
    this.from = this.k;
    // Too little backswing for the blow asked for: take the rest of it first.
    if (this.power - this.k > 0.12) this.state = 'lift';
    else this.drop();
  }

  /** From wherever the club is, start down. */
  private drop(): void {
    const play = PLAY[this.type];
    this.keep(play.down * (0.3 + 0.3 * (1 - this.k * play.top)));
    this.from = this.turnAt();
    this.state = 'down';
    this.t = 0;
    this.finish();
  }

  /** The point of the downswing that is as far from the ball as the backswing got. */
  private turnAt(): number {
    const top = this.sweep(1);
    const whole = this.sweep(2) - top;
    const left = min((this.sweep(this.k * PLAY[this.type].top) / top) * whole, whole);
    return this.phase(top + whole - left, 1, 2);
  }

  /** How far through a swing of this power goes. */
  private finish(): void {
    const play = PLAY[this.type];
    const full = 0.35 + 0.65 * smooth(0.1, 0.9, this.power);
    this.end = this.power > 0.86 ? play.ends : 2 + (play.ends - 2) * full * 0.86;
  }

  cancel(): void {
    if (this.state !== 'back' && this.state !== 'follow' && this.state !== 'lift') return;
    this.keep(0.45);
    this.state = 'address';
    this.k = 0;
    this.hit = null;
  }

  react(mood: 'watch' | 'good' | 'bad' | 'holed'): void {
    const next = mood === 'watch' ? null : mood;
    if (this.state === 'down' || this.state === 'lift' || this.state === 'through') {
      this.next = next;
      return;
    }
    if (
      this.state === 'back' ||
      this.state === 'follow' ||
      (!next && (this.state === 'hold' || this.state === 'lower'))
    )
      return;
    if (this.state !== 'stand') this.rise(0.75, next);
    else if (next && !this.mood) this.feel(next, 0);
  }

  setVisible(v: boolean): void {
    this.object.visible = v;
  }

  private feel(mood: Mood | null, wait: number): void {
    this.mood = mood;
    this.moodT = -wait;
  }

  /** Let go with the trail hand and stand up to watch. */
  private rise(seconds: number, mood: Mood | null): void {
    this.keep(seconds);
    this.state = 'stand';
    this.feel(mood, seconds * 0.45);
  }

  /** Remember the present pose and leave it gradually. */
  private keep(seconds: number): void {
    this.past.blend(this.pose, this.pose, 0);
    this.pastT = 0;
    this.pastLength = max(seconds, 0.01);
  }

  /** He now stands elsewhere: rewrite the remembered pose so that it stays where it was in the world. */
  private carry(from: THREE.Vector3, turn: number): void {
    const { past, object } = this;
    const flip = this._lefty ? -1 : 1;
    const q = q0.setFromAxisAngle(UP, (turn - object.rotation.y) * flip);
    const dx = from.x - object.position.x;
    const dz = from.z - object.position.z;
    const d = v0.set(
      (dx * this.cos - dz * this.sin) * flip,
      from.y - object.position.y,
      dx * this.sin + dz * this.cos,
    );
    for (const v of [past.pelvis, past.butt, ...past.ankle, ...past.ball]) v.applyQuaternion(q).add(d);
    past.fix.applyQuaternion(q);
    past.club.premultiply(q);
    for (const t of past.turn) t.premultiply(q);
  }

  // ---- every frame

  update(dt: number, w: World): void {
    dt = min(dt, 0.25);
    const met = this.advance(dt);
    if (this.object.visible) {
      this.compose();
      this.shuffle(dt);
      this.watch(dt, w);
      this.solve(this.pose, dt);
      this.near(w.camera.position);
    }
    if (met) {
      const f = this.hit;
      this.hit = null;
      f?.();
    }
  }

  /** Move the state machine on. True in the update that brings the club to the ball. */
  private advance(dt: number): boolean {
    const play = PLAY[this.type];
    this.clock += dt;
    this.pastT = min(this.pastT + dt / this.pastLength, 1);
    this.idle = this.state === 'address' ? min(this.idle + dt / 1.2, 1) : this.idle * Math.exp(-dt * 14);
    if (this.state !== 'follow') this.t += dt;
    switch (this.state) {
      case 'lift': {
        const time = 0.22 + 0.5 * (this.power - this.from);
        this.k = mix(this.from, this.power, smooth(0, 1, this.t / time));
        if (this.t >= time) this.drop();
        break;
      }
      case 'down':
        // The frame of contact is always shown, however long the frames are.
        if (this.t < this.downTime()) break;
        this.t = 0;
        this.state = 'through';
        return true;
      case 'through':
        if (this.t >= play.through) {
          this.state = 'hold';
          this.t = 0;
        }
        break;
      case 'hold':
        if (this.t > (this.type === 'putt' ? 0.7 : this.end > 2.9 ? 1.1 : 0.8)) {
          this.t = 0;
          if (this.end > 2.9 && this.type === 'full') this.state = 'lower';
          else this.rise(1.0, this.next);
        } else if (this.next && this.t > 0.35) this.rise(0.8, this.next);
        break;
      case 'lower':
        if (this.t >= 0.85) this.rise(0.8, this.next);
        break;
      case 'stand':
        if (this.mood) {
          this.moodT += dt;
          if (this.moodT > (this.clips.get(this.mood)!.count - 1) / HZ) this.mood = null;
        }
        break;
    }
    return false;
  }

  /** Shorter arcs take a little less time, and a hard swing is a quicker one. */
  private downTime(): number {
    const f = (this.sweep(this.from) - this.sweep(1)) / (this.sweep(2) - this.sweep(1));
    return PLAY[this.type].down * mix(1, sqrt(max(1 - f, 0.05)), 0.4) * (1.12 - 0.12 * this.power);
  }

  private compose(): void {
    const { pose } = this;
    const play = PLAY[this.type];
    switch (this.state) {
      case 'address':
        this.swing(0, pose);
        break;
      case 'back':
      case 'lift':
        this.swing(this.k * play.top, pose);
        break;
      case 'follow':
      case 'down': {
        const led = this.state === 'follow';
        const x = clamp(led ? this.t : this.t / this.downTime());
        const s0 = this.sweep(this.from);
        const s2 = this.sweep(2);
        // A thumb gathers speed by itself: the club only has to lag a little behind it.
        const f = led ? 0.45 * x + 0.55 * x * x : this.type === 'putt' ? x ** 1.6 : 0.05 * x + 0.95 * x * x;
        this.swing(this.phase(mix(s0, s2, f), this.from, 2), pose);
        break;
      }
      case 'through': {
        const y = clamp(this.t / play.through);
        const s2 = this.sweep(2);
        this.swing(
          this.t === 0 ? 2 : this.phase(mix(s2, this.sweep(this.end), 1 - (1 - y) ** play.ease), 2, this.end),
          pose,
        );
        break;
      }
      case 'hold':
        this.swing(this.end + 0.04 * smooth(0, 1.2, this.t) * (this.end > 2.9 ? 1 : 0), pose);
        break;
      case 'lower':
        this.swing(mix(this.end + 0.04, 4, smooth(0, 1, this.t / 0.85)), pose);
        break;
      case 'stand':
        this.standing(pose);
        break;
    }
    if (this.pastT < 1) {
      const step =
        this.state === 'address' || this.state === 'stand' || this.state === 'back' || this.state === 'lift';
      if (step)
        for (const s of SIDES) (this.past.ankle[s].copy(pose.ankle[s]), this.past.ball[s].copy(pose.ball[s]));
      pose.blend(this.past, pose, smooth(0, 1, this.pastT));
    }
    if (this.idle > 0.002) this.settleIn(pose);
  }

  /** Over the ball: a little sway, a waggle now and then. The feet and, but for the waggle, the club stay put. */
  private settleIn(p: Pose): void {
    const t = this.clock;
    const w = this.idle;
    p.pelvis.z += w * (0.006 * sin(t * 0.83) + 0.003 * sin(t * 1.9 + 1));
    p.pelvis.x += w * 0.003 * sin(t * 0.61 + 2);
    if (this.type === 'putt') return;
    const m = t % 11;
    const a = w * (0.13 * bump(m, 5.6, 6.6) + 0.1 * bump(m, 6.5, 7.4));
    if (a < 1e-4) return;
    // Waggle: the head swings back from the ball about the hands.
    v0.copy(this.grip[0]!.at).applyQuaternion(p.club).add(p.butt);
    q0.setFromAxisAngle(X, -a);
    p.butt.sub(v0).applyQuaternion(q0).add(v0);
    p.club.premultiply(q0);
  }

  /** When aim or club change over the ball the body goes along at once and the feet follow in small steps. */
  private shuffle(dt: number): void {
    const p = this.pose;
    const o = this.object.position;
    const flip = this._lefty ? -1 : 1;
    const moving = this.state === 'back' || this.state === 'lift';
    for (const s of SIDES) {
      const f = this.feet[s]!;
      const c = p.ball[s];
      const x = o.x + c.x * flip * this.cos + c.z * this.sin;
      const z = o.z - c.x * flip * this.sin + c.z * this.cos;
      const turn = ((this.aim - f.yaw + 540) % 360) - 180;
      const off = Math.hypot(x - f.x, z - f.z) + abs(turn) * RAD * 0.2;
      if ((this.state !== 'address' && this.state !== 'stand' && !moving) || !(off < 0.7)) {
        f.x = x;
        f.z = z;
        f.yaw = this.aim;
        f.t = 1;
        f.wait = 0;
        continue;
      }
      if (f.t >= 1) {
        f.wait = off > 0.003 ? f.wait + dt : 0;
        if (moving) {
          // No time left for steps.
          const k = 1 - Math.exp(-dt * 12);
          f.x += (x - f.x) * k;
          f.z += (z - f.z) * k;
          f.yaw += turn * k;
        } else if ((off > 0.05 || f.wait > 0.3) && this.feet[1 - s]!.t > 0.85) {
          f.t = 0;
          f.wait = 0;
          f.fromX = f.x;
          f.fromZ = f.z;
          f.fromYaw = f.yaw;
          f.high = clamp(off * 0.45, 0.008, 0.045);
          f.time = 0.18 + min(off, 0.5) * 0.6;
        }
      }
      let lift = 0;
      if (f.t < 1) {
        f.t = min(f.t + dt / f.time, 1);
        const k = smooth(0, 1, f.t);
        f.x = mix(f.fromX, x, k);
        f.z = mix(f.fromZ, z, k);
        f.yaw = f.fromYaw + (((this.aim - f.fromYaw + 540) % 360) - 180) * k;
        lift = f.high * 4 * f.t * (1 - f.t);
      }
      const late = (((this.aim - f.yaw + 540) % 360) - 180) * RAD * flip;
      const dx = f.x - o.x;
      const dz = f.z - o.z;
      if (abs(late) < 1e-5 && lift === 0 && Math.hypot(f.x - x, f.z - z) < 1e-5) continue;
      q0.setFromAxisAngle(UP, late);
      p.ankle[s].sub(c).applyQuaternion(q0);
      c.set((dx * this.cos - dz * this.sin) * flip, c.y + lift, dx * this.sin + dz * this.cos);
      p.ankle[s].add(c);
      for (const j of [this.ix.foot[s]!, this.ix.toe[s]!]) p.turn[this.body.indexOf(j)]!.premultiply(q0);
    }
  }

  /** Where the eyes go: the ball, a glance at the target, the ball in flight. */
  private watch(dt: number, w: World): void {
    const head = this.joints[this.ix.head]!;
    let want = 0;
    q3.identity();
    if (this.state === 'address') {
      const m = this.clock % 11;
      const glance = this.type === 'putt' ? bump(m, 2, 4.6) : bump(m, 2, 4.2);
      want = glance * this.idle;
      // Turn along the neck: the eyes run out along the target line.
      if (want > 0.001)
        q3.setFromAxisAngle(
          v0.copy(this.rest[this.ix.head]!).sub(this.rest[this.ix.neck]!).normalize(),
          62 * RAD * smooth(0, 0.7, want),
        );
    } else if (this.state === 'stand' || this.state === 'hold' || this.state === 'lower') {
      const f = w.focus;
      const p = this.object.position;
      const dx = f.x - p.x;
      const dz = f.z - p.z;
      if (dx * dx + dz * dz > 9) {
        const x = dx * this.cos - dz * this.sin;
        v0.set(this._lefty ? -x : x, f.y - this.base, dx * this.sin + dz * this.cos)
          .sub(head.position)
          .normalize();
        v1.fromArray(this.notes.face).applyQuaternion(this.pose.turn[this.body.indexOf(this.ix.head)]!);
        q3.setFromUnitVectors(v1, v0);
        const a = 2 * Math.acos(min(abs(q3.w), 1));
        const limit = 32 * RAD * (this.mood ? 0.35 : 1);
        if (a > limit) q3.copy(q0.identity().slerp(q3, limit / a));
      }
    }
    this.gaze.slerp(q3, 1 - Math.exp(-dt * (this.state === 'address' ? 9 : 4)));
  }

  private set(i: number, parent: number): void {
    const p = this.joints[parent]!;
    this.joints[i]!.position.copy(this.offset[i]!).applyQuaternion(p.quaternion).add(p.position);
  }

  /** Fit the pose to ground, club and ball and write it to the skeleton. */
  private solve(p: Pose, dt: number): void {
    const { joints: J, ix, offset } = this;
    const lean = q3.copy(ONE).slerp(this.tilt, p.lean);
    for (let k = 0; k < this.body.length; k++)
      J[this.body[k]!]!.quaternion.multiplyQuaternions(lean, p.turn[k]!);
    const hips = J[ix.pelvis]!;
    hips.position.copy(p.pelvis).applyQuaternion(lean);
    hips.position.y -= p.crouch;
    if (J[0] !== hips && this.notes.joints[0] === 'Root') J[0]!.quaternion.copy(hips.quaternion);

    // Feet: each stands on its own patch of ground, turned to its slope about the ball of the foot.
    const ankles = [v3, v4];
    for (const s of SIDES) {
      const c = p.ball[s];
      const y = this.under(c.x, c.z);
      v0.set(1, 0, 0).applyQuaternion(p.turn[this.body.indexOf(ix.foot[s]!)]!).setY(0).normalize();
      const slope = (x: number, z: number, d: number): number =>
        (this.under(c.x + x * d, c.z + z * d) - this.under(c.x - x * d, c.z - z * d)) / (2 * d);
      const a = slope(v0.x, v0.z, 0.09);
      const b = slope(-v0.z, v0.x, 0.05);
      v1.set(-(a * v0.x - b * v0.z), 1, -(a * v0.z + b * v0.x)).normalize();
      q0.setFromUnitVectors(UP, v1);
      J[ix.foot[s]!]!.quaternion.multiplyQuaternions(q0, p.turn[this.body.indexOf(ix.foot[s]!)]!);
      J[ix.toe[s]!]!.quaternion.multiplyQuaternions(q0, p.turn[this.body.indexOf(ix.toe[s]!)]!);
      ankles[s]!.copy(p.ankle[s])
        .sub(v2.set(c.x, 0, c.z))
        .applyQuaternion(q0)
        .add(v2.set(c.x, y, c.z));
      const shade = this.shades[s]!;
      // Leaning away from the sun it closes the gap that the shadow map leaves at the sole.
      const sun = shared.uSunDir.value;
      const dx = -0.045 * v0.x - 0.045 * (sun.x * this.cos - sun.z * this.sin) * (this._lefty ? -1 : 1);
      const dz = -0.045 * v0.z - 0.045 * (sun.x * this.sin + sun.z * this.cos);
      shade.position.set(c.x + dx, this.under(c.x + dx, c.z + dz) + 0.004, c.z + dz);
      shade.quaternion.multiplyQuaternions(q0, q1.setFromAxisAngle(UP, Math.atan2(-v0.z, v0.x)));
    }
    // Come down until both legs reach.
    for (let i = 0; i < 3; i++) {
      let far = 0;
      for (const s of SIDES) {
        this.set(ix.thigh[s]!, ix.pelvis);
        far = max(
          far,
          J[ix.thigh[s]!]!.position.distanceTo(ankles[s]!) -
            (offset[ix.calf[s]!]!.length() + offset[ix.foot[s]!]!.length()) * 0.9985,
        );
      }
      if (far <= 0) break;
      hips.position.y -= far * 1.02;
    }
    for (const s of SIDES) {
      const [t, c, f] = [ix.thigh[s]!, ix.calf[s]!, ix.foot[s]!];
      this.set(t, ix.pelvis);
      this.limb(t, c, f, ankles[s]!, v0.copy(this.knee[s]!).applyQuaternion(J[t]!.quaternion));
      this.set(ix.toe[s]!, f);
      this.swingOnly('thigh_tw', s, ix.pelvis, t, ix.thighTw[s]!);
    }

    // Trunk and head, breathing.
    const breath = sin(this.clock * 1.55) * (this.state === 'down' || this.state === 'through' ? 0 : 1);
    ix.spine.forEach((j, k) => this.set(j, k ? ix.spine[k - 1]! : ix.pelvis));
    const chest = ix.spine[2]!;
    J[chest]!.quaternion.multiply(q0.setFromAxisAngle(v0.set(0, 0, 1), breath * 0.006));
    this.set(ix.neck, chest);
    J[ix.neck]!.quaternion.premultiply(q0.copy(ONE).slerp(this.gaze, 0.45));
    this.set(ix.head, ix.neck);
    J[ix.head]!.quaternion.premultiply(this.gaze);

    // The club.
    const club = this.club;
    club.quaternion.multiplyQuaternions(lean, p.club);
    club.position.copy(p.butt).applyQuaternion(lean).add(p.fix);
    this.clear(p);

    this.arms(p, breath);
    // On the way from one stroke to the next address the club may stray out of reach.
    for (let i = 0; i < 3 && this.pastT < 1 && this.short > 0.001; i++) {
      club.position.addScaledVector(this.pull, this.short * 1.1);
      for (const s of SIDES)
        J[ix.clavicle[s]!]!.quaternion.multiplyQuaternions(
          q3.copy(ONE).slerp(this.tilt, p.lean),
          p.turn[this.body.indexOf(ix.clavicle[s]!)]!,
        );
      this.arms(p, breath);
    }
    if (ix.tail >= 0) this.swingTail(dt);
    const open = PLAY[this.type].open * RAD;
    const g = this.heads.get(this.id)!;
    g.rotation.y = open;
    // Turn about the middle of the face, so that opening it does not move it off the ball.
    g.position.set(
      this.touch.x * (1 - cos(open)) - this.touch.z * sin(open),
      0,
      this.touch.x * sin(open) + this.touch.z * (1 - cos(open)),
    );
  }

  /** Both hands to the club, fingers round it. Leaves in `short` and `pull` what an arm lacks. */
  private arms(p: Pose, breath: number): void {
    const { joints: J, ix, offset, club } = this;
    const chest = ix.spine[2]!;
    this.short = 0;
    for (const s of SIDES) {
      const [cl, u, l, h] = [ix.clavicle[s]!, ix.upper[s]!, ix.lower[s]!, ix.hand[s]!];
      if (breath) J[cl]!.quaternion.premultiply(q0.setFromAxisAngle(X, breath * 0.007 * (s ? -1 : 1)));
      this.set(cl, chest);
      this.set(u, cl);
      this.set(l, u);
      this.set(h, l);
      const g = this.grip[s]!;
      const goal = v3.copy(g.at).applyQuaternion(club.quaternion).add(club.position);
      const turn = q1.multiplyQuaternions(club.quaternion, g.turn);
      const on = s ? p.hold : 1;
      if (on < 1) {
        goal.lerp(J[h]!.position, 1 - on);
        turn.slerp(J[h]!.quaternion, 1 - on);
      }
      // The shoulder gives a few centimetres before an arm is called too short.
      const L = offset[l]!.length() + offset[h]!.length();
      const over = goal.distanceTo(J[u]!.position) - L * 0.995;
      if (over > 0) {
        v0.subVectors(J[u]!.position, J[cl]!.position).normalize();
        v1.subVectors(goal, J[u]!.position)
          .normalize()
          .multiplyScalar(min(over, 0.04) * 1.3)
          .add(J[u]!.position)
          .sub(J[cl]!.position)
          .normalize();
        J[cl]!.quaternion.premultiply(q0.setFromUnitVectors(v0, v1));
        this.set(u, cl);
        const lack = goal.distanceTo(J[u]!.position) - L * 0.9985;
        if (lack > this.short) {
          this.short = lack;
          this.pull.subVectors(J[u]!.position, goal).normalize();
        }
      }
      // The elbow keeps the side of the arm's line that the clip has it on.
      v0.subVectors(goal, J[u]!.position).cross(v1.copy(this.hinge[s]!).applyQuaternion(J[u]!.quaternion));
      J[h]!.quaternion.copy(turn);
      this.limb(u, l, h, goal, v0);
      this.swingOnly('upperarm_tw', s, cl, u, ix.upperTw[s]!);
      this.forearm(l, h, ix.lowerTw1[s]!, ix.lowerTw2[s]!);
    }
    const low = (s: number): number => J[ix.upper[s]!]!.position.y - J[ix.hand[s]!]!.position.y;
    this.hang.value = smooth(0.15, 0.38, min(low(0), low(1)));
    for (const f of this.fingers) {
      const h = J[ix.hand[f.side]!]!;
      const b = J[f.i]!;
      b.quaternion.copy(h.quaternion);
      if (f.side && p.hold < 1) {
        q0.copy(f.relax).slerp(f.fist, p.fist);
        b.quaternion.multiply(q1.copy(q0).slerp(ONE, smooth(0.4, 1, p.hold)));
      }
      this.set(f.i, this.notes.parents[f.i]!);
    }
  }

  /** Bend a limb so that its end lands on `goal` (pulled in if out of reach), turning the bones as little as needed. */
  private limb(a: number, b: number, c: number, goal: THREE.Vector3, pole: THREE.Vector3): void {
    const J = this.joints;
    const [A, B, C] = [J[a]!, J[b]!, J[c]!];
    const l1 = this.offset[b]!.length();
    const l2 = this.offset[c]!.length();
    bend(v1, A.position, goal, l1, l2, pole);
    v2.copy(this.offset[b]!).applyQuaternion(A.quaternion).normalize();
    A.quaternion.premultiply(q0.setFromUnitVectors(v2, v5.subVectors(v1, A.position).normalize()));
    B.position.copy(v1);
    v2.copy(this.offset[c]!).applyQuaternion(B.quaternion).normalize();
    B.quaternion.premultiply(q0.setFromUnitVectors(v2, v5.subVectors(goal, v1).normalize()));
    C.position.copy(goal);
  }

  /** Helper joint that follows the direction of a limb but not its twist, so that the shoulder does not wring. */
  private swingOnly(name: string, s: number, parent: number, limb: number, out: number): void {
    const t = this.twist[`${name}_${LR[s]!}`]!;
    const J = this.joints;
    v1.copy(t.parent).applyQuaternion(J[parent]!.quaternion);
    v2.copy(t.limb).applyQuaternion(J[limb]!.quaternion);
    J[out]!.quaternion.setFromUnitVectors(v1, v2).multiply(J[parent]!.quaternion).multiply(t.back);
    J[out]!.position.copy(J[limb]!.position);
  }

  /** The forearm turns gradually from elbow to wrist. */
  private forearm(l: number, h: number, half: number, whole: number): void {
    const J = this.joints;
    const axis = v1.copy(this.offset[h]!).normalize();
    q0.copy(J[l]!.quaternion).invert().multiply(J[h]!.quaternion);
    const s = q0.x * axis.x + q0.y * axis.y + q0.z * axis.z;
    let a = 2 * Math.atan2(s, q0.w);
    if (a > PI) a -= 2 * PI;
    if (a < -PI) a += 2 * PI;
    for (const [i, k] of [
      [half, 0.5],
      [whole, 1],
    ] as const) {
      J[i]!.quaternion.copy(J[l]!.quaternion).multiply(q0.setFromAxisAngle(axis, a * k));
      J[i]!.position.copy(J[l]!.position);
    }
  }

  /** Never drive the club head into the ground; let a hanging club rest just above it. */
  private clear(p: Pose): void {
    const c = this.club;
    if (p.hang > 0) {
      // Tilt it about the lead wrist until the head clears the grass.
      const w = v0.copy(this.grip[0]!.at).applyQuaternion(c.quaternion).add(c.position);
      const h = v1.copy(this.sole).applyQuaternion(c.quaternion).add(c.position).sub(w);
      const n = h.length();
      const want = clamp((this.under(w.x + h.x, w.z + h.z) + 0.035 - w.y) / n, -0.98, 0.9);
      const a = (Math.asin(want) - Math.asin(clamp(h.y / n, -1, 1))) * p.hang;
      const axis = v2.crossVectors(h, UP).normalize();
      q0.setFromAxisAngle(axis, a);
      c.position.sub(w).applyQuaternion(q0).add(w);
      c.quaternion.premultiply(q0);
    }
    const h = v1.copy(this.sole).applyQuaternion(c.quaternion).add(c.position);
    if (h.y < 0.25)
      c.position.y += max(this.under(h.x, h.z) - (this.type === 'splash' ? 0.02 : 0.002) - h.y, 0);
  }

  /** The ponytail is a stiff pendulum. */
  private swingTail(dt: number): void {
    const { tail, joints: J, ix } = this;
    const note = this.notes.tail!;
    const head = J[ix.head]!;
    const b = J[ix.tail]!;
    this.set(ix.tail, ix.head);
    const rest = v0.fromArray(note.dir).applyQuaternion(head.quaternion);
    const goal = v1
      .copy(rest)
      .multiplyScalar(0.55)
      .addScaledVector(UP, -0.45)
      .normalize()
      .multiplyScalar(note.length)
      .add(b.position);
    if (!tail.set || dt <= 0) {
      tail.at.copy(goal);
      tail.v.set(0, 0, 0);
      tail.set = dt > 0;
    }
    for (let left = dt; left > 1e-5; left -= 1 / 90) {
      const h = min(left, 1 / 90);
      tail.v.addScaledVector(v2.subVectors(goal, tail.at), 130 * h).multiplyScalar(Math.exp(-7 * h));
      tail.at.addScaledVector(tail.v, h);
      tail.at.sub(b.position).setLength(note.length).add(b.position);
    }
    b.quaternion.setFromUnitVectors(rest, v2.subVectors(tail.at, b.position).normalize());
    // Not through the neck.
    const a = 2 * Math.acos(min(abs(b.quaternion.w), 1));
    if (a > 1.1) b.quaternion.slerp(ONE, 1 - 1.1 / a);
    b.quaternion.multiply(head.quaternion);
  }

  /** Dissolve when the camera comes closer than 0.8 m. */
  private near(eye: THREE.Vector3): void {
    const p = this.object.position;
    const y = clamp(eye.y - p.y, 0.2, this.notes.height - 0.15);
    const d = Math.hypot(eye.x - p.x, eye.y - p.y - y, eye.z - p.z) - 0.2;
    this.fade.value = smooth(0.35, 0.8, d);
  }

  /** Club head's middle of the face, in the world. For tests and effects. */
  face(out: THREE.Vector3): THREE.Vector3 {
    this.object.updateMatrixWorld();
    return out
      .copy(this.touch)
      .applyQuaternion(this.club.quaternion)
      .add(this.club.position)
      .applyMatrix4(this.object.matrixWorld);
  }

  dispose(): void {
    this.object.removeFromParent();
    for (const o of this.owned) o.dispose();
    this.object.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) m.skeleton.dispose();
      if (m.isMesh) m.geometry.dispose();
    });
    for (const m of this.materials)
      for (const t of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap'] as const)
        (m as THREE.MeshStandardMaterial)[t]?.dispose();
  }
}

/** 0 outside a..b, 1 in the middle. */
const bump = (x: number, a: number, b: number): number => {
  const m = (b - a) * 0.38;
  return smooth(a, a + m, x) * (1 - smooth(b - m, b, x));
};

function table(rows: readonly (readonly [number, number])[], t: number): number {
  let i = 1;
  while (i < rows.length - 1 && rows[i]![0] < t) i++;
  const [a, b] = [rows[i - 1]!, rows[i]!];
  return mix(a[1], b[1], smooth(a[0], b[0], t));
}

/** `who`: a = man in the navy quarter-zip, b = woman in the red one. */
export async function create(world: World, options: { who?: 'a' | 'b' } = {}): Promise<GolferActor> {
  const name = `golfer-${options.who ?? 'a'}${world.quality.tier === 'low' ? '-lo' : ''}`;
  const [figure, clubs] = await Promise.all([loadModel(name), loadModel('clubs')]);
  return new Golfer(world, { figure, clubs });
}

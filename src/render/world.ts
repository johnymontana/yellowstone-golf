import * as THREE from 'three';
import { httpFetcher, type Hole } from '../course/hole.ts';
import { groundTextures, landOf, type Detail, type Land } from './assets.ts';
import { Atmosphere, MOODS } from './atmosphere.ts';
import { Post } from './post.ts';
import { QUALITY, type Quality, type Tier } from './quality.ts';
import { shared } from './shared.ts';
import { Terrain } from './terrain.ts';

/** Anything that lives in the scene of one hole and needs a tick. */
export interface Actor {
  readonly object: THREE.Object3D;
  /** Scenes the actor draws by itself, into pictures of its own. */
  readonly apart?: readonly THREE.Scene[];
  update?(dt: number, w: World): void;
  dispose(): void;
}

/** Sunlight on level ground, 13 degrees up in clear air, for which 0.62 is the right exposure. */
const DAY_REF = 2.6;
/** Distances ahead of the camera, in metres, where adapt() reads the light on the ground. */
const LOOK = [2, 6, 11, 18, 28, 42];

/**
 * The near world gets the first nine tenths of the depth buffer, with no far limit. The rest belongs to the
 * distant rings (FAR_NEAR in terrain.ts), which use their own projection: 24 bits cannot tell a flag stick at
 * 2 m and a ridge at 60 km apart in one.
 */
class Eye extends THREE.PerspectiveCamera {
  override updateProjectionMatrix(): void {
    super.updateProjectionMatrix();
    const e = this.projectionMatrix.elements;
    for (let c = 2; c < 16; c += 4) e[c] = e[c]! * 0.9 - e[c + 1]! * 0.1;
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}

/** Owns the renderer, the light and the land. Everything else joins as an Actor. */
export class World {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera = new Eye(46, 1, 0.08, 40000);
  readonly quality: Quality;
  readonly sky: Atmosphere;
  readonly post: Post;
  hole: Hole | null = null;
  terrain: Terrain | null = null;
  /** Files of the ground that others need as well. */
  land: Land | null = null;
  /** Grain of turf, sand and rock, the same for every hole. */
  readonly detail: Detail;
  /** The point the live shadow map follows: usually the ball or golfer. */
  readonly focus = new THREE.Vector3();
  time = 0;
  private actors: Actor[] = [];
  private scale = 1;
  private day = 0.7;
  private eye = 1;
  private readonly from = new THREE.Vector2();
  /** Materials of the hole before, not disposed of yet. */
  private readonly worn: THREE.Material[] = [];

  private constructor(canvas: HTMLCanvasElement, q: Quality, detail: Detail, noise: Uint8Array<ArrayBuffer>) {
    this.quality = q;
    this.detail = detail;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: false,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    // Asking for errors makes the page wait for every shader, one after the other.
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.sky = new Atmosphere(noise, q);
    this.post = new Post(q);
    this.scene.add(this.sky.sunLight, this.sky.sunLight.target, this.sky.dome);
    this.resize();
  }

  static async create(canvas: HTMLCanvasElement, tier: Tier): Promise<World> {
    const q = QUALITY[tier];
    const [detail, noise] = await Promise.all([
      groundTextures(q),
      httpFetcher('textures/cloud64.bin').then((b) => new Uint8Array(b)),
    ]);
    return new World(canvas, q, detail, noise);
  }

  async setHole(hole: Hole, coming: Promise<Land> = landOf(hole.json, this.quality)): Promise<void> {
    const land = await coming;
    this.clear();
    this.hole = hole;
    const mood = MOODS[hole.json.light.mood ?? 'fair'] ?? MOODS.fair!;
    this.land = land;
    this.terrain = new Terrain(hole, { ...land, detail: this.detail }, this.quality);
    this.scene.add(this.terrain.group);
    const pin = hole.json.pins[0]!;
    this.sky.apply(this.renderer, this.scene, hole.json.sun, pin[2], mood, hole.json.number);
    // The eye adapts, but not fully: noon stays brighter than morning.
    const c = shared.uSunColor.value;
    const day =
      (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) *
      Math.max(Math.sin((hole.json.sun.altitude * Math.PI) / 180), 0.02);
    this.day = 0.62 * mood.exposure * Math.pow(DAY_REF / day, 0.3);
    this.eye = 0;
    this.post.exposure = this.day;
    const w = hole.json.wind ?? { from: 250, min: 1, max: 3 };
    const a0 = (w.from * Math.PI) / 180;
    const v = (w.min + w.max) / 2;
    shared.uWind.value.set(-Math.sin(a0) * v, 0.5, Math.cos(a0) * v);
    // Broken cloud throws patches of shade; a clear or overcast sky does not.
    shared.uCloud.value.x = this.quality.tier === 'low' ? 0 : Math.min(1, mood.cover * 1.9) * 0.72;
    this.focus.set(...Object.values(hole.json.tees)[0]!.at, 0).setY(0);
    void this.prepare({ object: this.terrain.group });
  }

  /** Bring the ground close to the player into focus. Not needed from afar. */
  sharpen(): Promise<void> {
    return this.detail.sharpen();
  }

  add(a: Actor): void {
    this.actors.push(a);
    this.scene.add(a.object);
  }

  remove(a: Actor): void {
    this.actors = this.actors.filter((x) => x !== a);
    this.scene.remove(a.object);
    a.dispose();
  }

  /** Build the shaders of what is, or will be, in the scene: one actor or everything. The page is not held up. */
  async prepare(a?: Pick<Actor, 'object' | 'apart'>): Promise<void> {
    const r = this.renderer;
    const was = r.getRenderTarget();
    // A shader depends on what it draws into.
    r.setRenderTarget(this.post.target);
    const made = [r.compile(a?.object ?? this.scene, this.camera, this.scene)];
    for (const x of a ? [a] : this.actors)
      for (const s of x.apart ?? []) made.push(r.compile(s, this.camera));
    r.setRenderTarget(was);
    // Not compileAsync: it never ends when a material is disposed of in the meantime.
    const busy = (m: THREE.Material) =>
      (r.properties.get(m) as { currentProgram?: { isReady(): boolean } }).currentProgram?.isReady() ===
      false;
    for (const m of made.flatMap((x) => [...x])) while (busy(m)) await new Promise((f) => setTimeout(f, 10));
  }

  /**
   * Draw everything once, seen or not, on a single pixel. What has never been drawn still has shadows to compile
   * and textures to send, and would hold up a frame in the middle of a stroke. With `only`, just these actors.
   * `scenery` has large textures and may never come into view: what the camera does not see of it is left out.
   */
  rehearse(only?: readonly Actor[], scenery?: Actor): void {
    const undo: (() => void)[] = [];
    const show = (o: THREE.Object3D) =>
      o.traverse((x) => {
        const { visible, frustumCulled } = x;
        if (visible && !frustumCulled) return;
        x.visible = true;
        x.frustumCulled = frustumCulled && o === scenery?.object;
        undo.push(() => void ((x.visible = visible), (x.frustumCulled = frustumCulled)));
      });
    const cast = only ?? this.actors;
    const objects = new Set(cast.map((a) => a.object));
    for (const o of this.scene.children) {
      if (!only || objects.has(o)) show(o);
      else if (o.visible && !(o as THREE.Light).isLight) {
        o.visible = false;
        undo.push(() => void (o.visible = true));
      }
    }
    for (const a of cast) a.apart?.forEach(show);
    const { target } = this.post;
    target.viewport.set(0, 0, 1, 1);
    try {
      this.renderer.setRenderTarget(target);
      this.renderer.render(this.scene, this.camera);
    } finally {
      target.viewport.set(0, 0, target.width, target.height);
      for (const f of undo.reverse()) f();
    }
    for (const m of this.worn.splice(0)) m.dispose();
  }

  /**
   * A shader goes with the last material that uses it, and the next hole needs nearly all of them again. So what the
   * actors of this hole dispose of waits until the next one has been drawn.
   */
  private keepShaders(o: THREE.Object3D): void {
    o.traverse((x) => {
      for (const m of [(x as THREE.Mesh).material, x.customDepthMaterial].flat()) {
        if (!m || Object.hasOwn(m, 'dispose')) continue;
        m.dispose = () => {
          delete (m as Partial<THREE.Material>).dispose;
          this.worn.push(m);
        };
      }
    });
  }

  private clear(): void {
    this.keepShaders(this.scene);
    for (const a of this.actors) a.apart?.forEach((s) => this.keepShaders(s));
    for (const a of [...this.actors]) this.remove(a);
    if (this.terrain) {
      this.scene.remove(this.terrain.group);
      this.terrain.dispose();
      this.terrain = null;
    }
  }

  /** 0.5-1 of the tier's pixel ratio; the frame governor lowers it when frames run long. */
  setScale(s: number): void {
    this.scale = s;
    this.resize();
  }

  resize(): void {
    const c = this.renderer.domElement;
    const w = c.clientWidth || innerWidth;
    const h = c.clientHeight || innerHeight;
    const pr = Math.min(devicePixelRatio || 1, this.quality.maxPixelRatio) * this.scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.post.setSize(Math.round(w * pr), Math.round(h * pr));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    this.time += dt;
    shared.uTime.value = this.time;
    const c = shared.uCloud.value;
    const wind = shared.uWind.value;
    c.z = -wind.x * 2.2 * this.time * c.y + 3.1;
    c.w = -wind.z * 2.2 * this.time * c.y + 7.7;
    this.camera.updateMatrixWorld();
    // Live shadows fall on the ground. Laid round a ball high over a canyon, their square would miss the slope below it,
    // and trees there would lose their shade or keep it in a strip.
    const { x, y, z } = this.focus;
    const floor = this.hole ? this.hole.ground.height(x, z) + 8 : y;
    this.sky.follow(x, Math.min(y, floor), z, this.quality.shadowRadius);
    this.terrain?.update(this.camera, this.quality);
    this.adapt(dt);
    for (const a of this.actors) a.update?.(dt, this);
  }

  /** Under trees the eye opens: how dark is the ground in view, from the baked light? */
  private adapt(dt: number): void {
    const hole = this.hole;
    if (!hole) return;
    const e = this.camera.matrixWorld.elements;
    const [x, z] = [e[12]!, e[14]!];
    const flat = Math.hypot(e[8]!, e[10]!) || 1;
    let lit = 0;
    for (const d of LOOK) {
      const i = Math.round(x - (e[8]! / flat) * d + hole.n / 2);
      const j = Math.round(z - (e[10]! / flat) * d + hole.n / 2);
      const k = Math.min(hole.n - 1, Math.max(0, j)) * hole.n + Math.min(hole.n - 1, Math.max(0, i));
      lit += (hole.light[0]![k]! * 0.7 + hole.light[1]![k]! * 0.3) / 255 / LOOK.length;
    }
    const up = hole.ground.contains(x, z, 2) ? e[13]! - hole.ground.height(x, z) : 99;
    const near = Math.min(1, Math.max(0, (12 - up) / 8));
    const want = 1 + near * (Math.min(1.75, Math.max(1, Math.pow(0.8 / (lit + 0.08), 0.8))) - 1);
    const cut = Math.hypot(x - this.from.x, z - this.from.y) > 12;
    this.from.set(x, z);
    this.eye = this.eye && !cut ? this.eye + (want - this.eye) * (1 - Math.exp(-dt * 1.6)) : want;
    this.post.exposure = this.day * this.eye;
  }

  render(): void {
    const r = this.renderer;
    r.info.reset();
    r.setRenderTarget(this.post.target);
    r.render(this.scene, this.camera);
    this.post.render(r);
  }
}

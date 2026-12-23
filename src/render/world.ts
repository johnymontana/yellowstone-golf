import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { groundAssets, groundTextures } from './assets.ts';
import { Atmosphere, MOODS } from './atmosphere.ts';
import { Post } from './post.ts';
import { QUALITY, type Quality, type Tier } from './quality.ts';
import { shared } from './shared.ts';
import { Terrain, type GroundTextures } from './terrain.ts';

/** Anything that lives in the scene of one hole and needs a tick. */
export interface Actor {
  readonly object: THREE.Object3D;
  update?(dt: number, w: World): void;
  dispose(): void;
}

/** Sunlight on level ground, 13 degrees up in clear air, for which 0.62 is the right exposure. */
const DAY_REF = 2.6;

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
  /** The point the live shadow map follows: usually the ball or golfer. */
  readonly focus = new THREE.Vector3();
  time = 0;
  private actors: Actor[] = [];
  private readonly detail: GroundTextures;
  private scale = 1;

  private constructor(canvas: HTMLCanvasElement, q: Quality, detail: GroundTextures, noise: Uint8Array<ArrayBuffer>) {
    this.quality = q;
    this.detail = detail;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;
    this.sky = new Atmosphere(noise, q);
    this.post = new Post(q);
    this.scene.add(this.sky.sunLight, this.sky.sunLight.target, this.sky.dome);
    this.resize();
  }

  static async create(canvas: HTMLCanvasElement, tier: Tier): Promise<World> {
    const q = QUALITY[tier];
    const [detail, noise] = await Promise.all([
      groundTextures(q),
      fetch(new URL('textures/cloud64.bin', document.baseURI)).then(async (r) => new Uint8Array(await r.arrayBuffer())),
    ]);
    return new World(canvas, q, detail, noise);
  }

  async setHole(hole: Hole): Promise<void> {
    const a = await groundAssets(hole.json, this.detail, this.quality);
    this.clear();
    this.hole = hole;
    const mood = MOODS[hole.json.light.mood ?? 'fair'] ?? MOODS.fair!;
    this.terrain = new Terrain(hole, a, this.quality);
    this.scene.add(this.terrain.group);
    const pin = hole.json.pins[0]!;
    this.sky.apply(this.renderer, this.scene, hole.json.sun, pin[2], mood, hole.json.number);
    // The eye adapts, but not fully: noon stays brighter than morning.
    const c = shared.uSunColor.value;
    const day = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) * Math.max(Math.sin((hole.json.sun.altitude * Math.PI) / 180), 0.02);
    this.post.exposure = 0.62 * mood.exposure * Math.pow(DAY_REF / day, 0.4);
    const w = hole.json.wind ?? { from: 250, min: 1, max: 3 };
    const a0 = (w.from * Math.PI) / 180;
    const v = (w.min + w.max) / 2;
    shared.uWind.value.set(-Math.sin(a0) * v, 0.5, Math.cos(a0) * v);
    // Broken cloud throws patches of shade; a clear or overcast sky does not.
    shared.uCloud.value.x = this.quality.tier === 'low' ? 0 : Math.min(1, mood.cover * 1.9) * 0.72;
    this.focus.set(...Object.values(hole.json.tees)[0]!.at, 0).setY(0);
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

  private clear(): void {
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
    this.sky.follow(this.focus.x, this.focus.y, this.focus.z, this.quality.shadowRadius);
    this.terrain?.update(this.camera, this.quality);
    for (const a of this.actors) a.update?.(dt, this);
  }

  render(): void {
    const r = this.renderer;
    r.info.reset();
    r.setRenderTarget(this.post.target);
    r.render(this.scene, this.camera);
    this.post.render(r);
  }
}

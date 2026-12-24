/**
 * What grows at a point: how long and how thick the grass stands there and what colour the ground shader paints
 * below it. A square window of these answers follows the camera as a texture, so that blades are placed on the GPU.
 */
import * as THREE from 'three';
import { deckAt } from '../course/decks.ts';
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import { DAMP, moisture, soak } from './marsh.ts';
import { cure, Meadow } from './meadow.ts';
import { fbm, step, vnoise } from './noise.ts';
import { cutAt, rimAt, rimEnd } from './rim.ts';
import { TURF, season } from './terrain.ts';

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** The aerial photo, small, in memory; colours linear and graded like the ground shader does (uGrade of terrain.ts). */
export class Photo {
  private readonly px: Uint8ClampedArray;
  private readonly n: number;
  private readonly size: number;
  private static readonly TO_LINEAR = Float32Array.from(
    { length: 256 },
    (_, i) => 0.92 * Math.pow(new THREE.Color().setRGB(i / 255, 0, 0, THREE.SRGBColorSpace).r, 1.12),
  );

  constructor(px: Uint8ClampedArray, n: number, size: number) {
    this.px = px;
    this.n = n;
    this.size = size;
  }

  at(x: number, z: number, out: number[]): void {
    const { n, px } = this;
    const u = Math.min(Math.max((x / this.size + 0.5) * n - 0.5, 0), n - 1.001);
    const v = Math.min(Math.max((z / this.size + 0.5) * n - 0.5, 0), n - 1.001);
    const i = Math.floor(u);
    const j = Math.floor(v);
    const a = u - i;
    const b = v - j;
    const o = (j * n + i) * 4;
    const L = Photo.TO_LINEAR;
    for (let c = 0; c < 3; c++) {
      out[c] = mix(
        mix(L[px[o + c]!]!, L[px[o + 4 + c]!]!, a),
        mix(L[px[o + n * 4 + c]!]!, L[px[o + n * 4 + 4 + c]!]!, a),
        b,
      );
    }
    const l = 0.2126 * out[0]! + 0.7152 * out[1]! + 0.0722 * out[2]!;
    const chroma =
      1.18 * (1 - 0.36 * step(0.1, 0.36, 1 - Math.max(out[0]!, out[2]!) / Math.max(out[1]!, 1e-3)));
    for (let c = 0; c < 3; c++) out[c] = Math.max(l + (out[c]! - l) * chroma, 0);
  }
}

export interface Growth {
  /** Ground height, metres. */
  y: number;
  /** Blade length, metres. */
  length: number;
  /** Share of blades that grow here, 0-1. */
  density: number;
  /** 0 green, 1 straw. */
  dry: number;
  /** Linear colour of the ground below. */
  rgb: [number, number, number];
  /** Mowing stripe: -1 or 1 on the fairway. In wild ground how much is in flower: white above 0, yellow below. */
  stripe: number;
}

/** Dry bunches in the soil round turf on sinter, as terrain.ts paints them. */
const STRAW = [0.15, 0.128, 0.066] as const;
const BARE = new Set<number>([
  Surface.sinter,
  Surface.mat,
  Surface.water,
  Surface.hotwater,
  Surface.paved,
  Surface.boardwalk,
  Surface.gravel,
]);

export class Ground {
  readonly hole: Hole;
  private readonly photo: Photo;
  /** Direction of play. */
  readonly mow: [number, number];
  private readonly season: ReturnType<typeof season>;
  /** Plants of particular places, where the hole names them. */
  readonly meadow: Meadow | null;
  /** How wet every metre is, where there is wet meadow. */
  private readonly marsh: Uint8Array | null;

  constructor(hole: Hole, photo: Photo) {
    this.hole = hole;
    this.photo = photo;
    this.season = season(hole.json.light.date);
    this.meadow = Meadow.of(hole);
    this.marsh = moisture(hole);
    const tee = Object.values(hole.json.tees)[0]!.at;
    const pin = hole.json.pins[0]!;
    const l = Math.hypot(pin[0] - tee[0], pin[1] - tee[1]) || 1;
    this.mow = [(pin[0] - tee[0]) / l, (pin[1] - tee[1]) / l];
  }

  at(x: number, z: number, g: Growth): void {
    const h = this.hole;
    g.y = h.ground.height(x, z);
    g.length = g.density = g.dry = g.stripe = 0;
    const fair = h.distance('fairway', x, z);
    const green = h.distance('green', x, z);
    const sand = h.distance('sand', x, z);
    const tee = h.distance('tee', x, z);
    // Boards round the turf of a deck: what lies between two points of the window must not grow in the air.
    const boards = tee <= 0 && deckAt(h.ground.decks, x, z);
    if (boards) g.y = h.ground.bare(x, z)[0];
    const c = g.rgb;
    this.photo.at(x, z, c);
    const { meadow, marsh } = this;
    const wet = marsh ? h.plane(marsh, x, z) / 255 : 0;
    const sodden = step(0.08, 0.35, wet);
    const plane = (k: number) => (h.plane(h.cover[k]!, x, z) / 255) * (1 - sodden);
    const litter = plane(0);
    const lush = plane(1) + sodden;
    const thermal = plane(2);
    const rock = plane(3);
    const bare = Math.max(0, 1 - litter - lush - thermal - rock);
    const water = h.plane(h.light[2]!, x, z) / 255;
    if (meadow?.cured)
      cure(c, meadow.cured * (1 - thermal) * (1 - 0.9 * litter) * (1 - 0.6 * rock) * (1 - water));
    const hand = fbm(x * 2.7, z * 2.7);
    const place = vnoise(x * 0.55, z * 0.55);
    const patchy = fbm(x * 0.09, z * 0.09) - 0.5;
    if (wet > 0) soak(c, wet, meadow!.cured, hand, place, patchy);
    const jit = (hand - 0.5) * 0.35;
    const crust = step(0.3, 0.6, thermal);
    const bays = h.json.ragged ? rimAt(x, z) : 0;
    const end = h.json.ragged ? rimEnd(Math.max(fair, green)) : 1;
    const rough =
      Math.max(
        step(-7.6, -3.2, fair + jit * 3 + bays) * end,
        step(-7.6, -2.5, green + jit * 3 + bays) * end,
        step(-6.5, -2.5, tee + jit * 5) * 0.9,
      ) *
      (1 - crust);
    const moist = Math.max(
      step(-5.5, -2.9, fair + jit * 3 + bays * 0.6),
      step(-3.6, -1.2, green + jit * 3 + bays * 0.6),
      step(-2.6, -0.3, tee + jit * 3),
    );
    const cut = h.json.ragged ? step(-3.5, -2.3, fair + jit + cutAt(x, z)) : step(-3.1, -2.7, fair + jit);
    const mown = Math.max(step(-0.14, 0.14, fair), step(-1.3, -1.1, green), step(-0.07, 0.07, tee));

    // The same layers of colour, in the same order, as HOLE_COLOR in terrain.ts.
    const f = fbm(x * 0.21, z * 0.21);
    const { tint } = this.season;
    const thirst =
      (step(0.42, 0.92, place * 0.55 + hand * 0.65) * 0.42 + Math.max(patchy, 0) * 0.5) * this.season.thirst;
    const inside = Math.max(fair + 3, green + 1.2, tee);
    const fray = hand * 0.6 + place * 0.4 - 0.5;
    const soil = crust * step(-1.5, 0, inside + fray * 1.4);
    const rim = crust * step(1.3, 0, inside + fray * 1.6) * 0.75;
    for (let k = 0; k < 3; k++) {
      let v = mix(
        c[k]!,
        mix(mix(TURF.rough[k]!, TURF.roughDry[k]!, f), TURF.rough[k]! * 0.92, moist) * tint[k]!,
        rough * mix(0.8 - 0.25 * (meadow?.cured ?? 0), 0.98, moist),
      );
      v = mix(v, STRAW[k]!, soil * 0.9);
      v = mix(v, mix(TURF.firstCut[k]!, TURF.fairwayDry[k]! * 0.9, rim) * tint[k]!, cut);
      c[k] = mix(
        v,
        mix(TURF.fairway[k]!, TURF.fairwayDry[k]!, thirst) *
          (1 + 0.22 * patchy + 0.2 * (hand - 0.5) + 0.1 * (place - 0.5)) *
          tint[k]!,
        mown,
      );
    }
    if (green > -0.12 || sand > -0.08 || water > 0.35 || boards) return;
    const under = h.natural(x, z);
    const thin = !!meadow?.thin(x, z);
    if (mown < 0.5 && cut < 0.5 && !thin && (thermal > 0.45 || BARE.has(under))) {
      // Mown turf is laid over anything, even sinter; nothing else grows there but dry bunches in the soil round it.
      if (soil < 0.3 || under !== Surface.sinter) return;
      g.density = soil * step(0.3, 0.6, hand);
      g.length = 0.05 + 0.08 * hand;
      g.dry = 1;
      return;
    }

    // Wild grass: thick and tall where the photo is green, thin bunches on dry ground, a few blades among litter and stones.
    const tall = fbm(x * 0.33 + 40, z * 0.33);
    const wild =
      Math.min(lush * 1.05 + bare * 0.42 + litter * 0.16 + rock * 0.08, 1) *
      step(0.3, 0.52, tall + 0.35 * lush + 0.12);
    const high = 0.1 + 0.24 * step(0.25, 0.8, tall) * (0.45 + 0.55 * lush) - 0.03 * litter;
    g.density =
      mix(wild * (1 - step(0.12, 0.4, thermal)), 1, Math.max(rough, cut, mown)) *
      (1 - step(0.12, 0.35, water));
    g.length = mix(mix(mix(high, 0.06 + 0.022 * tall, rough), 0.033, cut), 0.015, mown);
    g.dry =
      Math.max(0, Math.min(1, 0.42 + 0.7 * bare - 0.35 * lush + 0.7 * (f - 0.5))) *
      (1 - 0.65 * rough) *
      (1 - 0.8 * moist * rough) *
      (1 - cut) *
      (1 - mown);
    if (meadow && mown < 0.5 && cut < 0.5)
      this.place(meadow, x, z, g, tall, rough, wet, Math.min(bare + lush, 1) * (thin ? 0.7 : 1));
    if (fair > 0) {
      const s = Math.sin(((x * -this.mow[1] + z * this.mow[0] + (place - 0.5) * 0.4) * Math.PI) / 5.5);
      g.stripe = step(-0.12, 0.12, s) * 2 - 1;
    }
  }

  /** Sedge stands thick and tall in wet ground, moss low in its hollows; elsewhere the grass dries as the summer goes. */
  private place(
    m: Meadow,
    x: number,
    z: number,
    g: Growth,
    tall: number,
    rough: number,
    wet: number,
    open: number,
  ): void {
    const damp = step(0.05, DAMP, wet) * (1 - rough);
    if (m.cured) {
      // Bunchgrass stands on the driest slope, a stride from one tuft to the next.
      const bunch = open * (1 - rough) * (1 - damp);
      g.density = Math.max(g.density, (0.36 + 0.5 * tall) * bunch);
      g.length = Math.max(g.length, (0.17 + 0.22 * tall) * bunch);
    }
    if (damp > 0) {
      const moss = step(0.72, 0.95, wet);
      g.density = mix(g.density, 1 - 0.45 * moss, damp);
      g.length = mix(g.length, mix(0.2 + 0.26 * tall, 0.1, moss), damp);
      g.dry *= 1 - 0.85 * damp;
      g.stripe = m.bloom(x, z, wet) * damp;
    }
    const grove = m.grove(x, z) * step(0.3, 0.55, tall) * (1 - rough);
    g.density = Math.max(g.density, 0.75 * grove);
    g.length = Math.max(g.length, (0.14 + 0.16 * tall) * grove);
    g.dry = Math.max(g.dry, m.cured * (1 - 0.3 * damp) * (1 - 0.75 * rough));
  }
}

/** The window: a square of Growth around the camera whose texels wrap, so a move only fills the new edge. */
export class Lay {
  /** Metres from one texel to the next. */
  readonly cell: number;
  readonly n: number;
  /** Per texel: height, blade length, density, dryness. */
  readonly data: Float32Array<ArrayBuffer>;
  private readonly tone: Uint8Array<ArrayBuffer>;
  readonly texture: THREE.DataTexture;
  readonly toneTexture: THREE.DataTexture;
  private readonly ground: Ground;
  private i0 = NaN;
  private j0 = NaN;
  private readonly g: Growth = { y: 0, length: 0, density: 0, dry: 0, rgb: [0, 0, 0], stripe: 0 };

  constructor(ground: Ground, reach: number, cell = 0.5) {
    this.ground = ground;
    this.cell = cell;
    const n = (this.n = Math.ceil((reach * 2 + cell * 20) / cell / 8) * 8);
    this.data = new Float32Array(n * n * 4);
    this.tone = new Uint8Array(n * n * 4);
    this.texture = new THREE.DataTexture(this.data, n, n, THREE.RGBAFormat, THREE.FloatType);
    this.toneTexture = new THREE.DataTexture(this.tone, n, n, THREE.RGBAFormat);
    this.toneTexture.wrapS = this.toneTexture.wrapT = THREE.RepeatWrapping;
    this.toneTexture.minFilter = this.toneTexture.magFilter = THREE.LinearFilter;
  }

  /** Keep the window around (x, z); true when its contents changed. */
  centre(x: number, z: number): boolean {
    const n = this.n;
    const i0 = Math.round(x / this.cell / 8) * 8 - n / 2;
    const j0 = Math.round(z / this.cell / 8) * 8 - n / 2;
    if (i0 === this.i0 && j0 === this.j0) return false;
    const [a, b] = [this.i0, this.j0];
    for (let j = j0; j < j0 + n; j++) {
      const old = j >= b && j < b + n;
      for (let i = i0; i < i0 + n; i++) if (!(old && i >= a && i < a + n)) this.fill(i, j);
    }
    this.i0 = i0;
    this.j0 = j0;
    this.texture.needsUpdate = this.toneTexture.needsUpdate = true;
    return true;
  }

  private slot(i: number, j: number): number {
    const n = this.n;
    return ((((j % n) + n) % n) * n + (((i % n) + n) % n)) * 4;
  }

  private fill(i: number, j: number): void {
    const { g, data, tone } = this;
    this.ground.at(i * this.cell, j * this.cell, g);
    const o = this.slot(i, j);
    data[o] = g.y;
    data[o + 1] = g.length;
    data[o + 2] = g.density;
    data[o + 3] = g.dry;
    for (let c = 0; c < 3; c++) tone[o + c] = Math.min(255, Math.sqrt(g.rgb[c]!) * 255 + 0.5);
    tone[o + 3] = 127.5 + 127.5 * g.stripe;
  }

  /** Lowest and highest ground, and longest blade, over a square from (x, z). */
  span(x: number, z: number, size: number, out: { lo: number; hi: number; length: number }): void {
    out.lo = Infinity;
    out.hi = -Infinity;
    out.length = 0;
    const k = size / this.cell;
    const [a, b] = [Math.round(x / this.cell), Math.round(z / this.cell)];
    for (let j = b; j <= b + k; j++) {
      for (let i = a; i <= a + k; i++) {
        const o = this.slot(i, j);
        const y = this.data[o]!;
        if (y < out.lo) out.lo = y;
        if (y > out.hi) out.hi = y;
        if (this.data[o + 2]! > 0.02 && this.data[o + 1]! > out.length) out.length = this.data[o + 1]!;
      }
    }
  }

  get bytes(): number {
    return this.n * this.n * 20;
  }

  dispose(): void {
    this.texture.dispose();
    this.toneTexture.dispose();
  }
}

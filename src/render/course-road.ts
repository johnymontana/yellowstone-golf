/**
 * What is painted and worn on a road of asphalt (`asphalt` of a hole): the double yellow line, the white ones along the
 * edges, tracks of wheels and sealed cracks. The ground under it is laid by tools/geo/pave.py in cells of half a metre,
 * in which a line a hand wide would turn into a brown strip. So the lines lie on the road as a ribbon of their own.
 */
import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { Surface } from '../course/surfaces.ts';
import type { XZ } from '../course/types.ts';
import { attach } from './shared.ts';
import { NOISE } from './sinter.ts';

/** Roads with a line between two lanes, and half their width as tools/geo/pave.py lays them (HALF there), metres. */
const HALF: Record<string, number> = { primary: 3.7, secondary: 3.7, tertiary: 3.4 };
const STEP = 2;
/** Strips across the road: its shoulders are round, and lines in a hollow of the ribbon would sink into them. */
const COLUMNS = 10;
/** Metres the map may be off the road at most. */
const OFF = 8;
/** What is wider than this is a road with a place to pull out beside it, and its middle is not that of the road. */
const WIDE = 10;

export interface Road {
  /** Middle of the asphalt, every STEP metres. */
  middle: XZ[];
  half: number;
}

/** The pieces of road on a hole that are paved, their middles found on the ground: the map draws them metres beside it. */
export function roadsOf(hole: Pick<Hole, 'json' | 'n' | 'natural'>): Road[] {
  const out: Road[] = [];
  const edge = hole.n / 2 - 12;
  for (const { kind, pts } of hole.json.roads ?? []) {
    const half = HALF[kind];
    if (!hole.json.asphalt || !half) continue;
    let run: Place[] = [];
    const close = () => {
      if (run.length > 6 && run.some((p) => p.off !== null)) out.push({ middle: middleOf(run), half });
      run = [];
    };
    for (let i = 1; i < pts.length; i++) {
      const [[ax, az], [bx, bz]] = [pts[i - 1]!, pts[i]!];
      const long = Math.hypot(bx - ax, bz - az);
      const [ux, uz] = [-(bz - az) / long, (bx - ax) / long];
      const n = Math.max(1, Math.round(long / STEP));
      for (let k = 0; k < n; k++) {
        const [x, z] = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
        const off = Math.max(Math.abs(x), Math.abs(z)) < edge ? across(hole, x, z, ux, uz) : undefined;
        if (off === undefined) close();
        else run.push({ x, z, ux, uz, off });
      }
    }
    close();
  }
  return out;
}

interface Place {
  x: number;
  z: number;
  /** Across the road. */
  ux: number;
  uz: number;
  /** How far off the middle lies; null where it cannot be told. */
  off: number | null;
}

/** How far along (ux, uz) the middle of the nearest strip of asphalt lies; null if that is no plain road, undefined if there is none. */
function across(hole: Pick<Hole, 'natural'>, x: number, z: number, ux: number, uz: number) {
  let best: number | null | undefined;
  let near = OFF;
  let from = NaN;
  for (let o = -OFF - WIDE; o <= OFF + WIDE; o += 0.5) {
    const on = hole.natural(x + ux * o, z + uz * o) === Surface.paved;
    if (on && Number.isNaN(from)) from = o;
    if (on || Number.isNaN(from)) continue;
    const mid = (from + o - 0.5) / 2;
    const away = Math.max(from, 0, 0.5 - o);
    if (away < near) [near, best] = [away, o - from > WIDE ? null : mid];
    from = NaN;
  }
  return best;
}

/** Between places where the middle is known, it goes over evenly. Cells of a metre make it jump from side to side: a road does not. */
function middleOf(run: Place[]): XZ[] {
  const known = run.flatMap((p, i) => (p.off === null ? [] : [i]));
  const off = run.map((p, i) => {
    if (p.off !== null) return p.off;
    const b = known.find((k) => k > i) ?? known.at(-1)!;
    const a = known.findLast((k) => k < i) ?? b;
    const [from, to] = [run[a]!.off!, run[b]!.off!];
    return a === b ? from : from + ((to - from) * (i - a)) / (b - a);
  });
  return run.map((_, i): XZ => {
    const r = Math.min(5, i, run.length - 1 - i);
    let [x, z] = [0, 0];
    for (let k = i - r; k <= i + r; k++) {
      const p = run[k]!;
      [x, z] = [x + p.x + p.ux * off[k]!, z + p.z + p.uz * off[k]!];
    }
    return [x / (2 * r + 1), z / (2 * r + 1)];
  });
}

const PAINT = /* glsl */ `
  // Share of the pixel that a strip w wide around c covers: a line thinner than a pixel is faint, not dotted.
  float px = max(fwidth(vRoad.x), 1e-4), py = max(fwidth(vRoad.y), 1e-4);
  #define STRIP(a, p, c, w) ((clamp((a) + (p) * 0.5, (c) - (w) * 0.5, (c) + (w) * 0.5) - clamp((a) - (p) * 0.5, (c) - (w) * 0.5, (c) + (w) * 0.5)) / (p))
  float o = vRoad.x, side = abs(o), half_ = vRoad.z;
  float worn = 0.62 + 0.38 * smoothstep(0.2, 0.6, vnoise(vec2(o * 9.0, vRoad.y * 1.7)));
  float yellow = STRIP(side, px, 0.13, 0.11) * worn, white = STRIP(side, px, half_ - 0.4, 0.11) * worn;
  // Wheels polish two tracks into each lane; oil drips between them.
  float lane = side - half_ * 0.5;
  float dark = 0.16 * smoothstep(0.55, 0.1, abs(abs(lane) - 0.8)) + 0.1 * smoothstep(0.5, 0.0, abs(lane));
  dark *= 0.6 + 0.8 * vnoise(vec2(o * 0.8, vRoad.y * 0.09));
  // Frost cracks the road from side to side every few metres, and the crew seals them with tar.
  float cell = floor(vRoad.y / 7.0), at = (cell + 0.25 + 0.5 * hash12(vec2(cell, 3.1))) * 7.0;
  float wander = (vnoise(vec2(o * 1.3, cell * 7.7)) - 0.5) * 0.9;
  float seal = STRIP(vRoad.y, py, at + wander, 0.07) * step(0.35, hash12(vec2(cell, 9.4)));
  dark = max(dark, 0.7 * seal) * smoothstep(half_, half_ - 0.4, side);
  float paint = min(yellow + white, 1.0);
  vec3 line = (vec3(0.52, 0.33, 0.055) * yellow + vec3(0.52, 0.51, 0.48) * white) / max(yellow + white, 1e-3);
  diffuseColor.a = 1.0 - (1.0 - paint) * (1.0 - dark);
  diffuseColor.rgb = mix(vec3(0.035), line, paint / max(diffuseColor.a, 1e-3));
`;

/** The ribbon over all roads of a hole, or null where there is none. */
export function roadPaint(hole: Hole): THREE.Mesh | null {
  const position: number[] = [];
  const road: number[] = [];
  const index: number[] = [];
  let along = 0;
  for (const { middle, half } of roadsOf(hole)) {
    middle.forEach(([x, z], i) => {
      const [a, b] = [middle[Math.max(i - 1, 0)]!, middle[Math.min(i + 1, middle.length - 1)]!];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [ux, uz] = [-(b[1] - a[1]) / d, (b[0] - a[0]) / d];
      along += d / 2;
      const first = position.length / 3;
      for (let k = 0; k <= COLUMNS; k++) {
        const o = ((2 * k) / COLUMNS - 1) * half;
        const [px, pz] = [x + ux * o, z + uz * o];
        position.push(px, hole.ground.height(px, pz) + 0.03, pz);
        road.push(o, along, half);
        const [q, next] = [first + k, first + k + COLUMNS + 1];
        if (k < COLUMNS && i + 1 < middle.length) index.push(q, q + 1, next, q + 1, next + 1, next);
      }
    });
  }
  if (!index.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('road', new THREE.Float32BufferAttribute(road, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const m = attach(
    new THREE.MeshStandardMaterial({
      roughness: 0.9,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      // The ground far off is drawn from fewer points than this ribbon.
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -16,
    }),
    {
      key: 'road',
      patch: (s) => {
        s.vertexShader = s.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec3 road;\nvarying vec3 vRoad;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = road;');
        s.fragmentShader = s.fragmentShader
          .replace('#include <clipping_planes_pars_fragment>', `varying vec3 vRoad;\n${NOISE}`)
          .replace('#include <map_fragment>', PAINT);
      },
    },
  );
  return new THREE.Mesh(g, m);
}

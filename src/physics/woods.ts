/** The trees of a hole as the ball meets them: trunks, crowns, and the shelter they give from the wind. */
import type { Hole } from '../course/hole.ts';
import { TreeKind, TreeSet } from '../course/trees.ts';

/** Per kind: trunk radius per metre of height, where the crown starts (share of height), its taper, and contacts per metre inside it. */
const KINDS = {
  [TreeKind.lodgepole]: { girth: 0.0062, base: 0.45, taper: 0.6, dense: 0.12 },
  [TreeKind.spruce]: { girth: 0.0085, base: 0.12, taper: 0.9, dense: 0.35 },
  [TreeKind.snag]: { girth: 0.0062, base: 0.35, taper: 0.7, dense: 0.04 },
  [TreeKind.young]: { girth: 0.0095, base: 0.08, taper: 0.9, dense: 0.35 },
  [TreeKind.aspen]: { girth: 0.0088, base: 0.4, taper: 0.45, dense: 0.16 },
  // Many thin stems: a ball is caught by the twigs, not stopped by a trunk.
  [TreeKind.willow]: { girth: 0.012, base: 0.02, taper: 0.4, dense: 0.5 },
  [TreeKind.burnt]: { girth: 0.0085, base: 0.35, taper: 0.7, dense: 0.02 },
} as const;
type Kind = keyof typeof KINDS;

/** Trunk radius at the foot of a tree, metres. */
export const trunkRadius = (kind: number, height: number): number =>
  0.015 + height * KINDS[kind as Kind].girth;

export interface Woods {
  trees: TreeSet;
  /** Ground elevation at each trunk. */
  foot: Float32Array;
  /** Trunk radius at the foot. */
  trunk: Float32Array;
  /** Elevation of the highest treetop; a ball above it cannot meet a tree. */
  top: number;
  /** Largest crown radius. */
  reach: number;
  /** Canopy height per TreeSet.CELL square, thinned where the trees stand far apart. */
  canopy: Float32Array;
  cells: number;
}

const cache = new WeakMap<Hole, Woods>();

export function woodsOf(hole: Hole): Woods {
  const known = cache.get(hole);
  if (known) return known;
  const t = hole.trees;
  const cells = Math.ceil(hole.n / TreeSet.CELL);
  const w: Woods = {
    trees: t,
    foot: new Float32Array(t.count),
    trunk: new Float32Array(t.count),
    top: -Infinity,
    reach: 0,
    canopy: new Float32Array(cells * cells),
    cells,
  };
  const cover = new Float32Array(cells * cells);
  for (let i = 0; i < t.count; i++) {
    const h = t.height[i]!;
    const r = t.radius[i]!;
    w.foot[i] = hole.ground.height(t.x[i]!, t.z[i]!);
    w.trunk[i] = trunkRadius(t.kind[i]!, h);
    w.top = Math.max(w.top, w.foot[i]! + h);
    w.reach = Math.max(w.reach, r);
    const cx = Math.min(cells - 1, Math.max(0, Math.floor((t.x[i]! + hole.n / 2) / TreeSet.CELL)));
    const cz = Math.min(cells - 1, Math.max(0, Math.floor((t.z[i]! + hole.n / 2) / TreeSet.CELL)));
    const area = t.kind[i] === TreeKind.snag || t.kind[i] === TreeKind.burnt ? 0 : r * r;
    cover[cz * cells + cx]! += area;
    w.canopy[cz * cells + cx]! += area * h;
  }
  for (let c = 0; c < cover.length; c++) {
    if (!cover[c]) continue;
    const share = (cover[c]! * Math.PI) / (TreeSet.CELL * TreeSet.CELL);
    w.canopy[c] = (w.canopy[c]! / cover[c]!) * Math.min(1, share / 0.25);
  }
  cache.set(hole, w);
  return w;
}

/** Trunk radius of tree i at height `up` above its foot. */
export const trunkAt = (w: Woods, i: number, up: number): number =>
  w.trunk[i]! * (1 - (0.85 * up) / w.trees.height[i]!);

/** Contacts per metre for a ball at distance `d` from the trunk and `up` above the foot; 0 outside the crown. */
export function foliage(w: Woods, i: number, d: number, up: number): number {
  const k = KINDS[w.trees.kind[i] as Kind];
  const h = w.trees.height[i]!;
  const u = (up / h - k.base) / (1 - k.base);
  if (u < 0 || u > 1) return 0;
  return d < w.trees.radius[i]! * Math.pow(1 - u, k.taper) ? k.dense : 0;
}

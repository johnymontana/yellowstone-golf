/**
 * The shade of buildings in the sunlight plane of a hole. The baker's plane holds hills and trees only, and the live
 * shadow map ends some way from the camera: without this a lookout lit from behind would stand on a bright summit.
 */
import type { Hole } from '../course/hole.ts';
import type { XZ } from '../course/types.ts';

/** Metres of shade on the ground, at most: the sun stands low, and far off the shade is a blur. */
const LONGEST = 70;
/** Four looks at a square metre soften the edge. */
const AT: XZ[] = [
  [0.12, -0.38],
  [0.38, 0.12],
  [-0.12, 0.38],
  [-0.38, -0.12],
];

/** Sun on the ground (0-255 a square metre) with the buildings standing in it, or the hole's own plane if there are none. */
export function sunWithBuildings(hole: Hole): Uint8Array {
  const plane = hole.light[0]!;
  const { azimuth, altitude } = hole.json.sun;
  if (!hole.json.buildings.length || altitude < 1) return plane;
  const out = plane.slice();
  const az = (azimuth * Math.PI) / 180;
  const rise = Math.tan((altitude * Math.PI) / 180);
  const toSun: XZ = [Math.sin(az), -Math.cos(az)];
  const n = hole.n;
  for (const b of hole.json.buildings) {
    const ground = b.poly.map(([x, z]) => hole.ground.height(x, z));
    const foot = ground.reduce((s, y) => s + y, 0) / ground.length;
    // A pitched roof ends in a ridge: its shade is that of a box not quite as high.
    const top = foot + (b.height ?? 7) * 0.85;
    const reach = Math.min((top - Math.min(...ground) + 6) / rise, LONGEST);
    const xs = b.poly.flatMap(([x]) => [x, x - toSun[0] * reach]);
    const zs = b.poly.flatMap(([, z]) => [z, z - toSun[1] * reach]);
    const [i0, i1] = [
      Math.max(Math.floor(Math.min(...xs) + n / 2), 0),
      Math.min(Math.max(...xs) + n / 2, n - 1),
    ];
    const [j0, j1] = [
      Math.max(Math.floor(Math.min(...zs) + n / 2), 0),
      Math.min(Math.max(...zs) + n / 2, n - 1),
    ];
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        let shaded = 0;
        for (const [dx, dz] of AT) {
          const x = i + 0.5 - n / 2 + dx;
          const z = j + 0.5 - n / 2 + dz;
          const d = wallAhead(b.poly, x, z, toSun);
          if (d < reach && hole.ground.height(x, z) + d * rise < top) shaded++;
        }
        if (shaded) out[j * n + i] = (out[j * n + i]! * (AT.length - shaded)) / AT.length;
      }
  }
  return out;
}

/** Metres from a point to the first wall in a direction, or Infinity. */
function wallAhead(poly: XZ[], x: number, z: number, [ux, uz]: XZ): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, az] = poly[i]!;
    const [bx, bz] = poly[(i + 1) % poly.length]!;
    const ex = bx - ax;
    const ez = bz - az;
    const den = ux * ez - uz * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((ax - x) * ez - (az - z) * ex) / den;
    const s = ((ax - x) * uz - (az - z) * ux) / den;
    if (t > 0 && s >= 0 && s <= 1) best = Math.min(best, t);
  }
  return best;
}

/**
 * The shade of buildings in the sunlight plane of a hole. The baker's plane holds hills and trees only, and the live
 * shadow map ends some way from the camera: without this a lookout lit from behind would stand on a bright summit.
 */
import type { Hole } from '../course/hole.ts';
import type { XZ } from '../course/types.ts';

/** Metres of shade on the ground, at most: the sun stands low, and far off the shade is a blur. */
const LONGEST = 70;
/** Width of the strips along the sun in which walls are looked up, metres. */
const STRIP = 0.5;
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
  // Metres toward the sun, and to one side of that line.
  const [ux, uz] = [Math.sin(az), -Math.cos(az)];
  const along = (x: number, z: number) => x * ux + z * uz;
  const aside = (x: number, z: number) => z * ux - x * uz;
  const n = hole.n;
  const cell = (v: number) => Math.min(Math.max(Math.floor(v + n / 2), 0), n - 1);
  for (const b of hole.json.buildings) {
    const ground = b.poly.map(([x, z]) => hole.ground.height(x, z));
    const foot = ground.reduce((s, y) => s + y, 0) / ground.length;
    // A pitched roof ends in a ridge: its shade is that of a box not quite as high.
    const top = foot + (b.height ?? 7) * 0.85;
    const reach = Math.min((top - Math.min(...ground) + 6) / rise, LONGEST);
    const side = b.poly.map(([x, z]) => aside(x, z));
    const left = Math.min(...side);
    const walls = strips(
      b.poly.map(([x, z], i) => [along(x, z), side[i]! - left]),
      Math.max(...side) - left,
    );
    const xs = b.poly.flatMap(([x]) => [x, x - ux * reach]);
    const zs = b.poly.flatMap(([, z]) => [z, z - uz * reach]);
    for (let j = cell(Math.min(...zs)); j <= cell(Math.max(...zs)); j++)
      for (let i = cell(Math.min(...xs)); i <= cell(Math.max(...xs)); i++) {
        let y = NaN;
        let shaded = 0;
        for (const [dx, dz] of AT) {
          const x = i + 0.5 - n / 2 + dx;
          const z = j + 0.5 - n / 2 + dz;
          const wall = walls[Math.floor((aside(x, z) - left) / STRIP)];
          if (!wall) continue;
          const a = along(x, z);
          const d = (wall.find((w) => w > a) ?? Infinity) - a;
          if (d > reach) continue;
          if (Number.isNaN(y)) y = hole.ground.height(x - dx, z - dz);
          if (y + d * rise < top) shaded++;
        }
        if (shaded) out[j * n + i] = (out[j * n + i]! * (AT.length - shaded)) / AT.length;
      }
  }
  return out;
}

/** For each strip along the sun, how far on the walls stand that cross it, nearest first. */
function strips(poly: XZ[], width: number): number[][] {
  const out: number[][] = Array.from({ length: Math.ceil(width / STRIP) }, () => []);
  poly.forEach(([a0, s0], i) => {
    const [a1, s1] = poly[(i + 1) % poly.length]!;
    out.forEach((walls, k) => {
      const s = (k + 0.5) * STRIP;
      if (s0 > s !== s1 > s) walls.push(a0 + ((a1 - a0) * (s - s0)) / (s1 - s0));
    });
  });
  for (const walls of out) walls.sort((a, b) => a - b);
  return out;
}

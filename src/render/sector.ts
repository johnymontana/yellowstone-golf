import type * as THREE from 'three';
import type { Fetcher } from '../course/hole.ts';
import { Heightfield } from '../course/heightfield.ts';
import { planes8 } from '../course/planes.ts';
import type { HoleJson, XZ } from '../course/types.ts';
import type { Quality } from './quality.ts';

/**
 * A mountain that stands near enough to be looked at. The 8 m ring and the 64 m ring melt its cliffs, so tools/geo/rocks.py
 * cuts a square of its own out of the 1 m survey. It takes the place of the chunks of both rings that it covers.
 */
export interface Sector {
  /** Its middle, in local metres. */
  at: XZ;
  field: Heightfield;
  photo: THREE.Texture;
  /** Sun, sky and water, a cell between every four posts. */
  light: Uint8Array[];
}

/** Only where the hole has one. The lowest quality does without it and sees the rings, which know its larger forms. */
export async function sectorOf(
  hole: HoleJson,
  q: Quality,
  get: Fetcher,
  photo: (path: string, anisotropy: number) => Promise<THREE.Texture>,
): Promise<Sector | null> {
  const s = hole.sector;
  if (!s || q.tier === 'low') return null;
  const at = `holes/${hole.id}/sector`;
  const [field, picture, light] = await Promise.all([
    get(`${at}.bin`).then((b) => Heightfield.decode(b, s, s.size)),
    photo(`${at}.webp`, q.anisotropy),
    get(`${at}light.bin`).then((b) => planes8(b, s.n - 1, 3)),
  ]);
  return { at: s.at, field, photo: picture, light };
}

/** The near ring as it is drawn: where the sector took its place, with the sector's ground. The ring's trees stand on it. */
class Patched extends Heightfield {
  private readonly near: Sector;

  constructor(ring: Heightfield, near: Sector) {
    super(ring.data, ring.n, ring.size);
    this.near = near;
  }

  override sample(x: number, z: number): readonly [number, number, number] {
    const [ax, az] = this.near.at;
    return this.near.field.contains(x - ax, z - az)
      ? this.near.field.sample(x - ax, z - az)
      : super.sample(x, z);
  }
}

export const ringGround = (ring: Heightfield, near?: Sector | null): Heightfield =>
  near ? new Patched(ring, near) : ring;

/** Is this chunk of a ring, `x` and `z` its low corner, covered by the sector? */
export function covered(s: Sector | null | undefined, x: number, z: number, chunk: number): boolean {
  if (!s) return false;
  const h = s.field.size / 2;
  return x >= s.at[0] - h && x + chunk <= s.at[0] + h && z >= s.at[1] - h && z + chunk <= s.at[1] + h;
}

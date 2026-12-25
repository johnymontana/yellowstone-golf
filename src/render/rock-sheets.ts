import * as THREE from 'three';
import { pixels } from './assets.ts';
import type { Quality } from './quality.ts';

/** Pieces of cliff and debris seen from the front, two pictures each. tools/textures/rock.py makes them. */
export const SHEETS = ['columns', 'breccia', 'rhyolite', 'joints', 'ledges', 'scree', 'calcite'] as const;
export type Sheet = (typeof SHEETS)[number];

export interface RockSheets {
  /** What lies in each layer. */
  names: readonly Sheet[];
  /**
   * First a layer for each name, RGB: colour divided by its mean and halved, A: height. Then again one for each, RG: normal,
   * along the wall and up it. One texture and not two: a phone binds no more than sixteen, and the ground needs most of them.
   */
  walls: THREE.DataArrayTexture;
}

/** The sheets a hole needs and no others: a phone holds two or three of them instead of all. */
export async function rockSheets(q: Quality, names: readonly Sheet[]): Promise<RockSheets> {
  const s = q.detailSize;
  const n = s * s;
  const all = new Uint8Array(n * 4 * names.length * 2);
  await Promise.all(
    names.map(async (name, k) => {
      const [tone, form] = await Promise.all(
        ['tone', 'form'].map((part) => pixels(`textures/rock-${s}-${name}-${part}.webp`).then((i) => i.data)),
      );
      all.set(tone!, k * n * 4);
      all.set(form!, (k + names.length) * n * 4);
      for (let i = 0; i < n; i++) all[(k * n + i) * 4 + 3] = form![i * 4 + 2]!;
    }),
  );
  const walls = new THREE.DataArrayTexture(all, s, s, names.length * 2);
  walls.wrapS = walls.wrapT = THREE.RepeatWrapping;
  walls.minFilter = THREE.LinearMipmapLinearFilter;
  walls.magFilter = THREE.LinearFilter;
  walls.generateMipmaps = true;
  // They are laid along the wall already.
  walls.anisotropy = Math.min(q.anisotropy, q.tier === 'high' ? 4 : 2);
  walls.needsUpdate = true;
  return { names, walls };
}

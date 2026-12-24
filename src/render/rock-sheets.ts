import * as THREE from 'three';
import { pixels } from './assets.ts';
import type { Quality } from './quality.ts';

/** Pieces of cliff and debris seen from the front, two pictures each. tools/textures/rock.py makes them. */
export const SHEETS = ['columns', 'breccia', 'rhyolite', 'joints', 'ledges', 'scree', 'calcite'] as const;
export type Sheet = (typeof SHEETS)[number];

export interface RockSheets {
  /** What lies in each layer. */
  names: readonly Sheet[];
  /** RGB: colour divided by its mean and halved; A: height. */
  tone: THREE.DataArrayTexture;
  /** RG: normal, along the wall and up it. */
  form: THREE.DataArrayTexture;
}

/** The sheets a hole needs and no others: a phone holds two or three of them instead of all. */
export async function rockSheets(q: Quality, names: readonly Sheet[]): Promise<RockSheets> {
  const s = q.detailSize;
  const n = s * s;
  const tone = new Uint8Array(n * 4 * names.length);
  const form = new Uint8Array(n * 2 * names.length);
  await Promise.all(
    names.map(async (name, k) => {
      const [t, f] = await Promise.all(
        ['tone', 'form'].map((part) => pixels(`textures/rock-${s}-${name}-${part}.webp`).then((i) => i.data)),
      );
      tone.set(t!, k * n * 4);
      for (let i = 0; i < n; i++) {
        tone[(k * n + i) * 4 + 3] = f![i * 4 + 2]!;
        form[(k * n + i) * 2] = f![i * 4]!;
        form[(k * n + i) * 2 + 1] = f![i * 4 + 1]!;
      }
    }),
  );
  const make = (d: Uint8Array<ArrayBuffer>, format: THREE.PixelFormat) => {
    const t = new THREE.DataArrayTexture(d, s, s, names.length);
    t.format = format;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    // They are laid along the wall already.
    t.anisotropy = Math.min(q.anisotropy, q.tier === 'high' ? 4 : 2);
    t.unpackAlignment = 1;
    t.needsUpdate = true;
    return t;
  };
  return { names, tone: make(tone, THREE.RGBAFormat), form: make(form, THREE.RGFormat) };
}

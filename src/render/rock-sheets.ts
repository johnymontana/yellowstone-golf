import * as THREE from 'three';
import { pixels } from './assets.ts';
import type { Quality } from './quality.ts';

/** Order of the sheets in the strips; tools/textures/rock.py packs them this way. */
export const SHEETS = ['columns', 'buttresses', 'joints', 'ledges', 'rills'] as const;

export interface RockSheets {
  /** RGB: colour divided by its mean and halved; A: height. */
  tone: THREE.DataArrayTexture;
  /** RG: normal, along the wall and up it. */
  form: THREE.DataArrayTexture;
}

let sheets: Promise<RockSheets> | null = null;

/** Five pieces of cliff seen from the front. Fetched for the first hole that has rock, and kept. */
export function rockSheets(q: Quality): Promise<RockSheets> {
  return (sheets ??= fetchSheets(q).catch((e: unknown) => {
    // The next hole asks again.
    sheets = null;
    throw e;
  }));
}

async function fetchSheets(q: Quality): Promise<RockSheets> {
  const s = q.detailSize;
  const [tone, form] = await Promise.all(
    ['tone', 'form'].map((f) => pixels(`textures/rock-${s}-${f}.webp`).then((i) => i.data)),
  );
  const flat = new Uint8Array((form!.length / 4) * 2);
  for (let i = 0, j = 0; i < form!.length; i += 4, j += 2) {
    flat[j] = form![i]!;
    flat[j + 1] = form![i + 1]!;
    tone![i + 3] = form![i + 2]!;
  }
  const make = (d: Uint8Array<ArrayBuffer>, format: THREE.PixelFormat) => {
    const t = new THREE.DataArrayTexture(d, s, s, SHEETS.length);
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
  return { tone: make(new Uint8Array(tone!.buffer), THREE.RGBAFormat), form: make(flat, THREE.RGFormat) };
}

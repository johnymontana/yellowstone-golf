import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { httpFetcher } from '../course/hole.ts';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF>>();

/** A model from public/models, loaded once. Clone what you take from it (SkeletonUtils.clone for rigs). */
export function loadModel(name: string): Promise<GLTF> {
  let p = cache.get(name);
  if (!p) {
    cache.set(name, (p = httpFetcher(`models/${name}.glb`).then((b) => loader.parseAsync(b, ''))));
    // The next hole asks for it again.
    p.catch(() => cache.delete(name));
  }
  return p;
}

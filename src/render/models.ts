import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF>>();

/** A model from public/models, loaded once. Clone what you take from it (SkeletonUtils.clone for rigs). */
export function loadModel(name: string): Promise<GLTF> {
  let p = cache.get(name);
  if (!p) cache.set(name, (p = loader.loadAsync(new URL(`models/${name}.glb`, document.baseURI).href)));
  return p;
}

import { readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';

/** A packed model without its pictures, which need a browser. */
export async function load(name: string): Promise<GLTF> {
  const b = readFileSync(new URL(`../public/models/${name}.glb`, import.meta.url));
  const n = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + n).toString());
  for (const k of ['images', 'textures', 'samplers']) delete j[k];
  j.materials = [{}];
  for (const m of j.meshes) for (const p of m.primitives) p.material = 0;
  for (const k of ['extensionsUsed', 'extensionsRequired'])
    j[k] = (j[k] as string[] | undefined)?.filter((e) => !e.includes('texture'));
  const text = Buffer.from(JSON.stringify(j));
  const pad = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
  const head = Buffer.alloc(20);
  const rest = b.subarray(20 + n);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + pad.length + rest.length, 8);
  head.writeUInt32LE(pad.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  const all = Buffer.concat([head, pad, rest]);
  return new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(all.buffer.slice(all.byteOffset, all.byteOffset + all.length), '');
}

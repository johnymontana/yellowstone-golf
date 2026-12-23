#!/usr/bin/env node
/**
 * Shrink a GLB from Blender for the web: node tools/models/pack.mjs in.glb public/models/out.glb [--tex=1024] [--quality=85] [--keep-names]
 * Welds, prunes, resizes textures to WebP, quantises and compresses with meshopt. Loaded by src/render/models.ts.
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { statSync } from 'node:fs';

const [src, dst, ...flags] = process.argv.slice(2);
const opt = (k, d) => flags.find((f) => f.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const tex = Number(opt('tex', 1024));
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(src);
await doc.transform(
  dedup(),
  weld(),
  resample(),
  prune({ keepAttributes: true, keepLeaves: true }),
  textureCompress({
    encoder: sharp,
    targetFormat: 'webp',
    resize: [tex, tex],
    quality: Number(opt('quality', 85)),
  }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(dst, doc);
const tris = doc
  .getRoot()
  .listMeshes()
  .flatMap((m) => m.listPrimitives())
  .reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);
console.log(
  `${dst}: ${Math.round(statSync(dst).size / 1024)} KB (from ${Math.round(statSync(src).size / 1024)}), ${Math.round(tris)} triangles`,
);

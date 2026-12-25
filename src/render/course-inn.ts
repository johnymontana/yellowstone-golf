/** The Old Faithful Inn on its mapped footprint, and the flags on its widow's walk. Model: tools/blender/course_inn.py. */
import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { Hole } from '../course/hole.ts';
import type { XZ } from '../course/types.ts';
import { attach } from './shared.ts';
import type { P3 } from './course-parts.ts';

/** Hoist corners of the flags in the model's frame, printed by the Blender script. */
const STAFFS: readonly P3[] = [
  [-1.64, 32.03, -20.86],
  [3.51, 30.83, -22.01],
  [8.66, 30.83, -23.16],
  [13.81, 30.83, -24.31],
  [18.97, 30.83, -25.47],
  [24.12, 32.03, -26.62],
];
/** Middle of the porch in the model's frame, and how far the ground there lies above the model's zero. */
const PORCH = [7.1, -44.5, 0.6] as const;

/** Two flags side by side: the Stars and Stripes, and a plain blue one bordered in white and red. */
function flagSheet(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  for (let i = 0; i < 13; i++) {
    g.fillStyle = i % 2 ? '#d9d6cc' : '#8d1c28';
    g.fillRect(0, (i * 128) / 13, 256, 128 / 13 + 1);
  }
  g.fillStyle = '#23284d';
  g.fillRect(0, 0, 102, (128 * 7) / 13);
  g.fillStyle = '#d9d6cc';
  for (let j = 0; j < 9; j++) {
    for (let i = 0; i < (j % 2 ? 5 : 6); i++) {
      g.beginPath();
      g.arc((i + (j % 2 ? 1 : 0.5)) * 17, 5 + j * 7.4, 2.1, 0, 7);
      g.fill();
    }
  }
  g.fillStyle = '#8a1f2a';
  g.fillRect(256, 0, 256, 128);
  g.fillStyle = '#d9d6cc';
  g.fillRect(264, 8, 240, 112);
  g.fillStyle = '#27356e';
  g.fillRect(272, 16, 224, 96);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const NX = 14;
const NY = 5;

function flags(): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const pos: number[] = [];
  const cloth: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  STAFFS.forEach((s, k) => {
    const tall = k === 0 || k === STAFFS.length - 1;
    const [fly, hoist] = tall ? [2.9, 1.55] : [2.2, 1.3];
    const o = pos.length / 3;
    for (let j = 0; j <= NY; j++) {
      for (let i = 0; i <= NX; i++) {
        pos.push(...s);
        cloth.push((i / NX) * fly, (-j / NY) * hoist, k * 2.4, fly);
        uv.push(i / NX / 2 + (k % 2 ? 0.5 : 0), 1 - j / NY);
        if (i && j) {
          const a = o + j * (NX + 1) + i;
          idx.push(a - NX - 2, a - 1, a - NX - 1, a - NX - 1, a - 1, a);
        }
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
  g.setAttribute('aCloth', new THREE.Float32BufferAttribute(cloth, 4));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  const m = attach(
    new THREE.MeshStandardMaterial({ map: flagSheet(), roughness: 0.85, side: THREE.DoubleSide }),
    {
      baked: false,
      key: 'innflag',
      patch: (s) => {
        s.vertexShader = s.vertexShader
          .replace(
            '#include <common>',
            '#include <common>\nattribute vec4 aCloth; uniform float uTime; uniform vec3 uWind;',
          )
          .replace(
            '#include <beginnormal_vertex>',
            /* glsl */ `
          float fSpeed = length(uWind.xz);
          vec2 fAlong = fSpeed > 0.05 ? uWind.xz / fSpeed : vec2(1.0, 0.0);
          float fly = clamp(fSpeed / 5.0, 0.12, 0.96);
          float fT = uTime * (3.0 + fSpeed * 0.9) + aCloth.z;
          float fF = aCloth.x / aCloth.w;
          float fW = fF * (0.10 + 0.20 * fly);
          float fPh = aCloth.x * 3.4 - fT + aCloth.y * 0.7;
          float side = sin(fPh) * fW + sin(fPh * 0.43 + 1.3) * fW * 0.8;
          float dSide = cos(fPh) * 3.4 * fW + cos(fPh * 0.43 + 1.3) * 1.46 * fW * 0.8;
          vec3 fDir = normalize(vec3(fAlong.x * fly, fly - 1.0, fAlong.y * fly));
          vec3 fSide = vec3(-fAlong.y, 0.0, fAlong.x);
          vec3 objectNormal = normalize(fSide - fDir * dSide);`,
          )
          .replace(
            '#include <begin_vertex>',
            'vec3 transformed = position + fDir * aCloth.x + fSide * side + vec3(0.0, aCloth.y, 0.0);',
          );
        s.fragmentShader = s.fragmentShader
          .replace('#include <map_fragment>', 'diffuseColor.rgb *= texture2D(map, vMapUv).rgb;')
          .replace(
            '#include <aomap_fragment>',
            `#include <aomap_fragment>
         reflectedLight.directDiffuse += diffuseColor.rgb * diffuseColor.rgb * uSunColor * max(-dot(normal, (viewMatrix * vec4(uSunDir, 0.0)).xyz), 0.0) * 0.3;`,
          );
      },
    },
  );
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * Stain on the timber: walls in warm brown, roofs a dark weathered brown of nearly the same depth. In the model a roof is
 * three times as bright as the wall under it, and with the sky on it the house fell apart into pale sheets and black holes.
 */
const STAIN = { roof: [0.62, 0.5, 0.4], skirt: [0.46, 0.35, 0.26], wall: [1.9, 1.85, 1.7] } as const;

/** Shingles that look up are roof, those of the steep skirt round the wings lie between, the others are wall. */
export function stain(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const [normal, old] = [g.getAttribute('normal'), g.getAttribute('color')];
  const color = new THREE.Float32BufferAttribute(new Float32Array(normal.count * 3), 3);
  for (let i = 0; i < normal.count; i++) {
    const up = normal.getY(i);
    const t = STAIN[up > 0.45 ? 'roof' : up > 0.25 ? 'skirt' : 'wall'];
    color.setXYZ(i, old.getX(i) * t[0], old.getY(i) * t[1], old.getZ(i) * t[2]);
  }
  return g.clone().setAttribute('color', color);
}

/** The model is north-up around the middle of the footprint's bounding box. */
export function placeInn(
  model: GLTF,
  hole: Hole,
  poly: XZ[],
  mats: Record<string, THREE.Material>,
): { group: THREE.Group; walls: THREE.Mesh[]; dispose(): void } {
  const xs = poly.map((p) => p[0]);
  const zs = poly.map((p) => p[1]);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2;
  const z = (Math.min(...zs) + Math.max(...zs)) / 2;
  const group = new THREE.Group();
  let shingles: THREE.BufferGeometry | undefined;
  group.position.set(x, hole.ground.height(x + PORCH[0], z + PORCH[1]) - PORCH[2], z);
  model.scene.updateMatrixWorld(true);
  model.scene.traverse((n) => {
    const s = n as THREE.Mesh;
    if (!s.isMesh) return;
    const m = new THREE.Mesh(s.geometry, mats[s.name] ?? mats.wood);
    if (s.name === 'shingle') m.geometry = shingles = stain(s.geometry);
    m.applyMatrix4(s.matrixWorld);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  });
  const walls = group.children.slice() as THREE.Mesh[];
  const cloth = flags();
  group.add(cloth);
  return {
    group,
    walls,
    dispose() {
      shingles?.dispose();
      cloth.geometry.dispose();
      cloth.material.map?.dispose();
      cloth.material.dispose();
    },
  };
}

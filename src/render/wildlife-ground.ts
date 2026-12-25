/**
 * What ties the animals to the ground. The live shadow map only covers the player's surroundings, so each herd
 * gets its own picture of itself as the sun sees it, laid over the land it stands on; and every animal darkens
 * the grass right under it.
 */
import * as THREE from 'three';
import { COMMON_GLSL, shared } from './shared.ts';
import { SKIN, SKIN_HEAD, type CoatUniforms } from './wildlife-body.ts';
import type { Ground } from './wildlife-motion.ts';

/** Multiplies the ground by `shade`, before haze and water come over it. Moved a little toward the eye, so level-of-detail steps of the land cannot cover it. */
const VERTEX_TAIL = /* glsl */ `
vec4 mv = viewMatrix * vec4(p, 1.0);
vWorld = p;
mv.xyz *= 1.0 - min(0.0045, 0.35 / max(length(mv.xyz), 1.0)) - 0.02 / max(length(mv.xyz), 1.0);
gl_Position = projectionMatrix * mv;
`;
/** Share of the light on the ground that comes from the sky, per channel. */
export const AMBIENT = /* glsl */ `
vec3 skyMean() {
  vec3 s = textureLod(uSkyMap, skyUv(vec3(0.0, 1.0, 0.0)), 6.0).rgb * 0.34;
  s += textureLod(uSkyMap, skyUv(normalize(vec3(1.0, 0.9, 0.0))), 6.0).rgb * 0.165;
  s += textureLod(uSkyMap, skyUv(normalize(vec3(-1.0, 0.9, 0.0))), 6.0).rgb * 0.165;
  s += textureLod(uSkyMap, skyUv(normalize(vec3(0.0, 0.9, 1.0))), 6.0).rgb * 0.165;
  s += textureLod(uSkyMap, skyUv(normalize(vec3(0.0, 0.9, -1.0))), 6.0).rgb * 0.165;
  return s;
}
`;

function multiply(
  vertex: string,
  fragment: string,
  uniforms: Record<string, THREE.IUniform>,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, ...uniforms },
    vertexShader: vertex,
    fragmentShader: fragment,
    depthWrite: false,
    // Drawn with the solid things, after the land and before the animals.
    transparent: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.SrcColorFactor,
  });
}

const POSTS = 56;

export class HerdShade {
  readonly mesh: THREE.Mesh;
  private readonly target: THREE.WebGLRenderTarget;
  private readonly camera = new THREE.OrthographicCamera();
  private readonly toLight = new THREE.Matrix4();
  private readonly pos: THREE.BufferAttribute;
  private readonly nor: THREE.BufferAttribute;
  private readonly material: THREE.ShaderMaterial;
  private cx = NaN;
  private cz = NaN;
  private side = 0;
  private readonly ground: Ground;

  constructor(width: number, samples: number, ground: Ground) {
    this.ground = ground;
    // The lower the sun, the flatter the picture it has of the herd.
    const low = shared.uSunDir.value.y;
    const tall = low < 0.3 ? 4 : low < 0.62 ? 2 : 1;
    this.target = new THREE.WebGLRenderTarget(width, width / tall, {
      depthBuffer: false,
      samples,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    const g = new THREE.PlaneGeometry(1, 1, POSTS, POSTS);
    this.pos = g.getAttribute('position') as THREE.BufferAttribute;
    this.nor = g.getAttribute('normal') as THREE.BufferAttribute;
    this.material = multiply(
      /* glsl */ `varying vec3 vWorld; varying vec3 vN; varying vec2 vUvL; varying float vEdge; uniform mat4 uToLight;
      void main() {
        vec3 p = position;
        vN = normal;
        vUvL = (uToLight * vec4(p, 1.0)).xy * 0.5 + 0.5;
        vEdge = max(abs(uv.x - 0.5), abs(uv.y - 0.5)) * 2.0;
        ${VERTEX_TAIL}
      }`,
      /* glsl */ `varying vec3 vWorld; varying vec3 vN; varying vec2 vUvL; varying float vEdge; uniform sampler2D uMask;
      ${COMMON_GLSL}
      ${AMBIENT}
      void main() {
        float k = texture2D(uMask, vUvL).r * (1.0 - liveShadow(vWorld.xz)) * (1.0 - smoothstep(0.92, 1.0, vEdge));
        if (k < 0.004) discard;
        vec3 baked = bakedLight(vWorld.xz);
        vec3 sun = uSunColor * 0.3183 * max(dot(normalize(vN), uSunDir), 0.0) * baked.r * cloudShade(vWorld.xz);
        vec3 sky = skyMean() * baked.g;
        vec3 left = sky / (sky + sun + 1e-5);
        float clear = exp(-uHaze.y * length(vWorld - cameraPosition));
        gl_FragColor = vec4(mix(vec3(1.0), left, k * clear), 1.0);
      }`,
      { uMask: { value: this.target.texture }, uToLight: { value: this.toLight } },
    );
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 5;
  }

  /** Take the picture of `scene` and lay it on the ground around (x, z). `reach` = radius that holds every animal. */
  update(
    r: THREE.WebGLRenderer,
    scene: THREE.Scene,
    x: number,
    z: number,
    reach: number,
    tall: number,
  ): void {
    const d = shared.uSunDir.value;
    const throwLen = Math.min((tall * Math.hypot(d.x, d.z)) / Math.max(d.y, 0.05), 24);
    const side = Math.ceil((reach + throwLen + 2) / 6) * 12;
    if (Math.abs(x - this.cx) > 4 || Math.abs(z - this.cz) > 4 || side !== this.side || Number.isNaN(this.cx))
      this.drape(Math.round(x / 2) * 2, Math.round(z / 2) * 2, side);
    const c = this.camera;
    const half = side / 2;
    const y = this.ground(this.cx, this.cz);
    const up = (half * d.y + (tall + 6) * Math.hypot(d.x, d.z)) * 1.02;
    c.left = -half;
    c.right = half;
    c.top = up;
    c.bottom = -up;
    c.near = 1;
    c.far = 800;
    c.updateProjectionMatrix();
    c.position.set(this.cx + d.x * 400, y + d.y * 400, this.cz + d.z * 400);
    c.lookAt(this.cx, y, this.cz);
    c.updateMatrixWorld();
    this.toLight.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    const was = r.getRenderTarget();
    const tone = r.toneMapping;
    const color = r.getClearColor(CLEAR);
    const alpha = r.getClearAlpha();
    r.toneMapping = THREE.NoToneMapping;
    r.setClearColor(0x000000, 1);
    r.setRenderTarget(this.target);
    r.clear();
    r.render(scene, c);
    r.setRenderTarget(was);
    r.setClearColor(color, alpha);
    r.toneMapping = tone;
  }

  private drape(x: number, z: number, side: number): void {
    this.cx = x;
    this.cz = z;
    this.side = side;
    const n = POSTS + 1;
    const h = this.ground;
    const e = side / POSTS / 2;
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const px = x + (i / POSTS - 0.5) * side;
        // The plane's rows run towards -y; laid down they run towards +z, so its faces look up.
        const pz = z + (j / POSTS - 0.5) * side;
        this.pos.setXYZ(j * n + i, px, h(px, pz), pz);
        const gx = (h(px + e, pz) - h(px - e, pz)) / (2 * e);
        const gz = (h(px, pz + e) - h(px, pz - e)) / (2 * e);
        const k = 1 / Math.hypot(gx, 1, gz);
        this.nor.setXYZ(j * n + i, -gx * k, k, -gz * k);
      }
    }
    this.pos.needsUpdate = true;
    this.nor.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.target.dispose();
  }
}
const CLEAR = new THREE.Color();

/** Plain white silhouettes for the picture above. */
export function silhouette(u: CoatUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: u as unknown as Record<string, THREE.IUniform>,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
    vertexShader: `${SKIN_HEAD}\nvoid main() { ${SKIN} gl_Position = projectionMatrix * viewMatrix * vec4(animalP, 1.0); }`,
    fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }',
  });
}

/** Soft dark patch under each animal: the sky it hides from the grass. */
export class Underfoot {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly tilt: THREE.InstancedBufferAttribute;
  private n = 0;

  constructor(most: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1]), 3),
    );
    g.setIndex([0, 2, 1, 0, 3, 2]);
    this.at = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(
      THREE.DynamicDrawUsage,
    );
    this.tilt = new THREE.InstancedBufferAttribute(new Float32Array(most * 4), 4).setUsage(
      THREE.DynamicDrawUsage,
    );
    g.setAttribute('aAt', this.at);
    g.setAttribute('aTilt', this.tilt);
    this.mesh = new THREE.Mesh(
      g,
      multiply(
        /* glsl */ `attribute vec4 aAt; attribute vec4 aTilt; varying vec3 vWorld; varying vec2 vQ;
        void main() {
          float c = cos(aAt.w), s = sin(aAt.w);
          vec2 q = position.xz * aTilt.xy;
          vec3 p = aAt.xyz + vec3(q.x * c + q.y * s, 0.0, -q.x * s + q.y * c);
          p.y += dot(p.xz - aAt.xz, aTilt.zw);
          vQ = position.xz;
          ${VERTEX_TAIL}
        }`,
        /* glsl */ `varying vec3 vWorld; varying vec2 vQ;
        ${COMMON_GLSL}
        void main() {
          float r = length(vQ);
          if (r > 1.0) discard;
          float k = (1.0 - r) * (1.0 - r) * (1.0 + 2.0 * r);
          float clear = exp(-uHaze.y * length(vWorld - cameraPosition));
          gl_FragColor = vec4(vec3(1.0 - 0.5 * k * clear), 1.0);
        }`,
        {},
      ),
    );
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 5;
  }

  clear(): void {
    this.n = 0;
  }

  /** Length and width are half sizes along and across the animal; gx, gz the slope there. */
  push(
    x: number,
    y: number,
    z: number,
    psi: number,
    length: number,
    width: number,
    gx: number,
    gz: number,
  ): void {
    this.at.setXYZW(this.n, x, y, z, psi);
    this.tilt.setXYZW(this.n++, length, width, gx, gz);
  }

  flush(): void {
    this.mesh.geometry.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    this.at.needsUpdate = true;
    this.tilt.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

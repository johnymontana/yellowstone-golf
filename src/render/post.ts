import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { Quality } from './quality.ts';

const VERT = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DOWN = /* glsl */ `varying vec2 vUv; uniform sampler2D uMap; uniform vec2 uPx; uniform float uFirst;
void main() {
  vec3 s = vec3(0.0); float ws = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = min(texture2D(uMap, vUv + vec2(x, y) * uPx * 1.2).rgb, vec3(80.0));
    // Karis weight on the first step keeps single bright pixels from flickering.
    float w = (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
    w *= mix(1.0, 1.0 / (1.0 + max(c.r, max(c.g, c.b))), uFirst);
    s += c * w; ws += w;
  }
  gl_FragColor = vec4(s / ws, 1.0);
}`;
const UP = /* glsl */ `varying vec2 vUv; uniform sampler2D uMap; uniform vec2 uPx;
void main() {
  vec3 s = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    s += texture2D(uMap, vUv + vec2(x, y) * uPx).rgb * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0);
  gl_FragColor = vec4(s / 16.0, 0.62);
}`;
const FINAL = /* glsl */ `varying vec2 vUv; uniform sampler2D uMap, uBloom; uniform float uExposure, uBloomAmt, uTime, uFade; uniform vec2 uPx;
vec3 agx(vec3 c) {
  // AgX (T. Sobotka); polynomial fit of the default contrast by B. Wrensch, MIT.
  const mat3 I = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051, 0.0784335999999992, 0.878468636469772, 0.0784336, 0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 O = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438, -0.0980208811401368, 1.15190312990417, -0.0980434501171241, -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  c = I * c;
  c = clamp((log2(max(c, vec3(1e-10))) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 x2 = c * c, x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  // Look: a little more contrast and chroma than the neutral base.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = pow(max(c, 0.0), vec3(1.16));
  c = l + (c - l) * 1.24;
  return max(O * c, 0.0);
}
void main() {
  vec3 c = texture2D(uMap, vUv).rgb;
  c = mix(c, texture2D(uBloom, vUv).rgb, uBloomAmt);
  vec2 q = vUv - 0.5;
  c *= 1.0 - dot(q, q) * 0.32;
  c = agx(c * uExposure);
  // Patterson's shaded relief: warm lights, cool shadows.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= mix(vec3(0.972, 0.99, 1.045), vec3(1.022, 1.003, 0.965), smoothstep(0.08, 0.75, l));
  c *= uFade;
  // AgX leaves display-encoded values. Dither hides sky banding.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  gl_FragColor = vec4(c + n / 255.0, 1.0);
}`;

/** Scene → HDR target → bloom → AgX → screen. */
export class Post {
  readonly target: THREE.WebGLRenderTarget;
  exposure = 0.7;
  fade = 1;
  private readonly chain: THREE.WebGLRenderTarget[] = [];
  private readonly quad = new FullScreenQuad();
  private readonly down = this.mat(DOWN, {
    uMap: { value: null },
    uPx: { value: new THREE.Vector2() },
    uFirst: { value: 0 },
  });
  private readonly up = this.mat(UP, { uMap: { value: null }, uPx: { value: new THREE.Vector2() } });
  private readonly final = this.mat(FINAL, {
    uMap: { value: null },
    uBloom: { value: null },
    uExposure: { value: 1 },
    uBloomAmt: { value: 0.05 },
    uTime: { value: 0 },
    uFade: { value: 1 },
    uPx: { value: new THREE.Vector2() },
  });

  constructor(q: Quality) {
    this.target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: q.msaa });
    this.up.blending = THREE.NormalBlending;
    this.up.transparent = true;
    if (q.bloom)
      for (let i = 0; i < 6; i++)
        this.chain.push(new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }));
    this.final.uniforms.uBloomAmt!.value = q.bloom ? 0.055 : 0;
  }

  private mat(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader,
      uniforms,
      depthTest: false,
      depthWrite: false,
    });
  }

  setSize(w: number, h: number): void {
    this.target.setSize(w, h);
    this.chain.forEach((t, i) => t.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1))));
  }

  render(r: THREE.WebGLRenderer): void {
    const pass = (m: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) => {
      this.quad.material = m;
      r.setRenderTarget(to);
      this.quad.render(r);
    };
    const auto = r.autoClear;
    r.autoClear = false;
    let src = this.target;
    this.chain.forEach((t, i) => {
      this.down.uniforms.uMap!.value = src.texture;
      this.down.uniforms.uPx!.value.set(1 / src.width, 1 / src.height);
      this.down.uniforms.uFirst!.value = i ? 0 : 1;
      pass(this.down, t);
      src = t;
    });
    for (let i = this.chain.length - 1; i > 0; i--) {
      const from = this.chain[i]!;
      this.up.uniforms.uMap!.value = from.texture;
      this.up.uniforms.uPx!.value.set(1 / from.width, 1 / from.height);
      pass(this.up, this.chain[i - 1]!);
    }
    const u = this.final.uniforms;
    u.uMap!.value = this.target.texture;
    u.uBloom!.value = (this.chain[0] ?? this.target).texture;
    u.uExposure!.value = this.exposure;
    u.uFade!.value = this.fade;
    pass(this.final, null);
    r.autoClear = auto;
  }
}

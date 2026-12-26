/**
 * Help drawn on the course as if with a stick of chalk: the aim line on the ground with the flight above it, the
 * area where the ball should land, the target, and on greens a slope grid with beads that run downhill.
 * Everything takes the light of the scene and hides behind hills; only the target shows faintly through them.
 */
import * as THREE from 'three';
import type { World } from './world.ts';
import type { GuidesActor } from './types.ts';
import type { Hole } from '../course/hole.ts';
import type { XZ } from '../course/types.ts';
import type { V3 } from '../physics/types.ts';
import { cup } from './course.ts';
import { COMMON_GLSL, shared } from './shared.ts';

/** The ring holds two shots in three: 1.5 standard deviations of a spread in two dimensions. */
const RING = 1.5;
/** Length of the line on the ground that only shows which way a shot sets off, metres. */
const WAY = 24;
/** Bead speed for a 1% slope, m/s. */
const BEAD = 0.15;
const CELL = 0.5;
const HALF = 4;

const own = { uView: { value: new THREE.Vector3(1280, 720, 1) } };

/** Depth of a point nearer to the eye than the vertex really is: the ground mesh far away is metres coarse. */
const HEAD = /* glsl */ `
uniform vec3 uView;
varying vec3 vRay;
float nearer(vec4 mv, float w) {
  float far = length(mv.xyz);
  vec4 n = projectionMatrix * vec4(mv.xyz * (1.0 - min((0.03 + 0.006 * far) / max(far, 0.05), 0.35)), 1.0);
  return n.z / n.w * w;
}`;
const CHALK = /* glsl */ `
${COMMON_GLSL}
varying vec3 vRay;
/** Chalk in the light of the day, so it is as bright at dusk as the ground is. */
vec3 chalk(vec3 c) {
  vec2 xz = (cameraPosition + vRay).xz;
  vec3 light = 0.318 * uSunColor * (0.34 + 0.46 * bakedLight(xz).r * cloudShade(xz)) + textureLod(uSkyMap, vec2(0.5, 0.9), 6.0).rgb * 0.9;
  return mix(c * light, aerial(c * light, vRay), 0.6);
}`;

/** A line of constant width on screen through up to `max` points. */
class Line {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pos: THREE.BufferAttribute;
  private readonly dir: THREE.BufferAttribute;
  private readonly at: THREE.BufferAttribute;
  private readonly max: number;
  private n = 0;
  private len = 0;
  private walked = 0;
  private readonly last = new THREE.Vector3();

  constructor(max: number, o: { width: number; dash: number; fill: number; alpha: number; edge: number }) {
    this.max = max;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(max * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.dir = new THREE.BufferAttribute(new Float32Array(max * 6), 3).setUsage(THREE.DynamicDrawUsage);
    this.at = new THREE.BufferAttribute(new Float32Array(max * 6), 3).setUsage(THREE.DynamicDrawUsage);
    const idx: number[] = [];
    for (let i = 0; i < max - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    g.setAttribute('position', this.pos);
    g.setAttribute('aDir', this.dir);
    g.setAttribute('aAt', this.at);
    g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      uniforms: {
        ...shared,
        ...own,
        uLine: { value: new THREE.Vector4(o.width, o.dash, o.fill, o.alpha) },
        uShow: { value: 0 },
        uEdge: { value: o.edge },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aDir; attribute vec3 aAt;
        uniform vec4 uLine;
        varying vec3 vAt;
        ${HEAD}
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vRay = mv.xyz * mat3(viewMatrix);
          vec4 a = projectionMatrix * mv;
          vec4 b = projectionMatrix * (modelViewMatrix * vec4(position + aDir * 0.05, 1.0));
          vec2 d = (b.xy / max(b.w, 0.02) - a.xy / max(a.w, 0.02)) * uView.xy;
          d = dot(d, d) > 1e-9 ? normalize(d) : vec2(0.0, 1.0);
          float w = uLine.x * uView.z;
          a.xy += vec2(-d.y, d.x) * aAt.y * w * 2.0 / uView.xy * a.w;
          a.z = nearer(mv, a.w);
          vAt = aAt;
          gl_Position = a;
        }`,
      fragmentShader: /* glsl */ `
        ${CHALK}
        uniform vec4 uLine; uniform float uShow, uEdge;
        varying vec3 vAt;
        void main() {
          // Half the ribbon is chalk, the rest a dark edge that holds it against pale ground.
          float e = abs(vAt.y);
          float core = 1.0 - smoothstep(0.34, 0.56, e);
          float rim = 1.0 - smoothstep(0.7, 1.0, e);
          float on = 1.0, by = 1.0;
          if (uLine.y > 0.0) {
            float p = vAt.x / uLine.y;
            float f = fwidth(p);
            float q = abs(fract(p) - 0.5) * 2.0;
            float far = smoothstep(0.35, 0.8, f);
            on = mix(1.0 - smoothstep(uLine.z - f - 0.04, uLine.z + f + 0.04, q), uLine.z, far);
            // The dark edge goes round the ends of a dash too.
            by = mix(1.0 - smoothstep(uLine.z + 3.0 * f - 0.04, uLine.z + 5.0 * f + 0.04, q), uLine.z, far);
          }
          float a = uShow * uLine.w * vAt.z;
          float white = core * on;
          float dark = rim * by * uEdge * (1.0 - white);
          vec3 c = mix(vec3(0.012), chalk(vec3(0.93, 0.92, 0.87)), white / max(white + dark, 1e-3));
          float k = (white + dark) * a;
          if (k < 0.004) discard;
          gl_FragColor = vec4(c, k);
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 4;
  }

  begin(o: V3): void {
    this.n = 0;
    this.len = this.walked = 0;
    this.mesh.position.set(o[0], o[1], o[2]);
  }

  /** `fade` scales the chalk here. */
  add(x: number, y: number, z: number, fade: number): void {
    if (this.n >= this.max) return;
    const o = this.mesh.position;
    const a = x - o.x;
    const b = y - o.y;
    const c = z - o.z;
    if (this.n) {
      const d = Math.hypot(a - this.last.x, b - this.last.y, c - this.last.z);
      if (d < 1e-4) return;
      this.walked += d;
      // Dashes grow with distance, so they read as dashes all the way out.
      this.len += d / (1 + this.walked * 0.05);
    }
    this.last.set(a, b, c);
    const i = this.n++;
    const p = this.pos.array as Float32Array;
    const t = this.at.array as Float32Array;
    for (let s = 0; s < 2; s++) {
      const k = (i * 2 + s) * 3;
      p[k] = a;
      p[k + 1] = b;
      p[k + 2] = c;
      t[k] = this.len;
      t[k + 1] = s ? -1 : 1;
      t[k + 2] = fade;
    }
  }

  end(): void {
    const p = this.pos.array as Float32Array;
    const d = this.dir.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      const a = Math.max(i - 1, 0) * 6;
      const b = Math.min(i + 1, this.n - 1) * 6;
      const x = p[b]! - p[a]!;
      const y = p[b + 1]! - p[a + 1]!;
      const z = p[b + 2]! - p[a + 2]!;
      const l = Math.hypot(x, y, z) || 1;
      for (let s = 0; s < 2; s++) {
        const k = i * 6 + s * 3;
        d[k] = x / l;
        d[k + 1] = y / l;
        d[k + 2] = z / l;
      }
    }
    this.pos.needsUpdate = this.dir.needsUpdate = this.at.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, Math.max(this.n - 1, 0) * 6);
  }

  set show(v: number) {
    this.mesh.material.uniforms.uShow!.value = v;
    this.mesh.visible = v > 0.01 && this.n > 1;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

const RINGS = 9;
const SPOKES = 72;

/** Ellipse laid over the ground. */
class Landing {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly pos: THREE.BufferAttribute;

  constructor() {
    const g = new THREE.BufferGeometry();
    const n = (RINGS + 1) * (SPOKES + 1);
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const at = new Float32Array(n * 2);
    const idx: number[] = [];
    for (let j = 0, o = 0; j <= RINGS; j++) {
      for (let i = 0; i <= SPOKES; i++, o++) {
        const a = (i / SPOKES) * Math.PI * 2;
        // Beyond the line is room for its dark rim, which from low down is wide for a flat ellipse.
        const r = j < RINGS ? (j / (RINGS - 1)) * 1.06 : 1.9;
        at[o * 2] = Math.cos(a) * r;
        at[o * 2 + 1] = Math.sin(a) * r;
        if (j && i) idx.push(o - SPOKES - 2, o - 1, o - SPOKES - 1, o - SPOKES - 1, o - 1, o);
      }
    }
    g.setAttribute('position', this.pos);
    g.setAttribute('aAt', new THREE.BufferAttribute(at, 2));
    g.setIndex(idx);
    const m = new THREE.ShaderMaterial({
      uniforms: { ...shared, ...own, uShow: { value: 0 } },
      vertexShader: /* glsl */ `
        attribute vec2 aAt; varying vec2 vAt;
        ${HEAD}
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vRay = mv.xyz * mat3(viewMatrix);
          vAt = aAt;
          gl_Position = projectionMatrix * mv;
          gl_Position.z = nearer(mv, gl_Position.w);
        }`,
      fragmentShader: /* glsl */ `
        ${CHALK}
        uniform float uShow; uniform vec3 uView;
        varying vec2 vAt;
        void main() {
          float r = length(vAt);
          float f = max(fwidth(r), 1e-4) * uView.z;
          float d = abs(r - 1.0) / f;
          float ring = 1.0 - smoothstep(0.8, 1.6, d);
          float rim = (1.0 - smoothstep(2.2, 3.4, d)) * 0.85 * smoothstep(1.9, 1.7, r);
          float mid = 1.0 - smoothstep(0.7, 1.5, r / f * 0.35);
          float fill = (1.0 - smoothstep(0.985, 1.0, r)) * (0.10 + 0.07 * r * r);
          float white = max(max(ring, mid), fill);
          float a = max(white, rim * (1.0 - white)) * uShow;
          if (a < 0.004) discard;
          vec3 c = mix(vec3(0.012), chalk(vec3(0.93, 0.92, 0.87)), white / max(max(white, rim * (1.0 - white)), 1e-3));
          gl_FragColor = vec4(c, a);
        }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 4;
  }

  lay(hole: Hole, at: V3, along: number, across: number, deg: number): void {
    const a = (deg * Math.PI) / 180;
    const fx = Math.sin(a) * along;
    const fz = -Math.cos(a) * along;
    const rx = Math.cos(a) * across;
    const rz = Math.sin(a) * across;
    const q = this.mesh.geometry.getAttribute('aAt').array as Float32Array;
    const p = this.pos.array as Float32Array;
    const y0 = hole.ground.height(at[0], at[2]);
    this.mesh.position.set(at[0], y0, at[2]);
    for (let i = 0; i < p.length / 3; i++) {
      const u = q[i * 2]!;
      const v = q[i * 2 + 1]!;
      const x = u * fx + v * rx;
      const z = u * fz + v * rz;
      p[i * 3] = x;
      p[i * 3 + 1] = hole.ground.height(at[0] + x, at[2] + z) - y0;
      p[i * 3 + 2] = z;
    }
    this.pos.needsUpdate = true;
  }

  set show(v: number) {
    this.mesh.material.uniforms.uShow!.value = v;
    this.mesh.visible = v > 0.01;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** Metres from the flag within which the target is the flag. */
const AT_PIN = 2;
/** Top of the flag above the green. */
const FLAG = 2.13;

/**
 * The target: a chalk ring on the ground and, from afar, a slim staff with a lozenge of fixed size on screen above it. At
 * the flag the lozenge floats over the cloth and nothing is drawn on the hole. For a putt it is a flat white lozenge on the
 * turf, pointing away from the ball: solid where the hole is dark, so nobody takes the one for the other.
 */
class Mark {
  readonly object = new THREE.Group();
  private readonly ground: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly flat: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly staff: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly ghost: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly n = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly turn = new THREE.Quaternion();
  private readonly dir = new THREE.Vector3();
  private readonly staffAt = { uMid: { value: 39 }, uStem: { value: 1 } };
  private putt = false;
  private pin = false;

  constructor() {
    const material = (
      uniforms: Record<string, THREE.IUniform>,
      frag: string,
      vert: string,
      depthTest = true,
    ) =>
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...own, uShow: { value: 0 }, ...uniforms },
        vertexShader: vert,
        fragmentShader: frag,
        transparent: true,
        depthWrite: false,
        depthTest,
        side: THREE.DoubleSide,
      });
    const lying = (shape: string) =>
      new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
        material(
          { uHole: { value: 0 } },
          /* glsl */ `
          ${CHALK}
          uniform float uShow, uHole; uniform vec3 uView; varying vec2 vAt;
          void main() {
            float white, rim;
            ${shape}
            float a = max(white, rim * (1.0 - white));
            if (a * uShow < 0.004) discard;
            gl_FragColor = vec4(mix(vec3(0.012), chalk(vec3(0.95, 0.94, 0.88)), white / a), a * uShow);
          }`,
          /* glsl */ `
          varying vec2 vAt;
          ${HEAD}
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vRay = mv.xyz * mat3(viewMatrix);
            vAt = position.xz;
            gl_Position = projectionMatrix * mv;
            gl_Position.z = nearer(mv, gl_Position.w);
          }`,
        ),
      );
    this.ground = lying(/* glsl */ `
      float r = length(vAt);
      float f = max(fwidth(r), 0.012);
      float ring = 1.0 - smoothstep(0.07, 0.07 + f, abs(r - 0.68));
      float dot0 = (1.0 - uHole) * (1.0 - smoothstep(0.13, 0.13 + f, r));
      white = max(ring, dot0);
      rim = 0.82 * (1.0 - smoothstep(0.06, 0.2 + f, min(abs(r - 0.68) - 0.07, r - 0.13 + uHole)));`);
    this.flat = lying(/* glsl */ `
      float d = abs(vAt.x) + abs(vAt.y);
      float f = max(fwidth(d), 1e-3);
      white = smoothstep(0.7 + f * 0.5, 0.7 - f * 0.5, d);
      rim = 0.85 * smoothstep(1.0, 1.0 - f, d);`);
    const g = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
    const stem = (depthTest: boolean, k: number) =>
      new THREE.Mesh(
        g,
        material(
          { uK: { value: k }, ...this.staffAt },
          /* glsl */ `
          ${CHALK}
          uniform float uShow, uK, uMid, uStem; varying vec2 vPx;
          float box(vec2 p, vec2 b) { vec2 d = abs(p) - b; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0); }
          void main() {
            // Pixels from the foot: a thin line up to a small open lozenge.
            vec2 q = vPx - vec2(0.0, uMid);
            float loz = abs((abs(q.x) + abs(q.y)) * 0.7071 - 4.6) - 1.0;
            float line = box(vPx - vec2(0.0, 18.0), vec2(0.55, 14.5)) + (1.0 - uStem) * 99.0;
            float d = min(loz, line);
            float white = 1.0 - smoothstep(-0.4, 0.6, d);
            float rim = 0.85 * (1.0 - smoothstep(1.2, 2.8, d));
            float a = max(white, rim * (1.0 - white));
            if (a < 0.01) discard;
            gl_FragColor = vec4(mix(vec3(0.012), chalk(vec3(0.95, 0.94, 0.88)), white / a), a * uShow * uK);
          }`,
          /* glsl */ `
          uniform float uMid;
          varying vec2 vPx;
          ${HEAD}
          void main() {
            vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            vRay = mv.xyz * mat3(viewMatrix);
            vPx = position.xy * vec2(24.0, uMid + 13.0);
            gl_Position = projectionMatrix * mv;
            gl_Position.z = nearer(mv, gl_Position.w);
            gl_Position.xy += vPx * 2.0 * uView.z / uView.xy * gl_Position.w;
          }`,
          depthTest,
        ),
      );
    this.staff = stem(true, 0.95);
    this.ghost = stem(false, 0.3);
    for (const m of [this.ground, this.flat, this.staff, this.ghost]) {
      m.frustumCulled = false;
      m.renderOrder = 5;
      this.object.add(m);
    }
    this.object.visible = false;
  }

  /** `from`: where the ball lies, if this is the line of a putt. */
  put(hole: Hole, at: XZ, from?: V3): void {
    this.object.position.set(at[0], hole.ground.height(...at), at[1]);
    hole.ground.normal(at[0], at[1], this.n);
    this.ground.quaternion.setFromUnitVectors(this.up, this.n);
    this.putt = from !== undefined;
    this.pin = !this.putt && Math.hypot(at[0] - cup.at.x, at[1] - cup.at.z) < AT_PIN;
    if (!from) return;
    this.dir.set(at[0] - from[0], 0, at[1] - from[2]);
    this.flat.quaternion
      .copy(this.ground.quaternion)
      .multiply(this.turn.setFromAxisAngle(this.up, Math.atan2(-this.dir.x, -this.dir.z)));
    this.dir.addScaledVector(this.n, -this.dir.dot(this.n)).normalize();
  }

  /** Metres per CSS pixel at the target decide its size. */
  view(show: number, eye: THREE.Vector3, px: number): void {
    this.object.visible = show > 0.01;
    if (!this.object.visible) return;
    const at = this.object.position;
    const dist = eye.distanceTo(at);
    this.ground.visible = !this.putt;
    this.flat.visible = this.putt;
    if (this.putt) {
      const wide = Math.max(0.05, 9 * px);
      // From the player's height a thing lying at that distance is a line, so it is drawn longer. Its far tip is as far as the hole.
      const low = Math.max(
        ((eye.x - at.x) * this.n.x + (eye.y - at.y) * this.n.y + (eye.z - at.z) * this.n.z) /
          Math.max(dist, 0.1),
        0.04,
      );
      const deep = Math.max(0.09, (4.4 * px) / low);
      this.flat.scale.set(wide, 1, deep);
      this.flat.position.copy(this.dir).multiplyScalar(-deep * 0.7);
    }
    this.ground.scale.setScalar(this.pin ? Math.max(0.3, 19 * px) : Math.max(0.085, 8 * px));
    this.ground.material.uniforms.uHole!.value = this.pin ? 1 : 0;
    this.staffAt.uMid.value = this.pin ? Math.max(39, FLAG / px + 13) : 39;
    this.staffAt.uStem.value = this.pin ? 0 : 1;
    const far = this.putt ? 0 : Math.min(Math.max((dist - 9) / 8, 0), 1);
    this.ground.material.uniforms.uShow!.value = this.flat.material.uniforms.uShow!.value = show * 0.95;
    this.staff.visible = this.ghost.visible = far > 0;
    this.staff.material.uniforms.uShow!.value = this.ghost.material.uniforms.uShow!.value = show * far;
  }

  dispose(): void {
    for (const m of [this.ground, this.flat, this.staff, this.ghost]) {
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

/** Slope grid beside the line of a putt. */
class Grid {
  readonly object = new THREE.Group();
  private readonly hole: Hole;
  private readonly max: number;
  private readonly beads: number;
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly dots: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly bead: Float32Array;
  private readonly origin = new THREE.Vector3();
  private fx = 0;
  private fz = 1;
  private len = 0;
  private seed = 1;

  constructor(hole: Hole, beads: number) {
    this.hole = hole;
    this.beads = beads;
    // 40 m is the longest putt there is a range for.
    this.max = Math.ceil(44 / (CELL / 2));
    const across = (HALF * 2) / (CELL / 2);
    const n = (this.max + 1) * (across + 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute('aAt', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
    const idx: number[] = [];
    for (let j = 1; j <= this.max; j++) {
      for (let i = 1; i <= across; i++) {
        const o = j * (across + 1) + i;
        idx.push(o - across - 2, o - 1, o - across - 1, o - across - 1, o - 1, o);
      }
    }
    g.setIndex(idx);
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...own, uShow: { value: 0 }, uRange: { value: 0.2 } },
        vertexShader: /* glsl */ `
          attribute vec4 aAt; varying vec4 vAt;
          ${HEAD}
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vRay = mv.xyz * mat3(viewMatrix);
            vAt = aAt;
            gl_Position = projectionMatrix * mv;
            gl_Position.z = nearer(mv, gl_Position.w);
          }`,
        fragmentShader: /* glsl */ `
          ${CHALK}
          uniform float uShow, uRange; uniform vec3 uView;
          varying vec4 vAt;
          void main() {
            vec2 c = vAt.xy / ${CELL.toFixed(2)};
            vec2 f = max(fwidth(c), 1e-4) * uView.z;
            vec2 d = abs(fract(c - 0.5) - 0.5) / f;
            // Lines that crowd together far away fade out one direction at a time.
            vec2 room = 1.0 - smoothstep(0.12, 0.42, f);
            vec2 on = (1.0 - smoothstep(0.25, 0.95, d)) * room;
            vec2 by = (1.0 - smoothstep(0.7, 2.0, d)) * room;
            float white = max(on.x, on.y);
            float rim = max(by.x, by.y) * 0.16;
            float a = max(white * 0.62, rim * (1.0 - white));
            float h = clamp(vAt.z / uRange, -1.0, 1.0);
            vec3 low = vec3(0.10, 0.34, 0.86), mid = vec3(0.86, 0.87, 0.82), high = vec3(0.92, 0.36, 0.07);
            float s = pow(abs(h), 0.75);
            vec3 tone = mix(mid, h < 0.0 ? low : high, s);
            float wash = 0.13 * s;
            float k = max(a, wash) * vAt.w * uShow;
            if (k < 0.004) discard;
            gl_FragColor = vec4(mix(mix(vec3(0.012), chalk(tone), clamp(white * 1.2, 0.0, 1.0)), chalk(tone), step(a, wash)), k);
          }`,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    // x, z, age, life of each bead; their places go to the GPU as they roll.
    this.bead = new Float32Array(beads * 4);
    const b = new THREE.BufferGeometry();
    b.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(beads * 3), 3).setUsage(THREE.DynamicDrawUsage),
    );
    b.setAttribute(
      'aGlow',
      new THREE.BufferAttribute(new Float32Array(beads), 1).setUsage(THREE.DynamicDrawUsage),
    );
    this.dots = new THREE.Points(
      b,
      new THREE.ShaderMaterial({
        uniforms: { ...shared, ...own, uShow: { value: 0 } },
        vertexShader: /* glsl */ `
          attribute float aGlow; varying float vGlow;
          ${HEAD}
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vRay = mv.xyz * mat3(viewMatrix);
            vGlow = aGlow;
            gl_Position = projectionMatrix * mv;
            gl_Position.z = nearer(mv, gl_Position.w);
            gl_PointSize = aGlow <= 0.0 ? 0.0 : clamp(0.034 * uView.y * projectionMatrix[1][1] * 0.5 / gl_Position.w, 3.0 * uView.z, 9.0 * uView.z);
          }`,
        fragmentShader: /* glsl */ `
          ${CHALK}
          uniform float uShow; varying float vGlow;
          void main() {
            float r = length(gl_PointCoord - 0.5) * 2.0;
            float white = 1.0 - smoothstep(0.45, 0.68, r);
            float a = max(white, 0.45 * (1.0 - smoothstep(0.6, 1.0, r))) * vGlow * uShow;
            if (a < 0.01) discard;
            gl_FragColor = vec4(mix(vec3(0.012), chalk(vec3(1.0, 0.99, 0.95)) * 1.15, white), a);
          }`,
        transparent: true,
        depthWrite: false,
      }),
    );
    for (const o of [this.mesh, this.dots]) {
      o.frustumCulled = false;
      o.renderOrder = 4;
      this.object.add(o);
    }
    this.dots.renderOrder = 5;
    this.object.visible = false;
  }

  lay(from: V3, to: V3): void {
    const g = this.hole.ground;
    const dx = to[0] - from[0];
    const dz = to[2] - from[2];
    const l = Math.hypot(dx, dz) || 1;
    this.fx = dx / l;
    this.fz = dz / l;
    const step = CELL / 2;
    // Whole cells, one behind the ball and three past the hole.
    const rows = Math.min(Math.ceil((l + 2) / CELL) * 2, this.max);
    this.len = rows * step;
    const y0 = g.height(from[0], from[2]);
    this.origin.set(from[0], y0, from[2]);
    this.object.position.copy(this.origin);
    const p = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const a = this.mesh.geometry.getAttribute('aAt') as THREE.BufferAttribute;
    const across = (HALF * 2) / step;
    let range = 0.06;
    for (let j = 0, o = 0; j <= rows; j++) {
      for (let i = 0; i <= across; i++, o++) {
        const u = j * step - CELL;
        const v = i * step - HALF;
        const x = u * this.fx - v * this.fz;
        const z = u * this.fz + v * this.fx;
        const y = g.height(from[0] + x, from[2] + z) - y0;
        const w = this.edge(from[0] + x, from[2] + z, u, v);
        p.setXYZ(o, x, y, z);
        a.setXYZW(o, u, v, y, w);
        if (w > 0.3) range = Math.max(range, Math.abs(y));
      }
    }
    p.needsUpdate = a.needsUpdate = true;
    this.mesh.geometry.setDrawRange(0, rows * across * 6);
    this.mesh.material.uniforms.uRange!.value = Math.min(range, 0.6);
    for (let i = 0; i < this.beads; i++) this.drop(i, true);
  }

  /** The grid ends with the mown grass, and softly at its sides. */
  private edge(x: number, z: number, u: number, v: number): number {
    const s = (k: number) => Math.min(Math.max(k, 0), 1);
    const mown = Math.max(this.hole.distance('green', x, z) + 1.6, 0) / 0.8;
    return s(mown) * s((HALF - Math.abs(v)) / 1.4) * s((u + CELL) / 0.5) * s((this.len - CELL - u) / 1.2);
  }

  private rnd(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  private drop(i: number, early: boolean): void {
    // On the grid's own lines, so beads and lines tell one story.
    const free = this.rnd();
    let u = free * this.len - CELL;
    let v = (this.rnd() * 2 - 1) * HALF * 0.92;
    if (i % 2) u = Math.round(u / CELL) * CELL;
    else v = Math.round(v / CELL) * CELL;
    const b = this.bead;
    b[i * 4] = u * this.fx - v * this.fz;
    b[i * 4 + 1] = u * this.fz + v * this.fx;
    b[i * 4 + 3] = 2.2 + this.rnd() * 1.8;
    b[i * 4 + 2] = early ? this.rnd() * b[i * 4 + 3]! : 0;
  }

  step(dt: number): void {
    const g = this.hole.ground;
    const p = this.dots.geometry.getAttribute('position') as THREE.BufferAttribute;
    const w = this.dots.geometry.getAttribute('aGlow') as THREE.BufferAttribute;
    const b = this.bead;
    const o = this.origin;
    for (let i = 0; i < this.beads; i++) {
      const k = i * 4;
      const age = b[k + 2]! + dt;
      const life = b[k + 3]!;
      if (age > life) this.drop(i, false);
      else b[k + 2] = age;
      const x = b[k]!;
      const z = b[k + 1]!;
      const [y, gx, gz] = g.sample(o.x + x, o.z + z);
      const slope = Math.hypot(gx, gz);
      // Under a third of a percent is flat: a bead there would point nowhere, so none is shown.
      const flat = Math.min(Math.max((slope - 0.003) / 0.004, 0), 1);
      b[k] = x - gx * 100 * BEAD * dt * flat;
      b[k + 1] = z - gz * 100 * BEAD * dt * flat;
      p.setXYZ(i, b[k]!, y - o.y + 0.004, b[k + 1]!);
      const u = x * this.fx + z * this.fz;
      const v = -x * this.fz + z * this.fx;
      const t = b[k + 2]!;
      w.setX(i, flat * Math.min(t / 0.35, (life - t) / 0.5, 1) * this.edge(o.x + x, o.z + z, u, v));
    }
    p.needsUpdate = w.needsUpdate = true;
  }

  set show(v: number) {
    this.object.visible = v > 0.01;
    this.mesh.material.uniforms.uShow!.value = v * 0.85;
    this.dots.material.uniforms.uShow!.value = v;
  }

  dispose(): void {
    for (const o of [this.mesh, this.dots]) {
      o.geometry.dispose();
      o.material.dispose();
    }
  }
}

/** Eases a thing in and out; `want` is what the game asked for last. */
interface Fade {
  k: number;
  want: number;
}

export async function create(w: World): Promise<GuidesActor> {
  const hole = w.hole!;
  const ground = hole.ground;
  const group = new THREE.Group();
  const aim = new Line(260, { width: 5.2, dash: 1.5, fill: 0.62, alpha: 0.95, edge: 0.85 });
  const arc = new Line(200, { width: 4, dash: 2.2, fill: 0.5, alpha: 0.66, edge: 0.6 });
  const read = new Line(200, { width: 5, dash: 0, fill: 1, alpha: 0.95, edge: 0.7 });
  const land = new Landing();
  const mark = new Mark();
  const grid = new Grid(hole, w.quality.tier === 'low' ? 200 : 360);
  const way = new Line(130, { width: 5.2, dash: 0, fill: 1, alpha: 0.95, edge: 0.8 });
  group.add(grid.object, aim.mesh, arc.mesh, land.mesh, read.mesh, way.mesh, mark.object);

  const shots: Fade = { k: 0, want: 0 };
  const rings: Fade = { k: 0, want: 0 };
  const starts: Fade = { k: 0, want: 0 };
  const slope: Fade = { k: 0, want: 0 };
  const lines: Fade = { k: 0, want: 0 };
  const goal: Fade = { k: 0, want: 0 };
  const ease = (f: Fade, dt: number): number =>
    (f.k += Math.min(Math.max(f.want - f.k, -dt / 0.16), dt / 0.28));
  let gridKey = '';

  /** Chalk a path on the ground at even steps, whatever the spacing of the points given. */
  const drape = (
    l: Line,
    n: number,
    at: (i: number) => readonly [number, number],
    fade: (s: number, total: number) => number,
    steps: number,
  ) => {
    let total = 0;
    for (let i = 1; i < n; i++) total += Math.hypot(at(i)[0] - at(i - 1)[0], at(i)[1] - at(i - 1)[1]);
    if (total < 0.05) return;
    // Closer together near the ball, where the ground fills the screen.
    let i = 1;
    let done = 0;
    let [ax, az] = at(0);
    let [bx, bz] = at(1);
    let seg = Math.hypot(bx - ax, bz - az);
    for (let k = 0; k <= steps; k++) {
      const s = total * (k / steps) ** 1.7;
      while (s > done + seg && i < n - 1) {
        done += seg;
        i++;
        ax = bx;
        az = bz;
        [bx, bz] = at(i);
        seg = Math.hypot(bx - ax, bz - az);
      }
      const f = seg > 1e-6 ? Math.min((s - done) / seg, 1) : 0;
      const x = ax + (bx - ax) * f;
      const z = az + (bz - az) * f;
      l.add(x, ground.height(x, z), z, fade(s, total));
    }
  };

  return {
    object: group,
    preview(p) {
      shots.want = p?.track ? 1 : 0;
      rings.want = p?.land ? 1 : 0;
      starts.want = p?.start && !p.track ? 1 : 0;
      if (p?.land)
        land.lay(
          hole,
          p.land.at,
          Math.max(p.land.along * RING, 0.3),
          Math.max(p.land.across * RING, 0.3),
          p.aimDeg,
        );
      if (p?.start && !p.track) {
        const [x, , z] = p.start;
        const a = (p.aimDeg * Math.PI) / 180;
        way.begin(p.start);
        drape(
          way,
          2,
          (i) => [x + Math.sin(a) * WAY * i, z - Math.cos(a) * WAY * i],
          (s, total) => Math.min(Math.max((s - 0.35) / 0.5, 0), 1) * Math.min((total - s) / (total * 0.7), 1),
          120,
        );
        way.end();
      }
      if (!p?.track) return;
      const t = p.track;
      const n = t.length / 4;
      // Index of the landing: the first sample past the landing's distance from the start.
      const down = p.land?.at ?? [t[n * 4 - 3]!, 0, t[n * 4 - 1]!];
      const reach = Math.hypot(down[0] - t[1]!, down[2] - t[3]!);
      let end = n - 1;
      for (let i = 1; i < n; i++) {
        if (Math.hypot(t[i * 4 + 1]! - t[1]!, t[i * 4 + 3]! - t[3]!) >= reach - 0.05) {
          end = i;
          break;
        }
      }
      const o: V3 = [t[1]!, t[2]!, t[3]!];
      arc.begin(o);
      const m = Math.min(end, 199);
      for (let i = 0; i <= m; i++) {
        const k = Math.round((i / Math.max(m, 1)) * end) * 4;
        const s = i / Math.max(m, 1);
        arc.add(t[k + 1]!, t[k + 2]!, t[k + 3]!, Math.min(s / 0.05, 1));
      }
      arc.end();
      // On the ground: from just ahead of the ball to the landing, then paler along the run.
      aim.begin(o);
      const stride = Math.max(1, Math.ceil(n / 240));
      const count = Math.floor((n - 1) / stride) + 1;
      const clear = Math.min(0.35, reach * 0.2);
      drape(
        aim,
        count,
        (i) => [t[Math.min(i * stride, n - 1) * 4 + 1]!, t[Math.min(i * stride, n - 1) * 4 + 3]!],
        (s) => (s < clear ? 0 : Math.min((s - clear) / 0.5, 1)) * (s > reach ? 0.45 : 1),
        240,
      );
      aim.end();
    },
    grid(p) {
      slope.want = p ? 1 : 0;
      lines.want = p?.line && p.line.length > 1 ? 1 : 0;
      if (!p) return;
      const key = `${p.from[0].toFixed(2)},${p.from[2].toFixed(2)},${p.to[0].toFixed(2)},${p.to[2].toFixed(2)}`;
      if (key !== gridKey) {
        gridKey = key;
        grid.lay(p.from, p.to);
      }
      const q = p.line;
      if (q && q.length > 1) {
        read.begin(q[0]!);
        drape(
          read,
          q.length,
          (i) => [q[i]![0], q[i]![2]],
          // The path of a putt ends at the hole, a mere direction fades out on the way.
          (s, total) =>
            Math.min(Math.max((s - 0.06) / 0.2, 0), 1) *
            Math.min(Math.max((total - s) / (p.open ? total * 0.6 : 0.05), 0), 1),
          180,
        );
        read.end();
      }
    },
    target(at, from) {
      goal.want = at ? 1 : 0;
      if (at) mark.put(hole, at, from);
    },
    update(dt, world) {
      const size = world.post.target;
      const css = Math.max(world.renderer.domElement.clientHeight, 1);
      own.uView.value.set(size.width, size.height, Math.max(size.height / css, 0.6));
      const s = ease(shots, dt);
      aim.show = arc.show = s;
      land.show = ease(rings, dt);
      way.show = ease(starts, dt);
      const g = ease(slope, dt);
      grid.show = g;
      if (g > 0.01) grid.step(Math.min(dt, 0.1));
      read.show = ease(lines, dt);
      const d = world.camera.position.distanceTo(mark.object.position);
      mark.view(
        ease(goal, dt),
        world.camera.position,
        (2 * d * Math.tan((world.camera.fov * Math.PI) / 360)) / css,
      );
    },
    dispose() {
      for (const o of [aim, arc, read, way, land, mark, grid]) o.dispose();
    },
  };
}

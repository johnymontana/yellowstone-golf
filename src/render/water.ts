import * as THREE from 'three';
import type { Hole } from '../course/hole.ts';
import { hotPools } from './hot-pools.ts';
import type { Quality } from './quality.ts';
import { flow, LAP, waves } from './river.ts';
import { wetRock } from './wet-rock.ts';

/**
 * The surface of rivers, lakes and pools, drawn as part of the ground. Waves too small for a pixel are not dropped but
 * turned into roughness, so the sun's lane on a lake reaches the horizon without a shimmer (after Cox and Munk).
 */
export const WATER_HEAD = /* glsl */ `
uniform sampler2D uWaves;   // slope, height, lace of foam: see waves() in river.ts
uniform float uAniso;
#ifdef FLOW
uniform sampler2D uFlow;    // see flow() in river.ts
uniform vec4 uCurrent;      // colour of deep water, and whether the hole gives one
uniform vec3 uStream;       // speed in m/s, weed 0-1, size of waves and foam
#endif
float bell(float x) { return exp(-x * x); }
float graze(float c) { float k = clamp(1.0 - c, 0.0, 1.0); return k * k * k * k * k; }
/** Slope of the waves in one tile; \`lost\` takes up what is too fine to see from here. */
vec2 ripples(vec2 p, vec2 dx, vec2 dy, float amp, inout float lost, inout float height) {
  vec4 t = textureGrad(uWaves, p, dx, dy);
  // Shorter side of the pixel's footprint counts as far as the filter can follow the longer one.
  float a = length(dx), b = length(dy), f = max(min(a, b), max(a, b) / uAniso) * 11.0;
  float seen = 1.0 / (1.0 + f * f);
  lost += amp * amp * (1.0 - seen);
  height += (t.b - 0.5) * amp;
  return (t.rg - 0.502) * 3.2 * amp * mix(0.6, 1.0, seen);
}
/** Sun and sky on water of slope \`g\` and roughness \`mss\` (mean square slope); \`disc\`: the same for the breadth of the sun. */
vec3 seaLight(vec3 vd, vec2 g, float mss, float disc, vec3 body, float sunV, float skyV, float glitter) {
  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
  float sig = sqrt(mss), nv = max(dot(-vd, n), 0.0);
  // Rough water never reaches full grazing reflection: the faces one sees tilt toward the viewer.
  float c = max(nv, sig * 0.75);
  float fres = 0.02 + 0.98 * graze(c) / (1.0 + 7.0 * sig);
  vec3 rd = reflect(vd, n); rd.y = abs(rd.y) + sig * 0.55;
  // Waves smear what they mirror: sharper than this, a bright cloud would lie on the lake like a second sun.
  vec3 sky = textureLod(uSkyMap, skyUv(normalize(rd)), 1.0 + sig * 32.0).rgb;
  // The far bank: where the sky is hemmed in, low reflections see trees and slope instead.
  float bank = smoothstep(0.09, -0.05, rd.y - (1.0 - skyV) * 0.9 - 0.04);
  sky = mix(sky, vec3(0.030, 0.042, 0.022) * uSunColor * 0.16, bank * 0.85);
  vec3 col = mix(body, sky, fres);
  if (uSunDir.y > 0.0 && sunV > 0.0) {
    vec3 h = normalize(uSunDir - vd);
    float m = mss + disc, cn = max(dot(h, n), 0.05), tan2 = 1.0 / (cn * cn) - 1.0;
    float lobe = exp(-tan2 / m) / (3.14159 * m * cn * cn * cn * cn);
    float f = 0.02 + 0.98 * graze(dot(h, uSunDir));
    float spec = f * lobe / (4.0 * (nv + sig * 0.7 + 0.02)) * smoothstep(0.0, 0.05, uSunDir.y);
    float flash = 0.0;
    // Each pixel holds a few faces that happen to catch the sun, not the mean of thousands: they flash and go out.
    if (glitter > 0.0) {
      vec2 px = vec2(atan(vd.x, vd.z), -vd.y / max(length(vd.xz), 0.05)) / 0.0021;
      px.y *= 1.5;
      vec2 id = floor(px);
      float r = hash12(id), beat = fract(r * 17.0 + uTime * (0.7 + 1.6 * hash12(id + 17.3)));
      vec2 q = fract(px) - 0.5;
      float on = smoothstep(0.25, 0.0, abs(beat - 0.3)) * step(0.62, hash12(id + floor(r * 17.0 + uTime * (0.7 + 1.6 * hash12(id + 17.3))) * 3.7));
      flash = min(spec * 6.5 * on * smoothstep(0.7, 0.1, length(q)) * glitter, 1.1);
      spec *= mix(1.0, 0.45, glitter);
    }
    // The mean of the lane keeps the colour of the sun: were it let go far beyond what a screen shows, it would burn to a
    // white column. White are the flashes in it.
    float most = mix(1.1, 0.34, glitter);
    vec3 gold = uSunColor * uSunColor / max(max(uSunColor.r, uSunColor.g), 1e-3);
    col += (gold * most * spec / (spec + mix(1.1, 1.5, glitter)) + uSunColor * flash) * sunV;
  }
  return col;
}
`;

export const WATER_OUT = /* glsl */ `
  #ifdef WET
  if (wetM > 0.0) {
    // A film of water over dark rock: it mirrors the sky faintly, and the sun in points.
    vec3 vd = normalize(vRay), r = reflect(vd, wnrm);
    // Knobs of the rock that turn away from the eye would flash as pale squares: they get no more than the rest.
    float f = (0.025 + 0.4 * graze(max(dot(-vd, wnrm), 0.28))) * wetM;
    vec3 sky = textureLod(uSkyMap, skyUv(normalize(vec3(r.x, abs(r.y) + 0.05, r.z))), 4.5).rgb;
    outgoingLight += f * mix(sky, vec3(dot(sky, vec3(0.3, 0.5, 0.2))), 0.5) * bakedL.g
      + wetM * uSunColor * pow(max(dot(r, uSunDir), 0.0), 60.0) * 0.22 * mix(bakedL.r, 1.0, liveL) * cloudL;
  }
  #endif
  #ifdef FLOW
  vec4 fl = texture2D(uFlow, fuv);
  #else
  vec4 fl = vec4(0.0, 0.0, 0.0, 40.0);
  #endif
  #ifdef SURF
  if (waterM < 0.99 && fl.w > -5.0) {
    // Each wave runs up the beach in a thin sheet with a hem of foam, and leaves the sand dark as it drains.
    float d = -fl.w + (vnoise(vXZ * 0.9) - 0.5) * 0.7, wob = texture2D(uWaves, vXZ / 173.0).b * 2.2 + texture2D(uWaves, vXZ / 37.0).b * 0.5;
    float ph = uTime / 3.4 + wob, k = fract(ph), reach = 1.3 + 1.5 * hash12(vec2(floor(ph), 3.0)) + 0.6 * (vnoise(vXZ / 6.0) - 0.5);
    float up = reach * (k < 0.3 ? sin(k * 5.236) : cos((k - 0.3) * 2.244)), foot = length(fwidth(vXZ));
    float shoreM = (1.0 - waterM) * smoothstep(0.75, 0.9, groundN.y);
    float damp = smoothstep(3.4, 2.4, d) * shoreM, sheet = smoothstep(up + 0.1, up - 0.5, d) * shoreM;
    vec3 vd = normalize(vRay), sky = textureLod(uSkyMap, skyUv(normalize(vec3(vd.x, abs(vd.y) + 0.03, vd.z))), 2.0).rgb;
    outgoingLight = outgoingLight * (1.0 - 0.42 * damp) + sky * graze(max(-vd.y, 0.03)) * bakedL.g * (0.12 * damp + 0.45 * sheet);
    float lace = texture2D(uWaves, vXZ / 2.1).a * 0.6 + texture2D(uWaves, vXZ / 0.63).a * 0.4;
    float hem = bell((d - up + 0.12) / (0.2 + foot * 0.5)) + 0.55 * sheet * smoothstep(1.0, 0.2, k);
    vec3 white = uSunColor * max(uSunDir.y + 0.06, 0.05) * 0.29 * mix(bakedL.r, 1.0, liveL) * cloudL + textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb * 0.7 * bakedL.g;
    outgoingLight = mix(outgoingLight, white, min(hem * smoothstep(0.25, 0.75, lace + 0.35 * hem) * 0.85, 0.85) * shoreM);
  }
  #endif
  if (waterM > 0.01) {
    float hot = smoothstep(0.35, 0.75, thermalNear);
    vec3 vd = normalize(vRay);
    vec2 px = dFdx(vXZ), py = dFdy(vXZ);
    float foot = max(length(px), length(py));
    float sunV = mix(bakedL.r, 1.0, liveL) * cloudL;
    vec3 skyUp = textureLod(uSkyMap, vec2(0.5, 0.86), 6.0).rgb;
    float lost = 0.0, crest = 0.0, foam = 0.0, milk = 0.0;
    vec2 g = groundN.xz * -0.6 * (1.0 - hot);
    vec3 tone = photo * mix(vec3(0.62, 0.78, 0.80), vec3(1.0, 1.06, 1.08), hot);
    float wind = length(uWind.xz);
    float river = smoothstep(0.08, 0.28, length(fl.xy)) * (1.0 - hot);
    if (river < 1.0) {
      // Open water: long waves with the wind, shorter ones across them, each at the speed its length allows.
      float amp = mix(sqrt(0.0015 + 0.0026 * wind), 0.02, hot) * (1.0 - river);
      #ifdef MARSH
      // No wind gets down to water between tufts of sedge.
      amp *= mix(1.0, 0.22, sodden);
      #endif
      #ifdef SURF
      // In the lee of the shore the waves are small, and far out they have had room to grow.
      amp *= mix(0.55, 1.0, smoothstep(0.0, 40.0, fl.w));
      #endif
      vec2 w = uWind.xz / max(wind, 0.01), x = vec2(-w.y, w.x);
      amp *= 1.0 - 0.4 * hot;
      mat2 r1 = mat2(w.x, x.x, w.y, x.y), r2 = mat2(0.88, -0.47, 0.47, 0.88) * r1, r3 = mat2(0.73, 0.68, -0.68, 0.73) * r1;
      vec2 s = vec2(0.0);
      s += ripples(r1 * vXZ / 47.0 - vec2(uTime * 0.052, 0.0), r1 * px / 47.0, r1 * py / 47.0, amp * 0.55, lost, crest) * r1;
      s += ripples(r2 * vXZ / 13.3 - vec2(uTime * 0.098, 0.3), r2 * px / 13.3, r2 * py / 13.3, amp * 0.62, lost, crest) * r2;
      s += ripples(r3 * vXZ / 3.7 - vec2(uTime * 0.19, 0.7), r3 * px / 3.7, r3 * py / 3.7, amp * 0.56, lost, crest) * r3;
      // Cat's paws, seen only by one who stands at the water.
      s += ripples(r2 * vXZ / 0.83 + vec2(uTime * 0.31, 0.2), r2 * px / 0.83, r2 * py / 0.83, amp * 0.5, lost, crest) * r2;
      g += s;
    }
    #ifdef FLOW
    if (river > 0.0) {
      vec2 e = vec2(2.0 / uField.y, 0.0);
      vec2 east = texture2D(uFlow, fuv + e.xy).xy, south = texture2D(uFlow, fuv + e.yx).xy;
      vec2 along = normalize(vec2(fl.x * east.y - fl.y * east.x, fl.x * south.y - fl.y * south.x) + 1e-5);
      vec2 over = vec2(-along.y, along.x);
      float s = atan(fl.y, fl.x) * ${(LAP / 2 / Math.PI).toFixed(5)}, u = fl.z, v = uStream.x;
      float broken = clamp((length(fl.xy) - 0.3) / 0.7, 0.0, 1.0);
      // Nothing in a river repeats: the pattern bends as it goes, and breaks more here and less there.
      u += (vnoise(vXZ / 13.0 + 9.0) - 0.5) * 5.0;
      s += (vnoise(vXZ / 17.0 + 31.0) - 0.5) * 8.0;
      // Where it breaks it is torn at every size, or the foam would lie on it like a net.
      u += (vnoise(vXZ / 3.7 + 5.0) - 0.5) * 2.2 * broken;
      s += (vnoise(vXZ / 5.3 + 17.0) - 0.5) * 5.0 * broken;
      float patchy = vnoise(vXZ / 8.3 + 3.0) * 0.6 + vnoise(vXZ / 21.0) * 0.4;
      vec2 dx = vec2(dot(over, px), dot(along, px)), dy = vec2(dot(over, py), dot(along, py));
      #define TILE(a, b, speed, o) vec2(u, s - uTime * (speed)) / (vec2(a, b) * uStream.z) + o, dx / (vec2(a, b) * uStream.z), dy / (vec2(a, b) * uStream.z)
      // Water wells up in smooth round boils that slide along with the current and close again.
      float well = textureGrad(uWaves, TILE(29.0, 32.0, v * 0.7, 0.31)).b;
      float boil = smoothstep(0.55, 0.72, well) * smoothstep(1.0, 5.0, fl.w);
      float amp = (0.045 + 0.035 * v + 0.16 * broken) * (1.0 - 0.72 * boil);
      vec2 q = vec2(0.0);
      // Big waves stand still over what lies on the bed; the small ones ride through them.
      float stand = 0.0, ride = 0.0;
      q += ripples(TILE(19.0, 16.0, v * 0.12, 0.0), amp * (0.45 + 0.7 * broken), lost, stand);
      q += ripples(TILE(7.7, 8.0, v, 0.4), amp * 0.62, lost, ride);
      q += ripples(TILE(2.6, 3.2, v * 1.1, 0.7), amp * 0.55, lost, ride);
      // Where fast water shears past the slack along the bank, a line of small whirls.
      float line = bell((fl.w - 2.6 - 1.3 * well) / 0.8) * smoothstep(0.6, 1.6, v);
      q *= 1.0 + line;
      g += (over * q.x + along * q.y) * river;

      float lace = textureGrad(uWaves, TILE(5.3, 21.3333, v, 0.2)).a;
      #ifdef LITE
      float trail = lace;
      #else
      lace = lace * 0.55 + textureGrad(uWaves, TILE(1.9, 9.1429, v * 1.08, 0.6)).a * 0.45;
      float trail = textureGrad(uWaves, TILE(4.7, 32.0, v * 0.95, 0.15)).a;
      #endif
      // White water: the waves that stand behind the stones break, and foam streams out of them.
      float still = 0.5 + stand / max(amp * (0.45 + 0.7 * broken), 0.01) * 0.62;
      float f = still * 0.5 + trail * 0.2 + lace * 0.3, edge = mix(0.90, 0.40, sqrt(broken)) + (0.5 - patchy) * 0.42;
      foam = smoothstep(edge, edge + 0.24, f) * smoothstep(0.03, 0.2, broken);
      milk = smoothstep(edge - 0.22, edge + 0.12, f) * smoothstep(0.03, 0.25, broken);
      // Threads narrower than a pixel would lie on it as hatching: from up there white water is a shimmer without a drawing.
      #ifdef LITE
      float blur = smoothstep(0.25, 1.1, foot);
      #else
      float blur = smoothstep(1.2, 6.0, foot);
      #endif
      foam = mix(foam, broken * smoothstep(0.35, 0.8, patchy) * 0.55, blur);
      // Flecks in rows down the current, more of them along the eddy line.
      float rows = smoothstep(0.60, 0.86, trail * 0.6 + lace * 0.4) * (0.05 + 0.10 * smoothstep(1.0, 2.6, v) + 0.45 * line);
      foam = max(foam, rows * exp(-foot * 0.7) * (1.0 - blur)) * river;

      vec3 deep = mix(texture2D(uPhoto, vec2(fuv.x, 1.0 - fuv.y), 3.5).rgb * uGrade.x * vec3(0.50, 0.66, 0.60), uCurrent.rgb, uCurrent.a);
      deep *= 0.86 + 0.5 * boil * smoothstep(0.0, 1.0, v - 0.6) + 0.35 * (well - 0.5);
      // Over the shallows along the bank the bed shines through: stones, and long weed that lies with the current.
      float depth = min(max(fl.w, 0.0) * mix(0.20, 0.07, uStream.y), mix(2.5, 0.55, uStream.y));
      vec2 wob = q * 1.6;
      vec2 pebbles = texture2D(uWaves, (vXZ + wob) / 2.9).ba;
      float stones = pebbles.y;
      #ifdef LITE
      stones = mix(pebbles.x, pebbles.y, 0.35);
      #else
      stones = mix(stones, texture2D(uWaves, (vXZ + wob * 0.6) / 7.3).b, 0.5);
      #endif
      vec3 bed = mix(vec3(0.050, 0.042, 0.026), vec3(0.165, 0.135, 0.085), smoothstep(0.25, 0.8, stones));
      if (uStream.y > 0.0) {
        float wave = 0.35 * sin(uTime * 0.9 + s * 0.8 + u);
        float weed = texture2D(uWaves, vec2(u + wob.x + wave, s) / vec2(17.0, 64.0)).b * 0.6 + texture2D(uWaves, vec2(u + wob.x + wave, s + wob.y) / vec2(3.1, 32.0) + 0.5).b * 0.4;
        bed = mix(bed, mix(vec3(0.012, 0.026, 0.008), vec3(0.045, 0.075, 0.018), smoothstep(0.35, 0.7, texture2D(uWaves, vec2(u + wave, s) / vec2(1.3, 16.0)).b)),
          smoothstep(0.50, 0.60, weed) * smoothstep(1.0, 3.5, fl.w) * uStream.y);
      }
      deep = mix(bed, deep, 1.0 - exp(-depth * mix(1.6, 0.9, uStream.y) / max(-vd.y, 0.25)));
      tone = mix(tone, deep, river);
    }
    #endif
    #ifdef SURF
    {
      // Waves turn toward the beach, steepen as it shallows, and break in a line that runs along it.
      float d = fl.w, wob = texture2D(uWaves, vXZ / 173.0).b * 2.2 + texture2D(uWaves, vXZ / 37.0).b * 0.5;
      float ph = d / 4.6 + uTime / 3.4 + wob, k = fract(ph), set = 0.55 + 0.45 * sin(floor(ph) * 2.4 + vXZ.x * 0.03);
      vec2 e = vec2(2.0 / uField.y, 0.0);
      vec2 inn = normalize(vec2(texture2D(uFlow, fuv + e.xy).w - texture2D(uFlow, fuv - e.xy).w, texture2D(uFlow, fuv + e.yx).w - texture2D(uFlow, fuv - e.yx).w) + 1e-5);
      float near = smoothstep(16.0, 3.0, d) * exp(-foot * 0.5);
      float hump = bell((k - 0.5) / 0.16);
      g += inn * hump * (k - 0.5) * 5.5 * near * set * 0.55;
      float lace = texture2D(uWaves, vXZ / 3.3 + inn * uTime * 0.05).a * 0.45 + texture2D(uWaves, vXZ / 1.3 - inn * uTime * 0.04).a * 0.35 + texture2D(uWaves, vXZ / 0.47).a * 0.2;
      float brk = smoothstep(4.2, 1.6, d) * smoothstep(0.62, 0.48, k) * smoothstep(0.1, 0.45, k) * set;
      float wash = smoothstep(2.4, 0.2, d) * (0.45 + 0.55 * smoothstep(0.9, 0.3, k));
      foam = max(foam, smoothstep(0.40, 1.15, brk * 1.1 + wash * 0.55 + (lace - 0.5) * 1.5) * mix(0.92, 0.6, smoothstep(0.5, 3.0, foot)));
      milk = max(milk, wash * 0.5);
    }
    #endif
    vec3 light = (uSunColor * max(uSunDir.y, 0.0) * sunV + 3.14159 * textureLod(uSkyMap, vec2(0.5, 0.9), 6.0).rgb * bakedL.g) * 0.318;
    // Water full of air is milky green before it is white.
    tone = mix(tone, mix(tone, vec3(0.30, 0.46, 0.43), 0.6), milk);
    float mss = lost + mix(0.0009, 0.0001, hot);
    // A hot pool lies still under its steam: the sun is a point in it, not a sheet over its colours.
    vec3 wc = seaLight(vd, g, mss, mix(0.0011, 0.0001, hot), tone * light, sunV * (1.0 - 0.5 * hot), bakedL.g, smoothstep(0.012, 0.05, foot) * (1.0 - river * 0.5));
    if (foam > 0.0) {
      // The eye takes foam in shade for white, not for blue.
      skyUp = mix(vec3(dot(skyUp, vec3(0.3, 0.5, 0.2))), skyUp, 0.5);
      vec3 white = uSunColor * max(uSunDir.y + 0.06, 0.05) * 0.29 * sunV * (0.8 + 0.9 * dot(g, -uSunDir.xz)) + skyUp * 0.8 * bakedL.g;
      wc = mix(wc, white * mix(vec3(0.66, 0.84, 0.80), vec3(1.0), smoothstep(0.1, 0.7, foam)), min(foam, 0.94));
    }
    outgoingLight = mix(outgoingLight, wc, waterM);
  }
`;

export interface WaterLook {
  uniforms: Record<string, THREE.IUniform>;
  /** Lines for the head of the shader, and a key for programs that differ in them. */
  defines: string;
  /** Functions of this hole alone. */
  head: string;
  textures: THREE.Texture[];
}

let shape: THREE.DataTexture | null = null;
/** The waves are the same on every hole: made once, kept for good. */
function wavesTexture(anisotropy: number): THREE.DataTexture {
  if (shape) return shape;
  shape = new THREE.DataTexture(waves(256), 256, 256, THREE.RGBAFormat);
  shape.wrapS = shape.wrapT = THREE.RepeatWrapping;
  shape.minFilter = THREE.LinearMipmapLinearFilter;
  shape.magFilter = THREE.LinearFilter;
  shape.generateMipmaps = true;
  shape.anisotropy = anisotropy;
  shape.needsUpdate = true;
  return shape;
}

/** Water of the hole itself, or (`hole` null) of the country round it. */
export function waterLook(hole: Hole | null, q: Quality): WaterLook {
  const own = hole ? [wetRock(hole), hotPools(hole)] : [];
  const uniforms: Record<string, THREE.IUniform> = {
    uWaves: { value: wavesTexture(q.anisotropy) },
    uAniso: { value: Math.max(1, q.anisotropy * 0.75) },
  };
  for (const o of own) Object.assign(uniforms, o.uniforms);
  if (!hole) return { uniforms, defines: '', head: '', textures: [] };
  const f = flow(hole);
  const surf = hole.json.surf === true;
  const head = own.map((o) => o.glsl).join('');
  if (!f.speed && !surf) return { uniforms, defines: '', head, textures: [] };
  const t = new THREE.DataTexture(
    Uint16Array.from(f.data, THREE.DataUtils.toHalfFloat),
    f.n,
    f.n,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  const c = hole.json.current;
  uniforms.uFlow = { value: t };
  uniforms.uCurrent = { value: new THREE.Vector4(...(c?.color ?? [0, 0, 0]), c?.color ? 1 : 0) };
  uniforms.uStream = { value: new THREE.Vector3(f.speed, c?.weed ?? 0, c?.grain ?? 1) };
  // LITE: fewer layers of the same water, for phones.
  const defines = ['FLOW', ...(surf ? ['SURF'] : []), ...(q.tier === 'low' ? ['LITE'] : [])];
  return { uniforms, defines: defines.map((d) => `#define ${d}\n`).join(''), head, textures: [t] };
}

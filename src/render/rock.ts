import * as THREE from 'three';
import type { RockDef, RockKind, XZ } from '../course/types.ts';
import type { RockSheets } from './rock-sheets.ts';

/**
 * What the steep ground is made of. The survey knows a wall to a metre and the photograph saw it from above, so both
 * leave a cliff smooth and smeared. Inside the polygons of a hole's `rock` this file dresses it from the side: with
 * sheets of painted cliff (tools/textures/rock.py), with the colours of its kind by height, and with stains that run
 * down it. The colours of the photograph stay in, where the photograph saw any.
 *
 * terrain.ts calls ROCK_HOLE at the end of the colour of the hole's square and ROCK_RING at the end of a ring's.
 */

/** Order of the kinds in the shader. */
export const KINDS: readonly RockKind[] = ['basalt', 'rhyolite', 'tuff', 'calcite', 'andesite'];
/** Cells a side of the map of polygons. */
export const ROCK_CELLS = 512;
/** Polygons a hole may have. */
export const ROCK_MOST = 24;
/** Polygons that may lie on one another at one place. */
const DEEP = 4;

/**
 * Which polygons lie over each cell of a square: their numbers from 1 on, the last of the list first, 0 for no more.
 * Height decides between them in the shader, where the wall is known to a hand and not to a cell.
 */
export function rockMap(
  rock: readonly RockDef[],
  size: number,
  at: Readonly<XZ> = [0, 0],
  n = ROCK_CELLS,
): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(n * n * DEEP);
  const cell = size / n;
  const west = at[0] - size / 2;
  const north = at[1] - size / 2;
  for (let r = rock.length - 1; r >= 0; r--) {
    const p = rock[r]!.poly;
    for (let j = 0; j < n; j++) {
      const z = (j + 0.5) * cell + north;
      const cuts: number[] = [];
      for (let k = 0; k < p.length; k++) {
        const [ax, az] = p[k]!;
        const [bx, bz] = p[(k + 1) % p.length]!;
        if (az <= z !== bz <= z) cuts.push(ax + ((z - az) / (bz - az)) * (bx - ax));
      }
      cuts.sort((a, b) => a - b);
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        const from = Math.max(0, Math.ceil((cuts[k]! - west) / cell - 0.5));
        const to = Math.min(n - 1, Math.ceil((cuts[k + 1]! - west) / cell - 0.5) - 1);
        for (let i = from; i <= to; i++) {
          const c = (j * n + i) * DEEP;
          for (let d = 0; d < DEEP; d++)
            if (!out[c + d]) {
              out[c + d] = r + 1;
              break;
            }
        }
      }
    }
  }
  return out;
}

/** Everything the shader needs to know, for a square `size` metres wide around `at`. `textures` is where new ones are noted. */
export function rockUniforms(
  rock: readonly RockDef[],
  size: number,
  sheets: RockSheets,
  textures: THREE.Texture[],
  at?: XZ,
): Record<string, THREE.IUniform> {
  if (rock.length > ROCK_MOST) console.warn(`rock: only the last ${ROCK_MOST} of ${rock.length} are drawn`);
  const list = rock.slice(-ROCK_MOST);
  const map = new THREE.DataTexture(rockMap(list, size, at), ROCK_CELLS, ROCK_CELLS, THREE.RGBAFormat);
  map.needsUpdate = true;
  textures.push(map);
  const defs = Array.from({ length: ROCK_MOST }, (_, k) => {
    const r = list[k];
    return new THREE.Vector4(
      r ? KINDS.indexOf(r.kind) : 0,
      r?.from ?? -1e5,
      r?.to ?? 1e5,
      r ? (r.strength ?? 1) : 0,
    );
  });
  return {
    uRockMap: { value: map },
    uRock: { value: defs },
    uRockTint: {
      value: Array.from({ length: ROCK_MOST }, (_, k) => new THREE.Vector3(...(list[k]?.tint ?? [1, 1, 1]))),
    },
    uWall: { value: sheets.tone },
    uWallN: { value: sheets.form },
  };
}

const glsl = (c: readonly number[]) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`;

interface Look {
  /** Two colours that change with height, two that change along the wall, and what runs down it. All linear albedo. */
  tones: readonly [Tone, Tone, Tone, Tone];
  stain: Tone;
  /** How much of the wall the stain takes, 0-1. */
  stained: number;
  /** Colour of what lies below: broken stone, or crust. */
  fan: Tone;
  /** 1 - cosine of the slope from which on, and by which fully, rock looks out of its own debris. */
  bare: readonly [number, number];
  /** The same for the debris itself, before grass and litter take over. */
  loose: readonly [number, number];
  /** Metres from one height colour to the next. */
  beds: number;
  /** How much of the hue the photograph has a say in. */
  photo: number;
  /** Sheet of the wall, metres a tile, depth of its relief. */
  sheet: readonly [number, number, number];
}
type Tone = readonly [number, number, number];

/** Taken from photographs of each wall in the park, sunlit side. */
export const LOOKS: Record<RockKind, Look> = {
  // The Narrows, Overhanging Cliff: brown-grey, pale where dust lies.
  basalt: {
    tones: [
      [0.175, 0.14, 0.108],
      [0.125, 0.106, 0.092],
      [0.205, 0.152, 0.104],
      [0.15, 0.132, 0.118],
    ],
    stain: [0.062, 0.054, 0.05],
    stained: 0.35,
    fan: [0.21, 0.17, 0.13],
    bare: [0.2, 0.34],
    loose: [0.12, 0.24],
    beds: 9,
    photo: 0.25,
    sheet: [0, 20, 1],
  },
  // The Grand Canyon: cream and yellow, pink and rust where iron was, brown by the river.
  rhyolite: {
    tones: [
      [0.54, 0.42, 0.235],
      [0.53, 0.365, 0.15],
      [0.47, 0.29, 0.19],
      [0.5, 0.44, 0.34],
    ],
    stain: [0.33, 0.145, 0.068],
    stained: 0.5,
    fan: [0.5, 0.39, 0.225],
    bare: [0.24, 0.38],
    loose: [0.1, 0.2],
    beds: 26,
    photo: 0.42,
    sheet: [1, 48, 1],
  },
  // Golden Gate, Fairy Falls, the hoodoos of The Narrows: tan and grey-brown, dark varnish, orange lichen.
  tuff: {
    tones: [
      [0.33, 0.265, 0.18],
      [0.25, 0.205, 0.15],
      [0.36, 0.27, 0.155],
      [0.28, 0.25, 0.205],
    ],
    stain: [0.085, 0.074, 0.066],
    stained: 0.45,
    fan: [0.33, 0.28, 0.205],
    bare: [0.26, 0.4],
    loose: [0.12, 0.22],
    beds: 14,
    photo: 0.45,
    sheet: [2, 36, 1],
  },
  // Calcite Springs: white, sulphur yellow, rust in streaks. Not whiter than paper in shade, or the sun burns it out.
  calcite: {
    tones: [
      [0.56, 0.53, 0.46],
      [0.52, 0.45, 0.31],
      [0.55, 0.47, 0.22],
      [0.5, 0.48, 0.44],
    ],
    stain: [0.36, 0.2, 0.09],
    stained: 0.42,
    fan: [0.54, 0.51, 0.44],
    bare: [0.34, 0.52],
    loose: [0.02, 0.07],
    beds: 17,
    photo: 0.6,
    sheet: [1, 34, 0.6],
  },
  // The Thunderer, Barronette: dark flows of the Absarokas with paler rubble on every ledge.
  andesite: {
    tones: [
      [0.15, 0.122, 0.098],
      [0.118, 0.105, 0.098],
      [0.17, 0.125, 0.092],
      [0.135, 0.128, 0.108],
    ],
    stain: [0.06, 0.054, 0.052],
    stained: 0.4,
    fan: [0.195, 0.168, 0.138],
    bare: [0.2, 0.34],
    loose: [0.08, 0.18],
    beds: 40,
    photo: 0.5,
    sheet: [3, 90, 1],
  },
};

/** Metres from the bottom to the top of each sheet's relief, as tools/textures/rock.py prints them. */
const DEPTH = [1.3, 4.5, 2.9, 5.6, 1.7];
/** How much of each sheet's own light and dark is kept. */
const CALM = [0.9, 0.9, 0.72, 0.85, 0.42];

const row = (name: string, type: string, f: (l: Look) => string) =>
  `const ${type} ${name}[${KINDS.length}] = ${type}[](${KINDS.map((k) => f(LOOKS[k])).join(', ')});\n`;
const num = (v: number) => v.toFixed(4);

export const ROCK_HEAD = /* glsl */ `
#ifndef HOLE
/** Conifers of a slope seen from across the valley, a cell each: cones, the lower before the upper, dark between them. */
float crowns(vec2 q) {
  float i = floor(q.x), x = abs(q.x - i - 0.5) * 2.0;
  float y = q.y + hash12(vec2(i, 3.7)) * 9.0, j = floor(y), r = hash12(vec2(i, j));
  y = (y - j) * (0.8 + 0.4 * r);
  return mix(0.42, 0.78 + 0.5 * r + 0.25 * y, smoothstep(0.2, -0.2, x - 1.05 + y));
}
#endif
#ifdef ROCK
uniform sampler2D uRockMap;
uniform vec4 uRock[${ROCK_MOST}]; // kind, from, to, strength
uniform vec3 uRockTint[${ROCK_MOST}];
uniform sampler2DArray uWall, uWallN;
${row('ROCK_A', 'vec3', (l) => glsl(l.tones[0]))}${row('ROCK_B', 'vec3', (l) => glsl(l.tones[1]))}${row('ROCK_C', 'vec3', (l) => glsl(l.tones[2]))}${row('ROCK_D', 'vec3', (l) => glsl(l.tones[3]))}${row('ROCK_STAIN', 'vec4', (l) => `vec4(${glsl(l.stain)}, ${num(l.stained)})`)}${row('ROCK_FAN', 'vec4', (l) => `vec4(${glsl(l.fan)}, ${num(l.photo)})`)}${row('ROCK_EDGE', 'vec4', (l) => `vec4(${[...l.bare, ...l.loose].map(num).join(', ')})`)}const float ROCK_DEPTH[5] = float[](${DEPTH.map(num).join(', ')});
const float ROCK_CALM[5] = float[](${CALM.map(num).join(', ')});
${row('ROCK_SHEET', 'vec4', (l) => `vec4(${[...l.sheet, l.beds].map(num).join(', ')})`)}
/** The polygon this place belongs to: number, or -1. The edge between two is ragged, by \`ragged\` metres. \`gap\`: metres below the next. */
int rockAt(vec3 p, float ragged, out float gap) {
  gap = 1e3;
  vec2 j = vec2(vnoise(p.xz / ragged * 0.4) + 0.5 * vnoise(p.xz / ragged * 1.3), vnoise(p.xz / ragged * 0.4 + 31.0) + 0.5 * vnoise(p.xz / ragged * 1.3 + 17.0)) - 0.75;
  vec2 at = (p.xz + j * ragged - uAt) / uField.y + 0.5;
  if (at != clamp(at, 0.0, 1.0)) return -1;
  vec4 id = floor(texelFetch(uRockMap, ivec2(at * ${ROCK_CELLS}.0), 0) * 255.0 + 0.5);
  // Flows end in steps, a few columns each.
  float y = p.y + (floor(vnoise(p.xz * 0.21) * 5.0) - 2.0) * 0.8 + (vnoise(p.xz * 0.05 + 9.0) - 0.5) * 4.0;
  for (int k = 0; k < ${DEEP}; k++) {
    int i = int(id[k]) - 1;
    if (i < 0) return -1;
    if (y > uRock[i].y && y < uRock[i].z) return i;
    if (y <= uRock[i].y) gap = min(gap, uRock[i].y - y);
  }
  return -1;
}
/** One sheet from the front: \`t\` points along the wall. RGB: colour around 1, A: height; \`n\`: slope along the wall and up it. */
vec4 sheet(float layer, vec2 q, vec2 qx, vec2 qy, float tile, out vec2 n) {
  // The strips are stored top row first.
  const vec2 up = vec2(1.0, -1.0);
  vec3 uv = vec3(q / tile * up, layer);
  n = textureGrad(uWallN, uv, qx / tile * up, qy / tile * up).rg * 2.0 - 1.0;
  n /= sqrt(max(1.0 - dot(n, n), 0.06));
  vec4 c = textureGrad(uWall, uv, qx / tile * up, qy / tile * up);
  return vec4(c.rgb * 2.0, c.a);
}
/** Metres along the wall and up it; on debris, which leans, up the slope. */
vec2 onWall(vec3 p, vec2 t, bool wall) {
  return vec2(dot(p.xz, t), wall ? p.y : 0.57 * p.y - 0.82 * dot(p.xz, vec2(t.y, -t.x)));
}
/** Where the wall is one colour or the other, and where water runs down it. */
vec2 weather(vec3 p, vec2 t, float grow) {
  float along = dot(p.xz, t);
  float place = vnoise(vec2(along * 0.021, p.y * 0.013) + 3.0) * 0.65 + vnoise(vec2(along * 0.11, p.y * 0.06)) * 0.35;
  float run = vnoise(vec2(along * 0.34, p.y * 0.022) / grow) * 0.6 + vnoise(vec2(along * 1.3, p.y * 0.05) / grow) * 0.4;
  return vec2(place, run);
}
struct Stone { vec3 color; vec3 normal; float share; float lit; };
/**
 * What the wall is made of at \`p\`. \`flat_\`: normal of the ground; \`broad\`: the same over tens of metres; \`seen\`: the
 * photograph; \`green\`: how much grows here; \`grow\`: sheets are laid this much larger.
 */
Stone stoneAt(vec3 p, vec3 px, vec3 py, vec3 flat_, vec2 broad, vec3 seen, float green, int id, float gap, float grow, float dist) {
  Stone s = Stone(vec3(0.0), vec3(0.0), 0.0, 1.0);
  int kind = int(uRock[id].x);
  vec4 edge = ROCK_EDGE[kind], what = ROCK_SHEET[kind];
  float tilt = 1.0 - flat_.y;
  if (tilt < edge.z * 0.7) return s;
  // The face looks one of eight ways, and changes over where the relief stands highest.
  float turn = (atan(broad.y, broad.x) / 0.7853982) + 0.5, k = floor(turn), f = turn - k;
  float a = k * 0.7853982 + 1.5707963, b = (f > 0.5 ? k + 1.0 : k - 1.0) * 0.7853982 + 1.5707963;
  vec2 ta = vec2(cos(a), sin(a)), tb = vec2(cos(b), sin(b)), face = vec2(ta.y, -ta.x);
  float tile = what.y * grow, near = exp(-dist / (90.0 * grow));
  // Debris and crust first: does the bare wall look out here?
  float bare = smoothstep(edge.x, edge.y, tilt + (vnoise(vec2(dot(p.xz, ta) * 0.11, p.y * 0.05) / grow) - 0.5) * 0.1);
  vec4 c; vec2 n;
  float layer = bare > 0.5 ? what.x : 4.0;
  if (bare < 0.5) tile = 40.0 * grow;
  bool wall = bare > 0.5;
  vec2 q = onWall(p, ta, wall), qx = onWall(px, ta, wall), qy = onWall(py, ta, wall);
  float calm = ROCK_CALM[int(layer)];
  // No bed is as thick as the next.
  q.y += (vnoise(vec2(q.x * 0.009, q.y * 0.021) / grow) - 0.5) * tile * 0.4;
#ifdef RELIEF
  // What stands out hides what lies behind it, and keeps the sun from it.
  float deep = ROCK_DEPTH[int(layer)] * grow, sunny = dot(uSunDir.xz, face);
  if (dist < 260.0 * grow) {
    vec3 v = normalize(cameraPosition - p);
    // From a blurred relief: a sharp one would tear the picture into swirls.
    float lod = log2(float(textureSize(uWall, 0).x) * deep * 0.4 / tile);
    float high = textureLod(uWall, vec3(q / tile * vec2(1.0, -1.0), layer), max(lod, log2(length(qx) / tile * float(textureSize(uWall, 0).x)))).a;
    q += (0.7 - high) * deep * vec2(dot(v.xz, ta), v.y) / max(dot(v.xz, face), 0.5) * -0.6 * smoothstep(260.0 * grow, 120.0 * grow, dist) * smoothstep(1.0, 25.0, dist);
  }
#endif
  c = sheet(layer, q, qx, qy, tile, n);
#ifdef RELIEF
  if (sunny > 0.03) {
    vec2 slide = vec2(dot(uSunDir.xz, ta), uSunDir.y) / max(sunny, 0.18);
    float open_ = 1.0;
    for (int k = 1; k <= RELIEF; k++) {
      float d = (1.0 - c.a) * float(k) / float(RELIEF + 1);
      float h = textureGrad(uWall, vec3((q + slide * d * deep) / tile * vec2(1.0, -1.0), layer), qx / tile, qy / tile).a;
      open_ = min(open_, 1.0 - smoothstep(0.02, 0.14, h - c.a - d));
    }
    s.lit = open_;
  }
#endif
  float edgeW = 0.5 - abs(f - 0.5), own = 1.0;
  vec2 worn = weather(p, ta, grow);
  if (edgeW < 0.16) {
    vec2 m; vec4 d = sheet(layer, onWall(p, tb, wall) + 7.3, onWall(px, tb, wall), onWall(py, tb, wall), tile, m);
    float w = smoothstep(-0.16, 0.16, edgeW + 0.18 * (c.a - d.a));
    // What only one of the two sheets has is gone where they meet.
    own = smoothstep(0.0, 0.16, edgeW);
    c = mix(d, c, w);
    s.normal += vec3(tb.x, 0.0, tb.y) * m.x * (1.0 - w);
    n.y = mix(m.y, n.y, w); n.x *= w;
    worn = mix(weather(p, tb, grow), worn, smoothstep(-0.16, 0.16, edgeW));
    s.lit = mix(1.0, s.lit, own);
  }
#ifdef RELIEF
  // The same sheet again, much larger: no two bays of a wall are alike.
  {
    const vec2 u = vec2(0.231, -0.231);
    vec3 uv = vec3(q / tile * u + 0.37, layer);
    vec4 big = textureGrad(uWall, uv, qx / tile * u, qy / tile * u);
    c.rgb *= mix(vec3(1.0), mix(vec3(1.0), big.rgb * 2.0, 0.75 * calm) * (0.72 + 0.4 * big.a), own);
    n += (textureGrad(uWallN, uv, qx / tile * u, qy / tile * u).rg * 2.0 - 1.0) * 0.6 * calm * own;
  }
#endif
  // And much smaller, for whoever stands close.
  near *= own;
  if (near > 0.03) {
    // Weathered ribs are cracked rock too, seen from here.
    vec2 m; vec4 d = sheet(layer == 1.0 ? 2.0 : layer, q + 11.0, qx, qy, tile / (layer == 1.0 ? 5.3 : 6.7), m);
    c.rgb *= mix(vec3(1.0), d.rgb, near * 0.8);
    n += m * near * 0.7;
  }
  // Rain cuts rills where it runs fast; a gentle fan is smooth.
  float steepish = smoothstep(0.12, 0.3, tilt);
  float rise = wall ? what.z : 0.4 * steepish;
  if (!wall) calm *= 0.35 + 0.65 * steepish;
  // Where the wall sinks into its debris, neither stands out.
  float edges = smoothstep(0.0, 0.35, abs(bare - 0.5));
  calm *= 0.25 + 0.75 * edges;
  rise *= 0.35 + 0.65 * edges;
  c.rgb = mix(vec3(1.0), c.rgb, calm);
  s.lit = mix(1.0, s.lit, calm);
  s.normal = (s.normal + vec3(ta.x, 0.0, ta.y) * n.x + vec3(0.0, n.y, 0.0)) * rise;

  // Colour: by height, along the wall, and what the rain has carried down.
  float bed = vnoise(vec2(dot(p.xz, vec2(0.7)) * 0.012, p.y / what.w + 0.6 * vnoise(p.xz * 0.02)) + float(kind) * 7.0);
  float place = worn.x, run = worn.y;
  vec3 tone = mix(mix(ROCK_A[kind], ROCK_B[kind], smoothstep(0.3, 0.7, bed)), mix(ROCK_C[kind], ROCK_D[kind], smoothstep(0.35, 0.65, bed)), smoothstep(0.35, 0.65, place));
  vec4 stain = ROCK_STAIN[kind];
  float stained = smoothstep(1.0 - stain.a * 0.75, 1.12 - stain.a * 0.45, run + (place - 0.5) * 0.4 + (0.5 - c.a) * 0.25);
  tone = mix(ROCK_FAN[kind].rgb * (0.9 + 0.2 * place), tone, mix(0.35, 1.0, bare));
  tone = mix(tone, stain.rgb, stained * mix(0.16, 0.85, bare));
  tone *= uRockTint[id];
  // The photograph knows the real yellow from the real white, but not in the shade it was taken in.
  float lum = dot(seen, vec3(0.2126, 0.7152, 0.0722)), mine = dot(tone, vec3(0.2126, 0.7152, 0.0722));
  // Air and haze between the ground and the aeroplane have taken a third of its colour.
  vec3 hue = max(mix(vec3(1.0), seen / max(lum, 0.02) * vec3(1.03, 1.0, 0.9), 1.5), 0.05);
  // Shade on it is blue, moss green. The stone is neither.
  hue = min(hue, vec3(9.0, 0.97, 0.91) * hue.r);
  float trust = ROCK_FAN[kind].a * smoothstep(0.03, 0.12, lum) * mix(1.25, 1.0, bare);
  tone = mix(tone, hue * mine * clamp(pow(lum / 0.33, 0.45), 0.55, 1.18), clamp(trust, 0.0, 0.9));
  // Below a lava flow the softer bed has worn back: shade, then damp and dust.
  s.color = tone * c.rgb * mix(0.2, 1.0, smoothstep(0.0, 2.6, gap)) * mix(0.75, 1.0, smoothstep(1.0, 8.0, gap));
  float loose = smoothstep(edge.z, edge.w, tilt);
  s.share = max(bare, loose * (1.0 - green)) * uRock[id].w;
  return s;
}
#endif
`;

/** At the end of HOLE_COLOR. Turf, sand, water and wood keep their ground. */
export const ROCK_HOLE = /* glsl */ `
  Stone_ stone = Stone_(vec3(0.0), 0.0, 1.0);
#ifdef ROCK
  {
    float keep = (1.0 - max(max(mown, sandM), max(rough, waterM)));
    if (keep > 0.0 && groundN.y < 0.985) {
      float gap;
      int id = rockAt(wp, 5.0, gap);
      if (id >= 0) {
        vec3 low = textureLod(uPhoto, vec2(fuv.x, 1.0 - fuv.y), 3.5).rgb;
        low = pow(low, vec3(uGrade.z)) * uGrade.x;
        vec2 broad = textureLod(uNormals, fuv, 3.5).rg;
        Stone s = stoneAt(wp, wx, wy, groundN, broad, low, clamp(cov.g + cov.r * 1.4, 0.0, 1.0), id, gap, 1.0, dist);
        s.share *= keep;
        diffuseColor.rgb = mix(diffuseColor.rgb, s.color, s.share);
        stone = Stone_(s.normal * s.share, s.share, mix(1.0, s.lit, s.share));
      }
    }
  }
#endif
`;

/**
 * In a ring, before the rock. A photograph from above has no trees on it, only their tops, and on a slope across the
 * valley it smears even those. Where it is dark and green, rows of crowns stand on the slope: as fine as they are over
 * there, and gone where one would be smaller than a pixel. `ringAt` is the place, `wood` how much forest it is.
 */
export const RING_WOOD = /* glsl */ `
  vec3 ringAt = cameraPosition + vRay;
  float wood = smoothstep(0.9, 1.05, photo.g / max(photo.r, 1e-3)) * smoothstep(0.17, 0.07, photo.g) * step(length(vXZ), 16000.0);
  {
    vec2 b = textureLod(uNormals, fuv, 1.0).rg;
    float turn = floor(atan(b.y, b.x) / 0.7853982 + 0.5) * 0.7853982;
    vec2 q = vec2(dot(ringAt.xz, vec2(-sin(turn), cos(turn))), ringAt.y), px = fwidth(q);
    float lean = smoothstep(0.015, 0.06, 1.0 - groundN.y);
    float seen = smoothstep(4.4, 1.6, max(px.x, px.y * 0.7)) * lean * wood;
    if (seen > 0.0) {
      float c = crowns(q / vec2(6.2, 9.5));
#ifndef LEAN
      c = max(c, 0.92 * crowns(q / vec2(7.4, 11.0) + 0.47));
#endif
      diffuseColor.rgb *= mix(1.0, c * 1.12, seen);
    }
    // Beyond that, stands: some older and darker than the next. And on open ground runnels, down the slope.
    float far = smoothstep(26.0, 9.0, max(px.x, px.y));
    float stand = vnoise(q / vec2(23.0, 31.0)) * 0.6 + vnoise(q / vec2(9.0, 14.0) + 5.0) * 0.4 - 0.5;
    float runnel = vnoise(q / vec2(13.0, 90.0)) * 0.6 + vnoise(q / vec2(6.0, 24.0) + 3.0) * 0.4 - 0.5;
    diffuseColor.rgb *= 1.0 + far * lean * mix(0.5 * runnel, 0.7 * stand, wood);
  }
`;

/** At the end of RING_COLOR. */
export const ROCK_RING = /* glsl */ `
  Stone_ stone = Stone_(vec3(0.0), 0.0, 1.0);
#ifdef ROCK
  vec3 ax_ = dFdx(ringAt), ay_ = dFdy(ringAt);
  if (groundN.y < 0.96) {
    float gap;
    int id = rockAt(ringAt, 24.0, gap);
    if (id >= 0) {
      vec2 broad = textureLod(uNormals, fuv, 2.0).rg;
      vec3 low = textureLod(uPhoto, vec2(fuv.x, 1.0 - fuv.y), 2.0).rgb;
      low = pow(low, vec3(uGrade.z)) * uGrade.x;
      Stone s = stoneAt(ringAt, ax_, ay_, groundN, broad, low, max(wood, smoothstep(1.0, 1.15, photo.g / max(photo.r, 1e-3))), id, gap, 1.7, length(vRay));
      s.share *= 1.0 - wood * 0.85;
      diffuseColor.rgb = mix(diffuseColor.rgb, s.color, s.share);
      stone = Stone_(s.normal * s.share, s.share, mix(1.0, s.lit, s.share));
    }
  }
#endif
`;

/** After ROCK_RING: old snow. It lies where the wind drops it and the sun does not reach: high up, turned north, in the hollows. */
export const SNOW_RING = /* glsl */ `
#ifdef SNOW
  {
    float y = ringAt.y, s = uField.y / 512.0;
    vec2 e = vec2(clamp(s, 7.0, 40.0) / uField.y, 0.0);
    float lod = log2(max(e.x * uField.x * 0.7, 1.0));
    float hollow = textureLod(uNormals, fuv - e.xy, lod).r - textureLod(uNormals, fuv + e.xy, lod).r + textureLod(uNormals, fuv - e.yx, lod).g - textureLod(uNormals, fuv + e.yx, lod).g;
    vec2 b = textureLod(uNormals, fuv, lod + 1.0).rg;
    float patchy = fbm(vec2(dot(vXZ, vec2(0.8, 0.6)), y * 1.7) / 46.0) - 0.5;
    // In the lee of a ledge it keeps to the ledge, in thin lines.
    float shelf = smoothstep(0.62, 0.86, groundN.y);
    float score = 0.42 * clamp(hollow * 1.6, -0.6, 1.0) + 0.34 * clamp(-b.y * 1.7, -1.0, 1.0) + 0.3 * clamp((y - 2700.0) / 420.0, -1.4, 1.0) + 0.5 * patchy + 0.16 * shelf - 0.5 * smoothstep(0.66, 0.42, groundN.y);
    float lies = smoothstep(0.0, 0.12, score - mix(0.62, -0.5, uSnow)) * step(0.001, uSnow);
    // Not under trees, and grey with dust by September.
    lies *= 1.0 - smoothstep(1.0, 1.2, photo.g / max(photo.r, 1e-3)) * smoothstep(0.2, 0.08, photo.g);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.74, 0.76, 0.79) * (0.88 + 0.2 * patchy), lies);
    stone.normal *= 1.0 - 0.75 * lies;
  }
#endif
`;

/** Declared even without rock, so that what follows in terrain.ts can count on it. */
export const ROCK_TYPE = 'struct Stone_ { vec3 normal; float share; float lit; };\n';

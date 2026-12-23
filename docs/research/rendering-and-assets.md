# Rendering and assets

Scope: photorealistic real-time golf landscape on three.js 0.188 / WebGL2, desktop and phone, no server. Checked 2026-12-23.

How to read this file:
- **[tested]** = run or HEAD-requested in this session. **[estimate]** = engineering judgement, no measurement. **[unverified]** = could not be confirmed.
- github.com pages are blocked in this session (HTTP 403 from its proxy). Licences were read from the LICENSE files on raw.githubusercontent.com. All other full links in this file answered 200 (the NPS audio base path is only a prefix and gives 404 by itself).
- No phone was available. Every frame-time statement for phones is an estimate until it is profiled on real hardware.
- The GLSL in Appendix A compiled and rendered in one scene with three 0.188.0 `WebGLRenderer` in headless Chromium (SwiftShader), GL error 0, no shader warnings [tested]. That proves correctness of the code path, not speed.

## 1. Decisions at a glance

| Topic | Decision | Main reason |
|---|---|---|
| Renderer | `WebGLRenderer`, GLSL | Faster on CPU than `WebGPURenderer` today; fewer iOS risks (section 2) |
| Terrain | CDLOD quadtree, one instanced grid patch, height from an `R16UI` texture at 1 cm steps, no skirts | One draw call, crack-free when the range rule in 3.2 holds [tested] |
| Ground colour | Delit NAIP macro x mean-normalised detail (`macro * detail/mean`) | Keeps true Yellowstone colour, adds near detail |
| Anti-repeat | Hex tiling on high tiers and only inside the detail fade; biplanar on cliffs | 3 fetches per map per pixel is too much for low phones |
| Sun shadows | Baked sun visibility from lidar terrain + canopy surface; `SunLight` 2-cascade CSM only near the player | Real forest shadows at 1 m with no shadow-pass cost |
| Ambient occlusion | Baked from the DEM and into assets. No SSAO | r188 removed the WebGL AO passes; `n8ao` pulls in a package that excludes r188 |
| Forest | 2 mesh LODs + 16x4 view-atlas impostor, alpha-to-coverage | 2 triangles per far tree, good for thousands of lidar trees |
| Grass | Instanced blades near, cards mid, texture far | Section 6 |
| Sky | three `Sky` (or CC0 pure-sky HDRI) baked to an environment map; analytic aerial perspective in each material | Volumetric clouds are desktop-ultra only |
| Tone mapping | ACES Filmic or AgX plus a colour grade for 3D; none for the map | AgX looked flat on greens in the test render |
| Textures | KTX2: ETC1S for colour, UASTC for normals | 4 to 8 bits per texel on GPU instead of 32 |
| Golfer | MPFB2 human (CC0 output) + CMU subject 64 swing | Full pipeline ran headless [tested] |
| Animals | Objaverse CC BY GLBs (bison, wolf, bear, raven, eagle); elk needs work | Direct downloads without login [tested] |
| Audio | NPS Yellowstone sound library (public domain) + BigSoundBank (CC0) + synthesised ball/cup sounds | Real park recordings |

## 2. Renderer: WebGLRenderer now

Evidence:
- A May 2026 test of 4,000 meshes on r183 measured CPU render time 4.5 ms with `WebGLRenderer` and 9.7 ms with `WebGPURenderer`; the first frame took 32 ms against 167 ms. The gap is the same with the WebGPU and the WebGL2 backend. https://discourse.threejs.org/t/webgpurenderer-2x-slower-cpu-and-5-10x-slower-first-frame-than-webglrenderer-on-many-mesh-scenes-r183-same-on-both-backends/91904
- WebGPU reach is good (caniuse data: 86.7% full support, on by default in iOS Safari 26+), so availability is no longer the blocker. https://github.com/Fyrd/caniuse/blob/main/features-json/webgpu.json
- iOS stability is the blocker. WebKit fixed a crash with instanced vertex buffers (https://bugs.webkit.org/show_bug.cgi?id=302711) and a GPU-process leak (https://bugs.webkit.org/show_bug.cgi?id=303203). A second leak was still measured on iOS 27.2 and was only fixed in WebKit main in November 2026 (https://bugs.webkit.org/show_bug.cgi?id=329399). Users stay on affected versions for months.

What we give up with WebGL: compute culling, `GTAONode`/`SSRNode`, TSL sky and cloud nodes, and three's own `Impostor`/`ImpostorAtlas` add-ons (they import `three/tsl`, so they do not work with `WebGLRenderer` [tested in source]).

Port path: keep each effect as a small pure GLSL function (as in Appendix A). They map one-to-one to TSL `Fn`s later.

### 2.1 Setup

```ts
const renderer = new THREE.WebGLRenderer({
  antialias: true,                       // 4x MSAA, also needed for alpha-to-coverage
  powerPreference: 'high-performance',
  outputBufferType: tier.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, // constructor-only
  reversedDepthBuffer: true,             // needs EXT_clip_control; three warns and falls back
});
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.8;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
if (tier.hdr) renderer.setEffects([new UnrealBloomPass(half, 0.12, 0.5, 1.0)]); // no OutputPass needed
const camera = new THREE.PerspectiveCamera(50, aspect, 0.2, 40000);
```

- `setEffects` works only with a half-float or float output buffer. Tone mapping and colour space are then applied automatically.
- If reversed depth is missing, near 0.2 / far 40,000 will z-fight in the distance. Fallback: raise near to 0.5 and draw the far ring first in its own pass with its own near/far, then `clearDepth()`.

### 2.2 r188 traps (three migration guide, https://github.com/mrdoob/three.js/wiki/Migration-Guide)

- Removed: `GTAOPass`, `SAOPass`, `SSAOPass`, `SSRPass`, `TAARenderPass`, `Water2`, `Refractor`, `ProgressiveLightMap`, `GammaCorrectionShader`. `Water.js`, `Reflector`, `Sky`, `UnrealBloomPass`, `SMAAPass`, `FXAAPass`, `LUTPass` remain.
- `HemisphereLight` and `AmbientLight` now also add specular. With an environment map as well, lower the hemisphere intensity.
- Multi-bounce AO now applies to every AO source, so baked AO looks weaker. Bake it darker; do not set `aoMapIntensity` above 1.
- **`postprocessing` 6.39.6 declares `three >=0.168.0 <0.188.0`, so `npm i three@0.188.0 postprocessing` fails with ERESOLVE [tested].** This also hits `n8ao` 2.1.2 (its module imports `postprocessing`) and `three-good-godrays`; `@takram/three-atmosphere` 0.19.1 installs with an override warning. Use three's own passes. If takram is wanted for desktop-ultra, either pin three 0.187 or add an npm `overrides` entry and test it.

### 2.3 Package shortlist (versions and licences from npm)

| Package | Version | Licence | Use |
|---|---|---|---|
| three | 0.188.0 | MIT | core |
| @three.ez/instanced-mesh | 0.3.16 | MIT | `InstancedMesh2`: per-instance culling, BVH, LOD |
| three-mesh-bvh | 0.10.1 | MIT | ray casts against assets (terrain uses the height array) |
| @takram/three-atmosphere | 0.19.1 | MIT | optional desktop sky (three 8 MB LUT .bin files, or about 9.4 MB as EXR) |
| @takram/three-clouds | 0.7.6 | MIT | optional desktop-ultra clouds |
| gltfpack | 1.3.0 | MIT | mesh quantise + meshopt. The npm build has **no** texture compression [tested] |
| ktx2-encoder | 0.6.0 | MIT | KTX2 in Node with no native tool; has a gltf-transform plug-in [tested] |
| @gltf-transform/core, /cli | 4.5.1 | MIT | GLB edits. Its `etc1s`/`uastc` commands need the native `ktx` binary; use ktx2-encoder instead [tested] |

`toktx` and `ktx-software` are not on npm. pip `pyktx` 4.4.2 has no Linux wheel. bpy 5.3.1 from pip has no Draco or meshopt library, so export plain GLB and compress afterwards.

## 3. Terrain

### 3.1 Height storage

- Do not use half-float heights. At 2,048 to 4,096 m a half float has a 2 m step.
- Use `R16UI` with 1 cm steps and a base elevation per dataset: range 655 m. It is core WebGL2 and needs no float-filter extension. Filter by hand with `texelFetch` (Appendix A, `hAt`).

```ts
const t = new THREE.DataTexture(u16, N, N, THREE.RedIntegerFormat, THREE.UnsignedShortType);
t.internalFormat = 'R16UI'; t.minFilter = t.magFilter = THREE.NearestFilter;
t.unpackAlignment = 2; t.needsUpdate = true;
```

- Far ring: 10 m data covers up to 40 km across. Yellowstone relief there exceeds 655 m, so use 5 cm steps (3,277 m range).
- Keep the same `Uint16Array` on the CPU for ball physics and camera collision, so the ball never floats or sinks relative to the drawn ground. Near the ball the mesh is LOD 0 with morph 0, so its vertices equal the data. Between vertices the GPU draws two flat triangles, which differ from bilinear by up to `|h10 + h01 - h00 - h11| / 4`. Physics must therefore use the mesh's triangle split (diagonal from (1,0) to (0,1), as in the test grid):

```ts
const h = fx + fz <= 1
  ? h00 + fx * (h10 - h00) + fz * (h01 - h00)
  : h11 + (1 - fx) * (h01 - h11) + (1 - fz) * (h10 - h11);
```

- Greens and tees need smoother shape than 1 m lidar gives. Add a 0.25 m height texture per green (64 x 64 m = 256 x 256 texels, 131 KB) and two extra quadtree levels over greens only: 0.5 m quads to 65 m and 0.25 m quads to 32 m [estimate].

### 3.2 LOD: CDLOD, instanced

CDLOD (Strugar) picks quadtree nodes by distance and morphs odd vertices onto even ones in the vertex shader. Paper and code: https://github.com/fstrugar/CDLOD (MIT). A three.js forum forest demo instead uses `BatchedMesh` tiles simplified by meshoptimizer (https://discourse.threejs.org/t/a-forest-of-octahedral-impostors/85735); that costs preprocessing and pops, so it is second choice. Geometry clipmaps need more moving parts for no gain at this size.

Rule for crack-free borders without skirts (derived here, and confirmed in the test render: visible cracks when broken, none when met):

```
s(l)   = patch size at level l          (s(l+1) = 2 s(l))
R(l)   = distance where level l ends    (R(l+1) = 2 R(l))
rho    = morph start / R                (morph runs from rho*R to R)
need:  R(0) >= 2.83 * s(0) / (2*rho - 1)
rho = 0.85  ->  R(0) >= 4.05 * s(0)
```

Use the same distance measure in the CPU selection and in the shader. The test used horizontal distance in both. For high fly-over cameras add camera height above ground to both.

| | Phone | Desktop |
|---|---|---|
| Grid | 32 x 32 quads | 64 x 64 quads |
| LOD 0 patch / quad size | 32 m / 1 m | 64 m / 1 m |
| R(0), rho | 130 m, 0.85 | 260 m, 0.85 |
| Levels to 20 km | 9 (32 m to 8.2 km patches) | 8 |

Counts for the full 20 km radius, frustum-culled only (calculated with the selection rule above):

| View | Patches in view | Triangles |
|---|---|---|
| Phone portrait, 25 degree horizontal field of view | 82 of 569 | 168 k |
| Phone landscape, 90 degrees | 171 of 569 | 350 k |
| Desktop, 80 degrees | 148 of 506 | 1.2 M |

Many far patches sit behind ridges. A per-patch horizon test (min/max height against the skyline seen so far, front to back) lowers this further. If desktop needs relief, use R(0) = 130 m with 32-quad patches there too.

- All patches go in one `InstancedBufferGeometry` with `iPatch = (x, z, size, lod)`. Rebuild the instance list when the camera moves more than 4 m. That is one draw call.
- Inner 1 m and outer 10 m data live in two textures. Blend over the outer 64 m of the inner square: `h = mix(hFar, hNear, smoothstep(0., 64., distToInnerEdge))`.
- The mesh needs the same displacement in `customDepthMaterial` if terrain casts into the CSM. On phones do not cast terrain shadows; the bake covers them.

### 3.3 Macro colour: NAIP must be prepared first

NAIP already contains sun shading, shadows and tree crowns seen from above. Used raw it doubles the lighting and paints flat trees under the 3D ones. Offline steps:

1. Convert to linear.
2. De-light: `albedo = naip / (0.35 + 0.65 * vis * max(dot(N, L), 0) / L.y)` with `L` the sun at acquisition time, `N` from the DEM and `vis` the ray-marched sun visibility from the lidar surface. Clamp the divisor to at least 0.3. The 0.35/0.65 split is a starting guess: tune it until flat and sunlit slopes of the same cover match [estimate].
3. Where the canopy mask is 1, replace the colour with a blurred forest-floor colour (median of nearby non-canopy forest pixels, or `forrest_ground_03` mean colour).
4. Inside mown areas blend 60 to 80% towards a turf colour, but keep the low-frequency variation of NAIP.
5. Encode ETC1S with mipmaps.

### 3.4 Detail blending

Mean-preserving product: `albedo = macro * clamp(detail / detailMean, 0, 3)`. `detailMean` is the linear mean of the texture, computed at build time. When detail fades out the ratio goes to 1, so there is no colour jump.

- Detail fade: 40 to 120 m on desktop, 25 to 70 m on phone.
- Material weights in one RGBA8 texture: turf, dry meadow, forest litter or gravel, rock. Course fields in another: fairway, green, stripe angle, wetness.
- **Use `sampler2DArray` for the detail set.** WebGL2 guarantees only 16 fragment samplers. The tested terrain material uses 10 with arrays; with separate samplers it would be 16 before adding an environment map.
- Height-weighted blend: multiply each weight by `0.25 + height`.
- Cliffs: biplanar mapping (two fetches instead of three, https://iquilezles.org/articles/biplanar/) when slope is above about 40 degrees.
- Hex tiling (Mikkelsen, JCGT 11(2) 2022, https://jcgt.org/published/0011/03/05/) needs 3 fetches per map per pixel. Reference code: https://github.com/mmikk/hextile-demo (MIT). Enable from the High tier. Lower tiers instead mix the texture with itself at 0.27x scale.
- Phones low: one colour and one normal array fetch for the strongest layer only.

### 3.5 Turf look

- **Stripes.** Light and dark bands come from the grass leaning towards or away from the viewer, so they must depend on view direction, not be painted. `albedo *= 1 - 0.16 * lean * dot(mowDir, viewDirXZ) * mix(0.4, 1, grazing)`, `lean = +1/-1` per stripe. Stripe width 5 m for fairways, 1.5 m checkerboard on greens (same formula twice with rotated `mowDir`), 0.5 m single ring for the collar. Fade out when a stripe is under 1.5 pixels.
- **Green sheen.** Lift roughness-based reflection at grazing angles: `sheen = pow(1 - N.V, 3)`, albedo x 1.12 plus (0.012, 0.018, 0.006), roughness 0.62.
- **Wetness** (after Lagarde, https://seblagarde.wordpress.com/2013/03/19/water-drop-3a-physically-based-wet-surfaces/): albedo x 0.55, roughness towards 0.12, normals flattened by 70%. Drive it from distance to water, steam zones and weather.
- **Cut heights** need geometry cues: put a 3 to 5 cm step in the detail height at fairway edges and start blades exactly at the first-cut line.
- **Bunkers:** `dense_sand` detail, rake lines as a normal-map pattern with 6 cm pitch, a lip of grass cards around the edge.

## 4. Light, shadows, sky

### 4.1 Baked sun visibility (biggest win on phones)

Bake offline with numpy from the 1 m DEM and the lidar first-return surface (DSM). One 2048² texture for the play area per time-of-day preset:

| Channel | Content | Use |
|---|---|---|
| R | sun visibility, terrain only | everywhere |
| G | sun visibility, terrain + canopy | beyond the CSM range |
| B | sky visibility (AO), 16 directions x 200 m | multiplies ambient |

```glsl
float far = smoothstep(csmFar*0.8, csmFar, dist);
float sun = mix(bake.r * csmShadow, bake.g, far) * cloudShadow(P);
```

Ray march: `h_ray = h0 + 0.05 + t*tan(elev)`; soft edge = `clamp((h_ray - h_dsm) / (t*0.0093) + 0.5, 0, 1)`, minimum over t, where 0.0093 rad is the sun's angular diameter. Far ring: same bake at 10 m.

Ship 3 presets (early morning, midday, evening) rather than a free clock. A free clock needs a horizon-angle map (8 azimuths in two RGBA8 textures), with softer results.

### 4.2 Near dynamic shadows

`three/addons/lights/SunLight.js` is new and has two shadow cascades built in. It works with `WebGLRenderer`. Direction = position towards origin. `shadow.camera.far` limits the shadow range.

| | Phone low | Phone high | Desktop |
|---|---|---|---|
| `shadow.camera.far` | off; blob shadows | 60 m | 150 m |
| `mapSize` per cascade | - | 1024² | 2048² |
| Casters | golfer, flag as blobs | golfer, ball, flag, LOD0 trees, props | + LOD1 trees |

- Refresh the shadow map only when something moved: `renderer.shadowMap.autoUpdate = false; needsUpdate = true` while the camera or golfer moves. With wind-swayed trees, update at half rate.
- Give the ball a small extra contact blob (radius 4 cm, strength 0.6). CSM texels are too coarse for a 4.27 cm ball.

### 4.3 Sky, clouds, aerial perspective

- Base: three `Sky` (Preetham, now with procedural clouds: `cloudCoverage`, `cloudDensity`, `cloudScale` 0.0002, `cloudElevation`). `turbidity` is deprecated in r188; scale `mieCoefficient` instead. Render it once per preset into a cube target, run `PMREMGenerator`, and draw the cube as background.
- Alternative: Poly Haven pure-sky HDRIs (section 10). They look better than analytic clouds, but the sun direction must match the baked shadows. Rotate with `scene.backgroundRotation` and `environmentRotation`.
- Desktop-ultra option: Hillaire 2020 (https://sebh.github.io/publications/egsr2020.pdf, code https://github.com/sebh/UnrealEngineSkyAtmosphere, MIT) or takram.
- takram volumetric clouds: the author's own table lists iPhone 13 at 36 to 53 fps on the Low preset with nothing else in the scene (https://github.com/takram-design-engineering/three-geospatial/tree/main/packages/clouds). So no volumetric clouds on phones.
- **Cloud shadows** are cheap and add much life: scrolling tileable noise projected along the sun (Appendix A, `cloudShadow`). Use the same function for grass, trees and terrain.
- **Aerial perspective**: per-material analytic scattering (Appendix A, `aerial`). Coefficients from Hillaire: Rayleigh (5.802, 13.558, 33.1)e-6 per metre with 8 km scale height, Mie 3.996e-6 with 1.2 km. At 2,250 m elevation, with 3x Mie haze, transmittance (R, G, B) is:

| Distance | R | G | B |
|---|---|---|---|
| 2 km | 0.99 | 0.98 | 0.95 |
| 5 km | 0.97 | 0.94 | 0.87 |
| 10 km | 0.94 | 0.88 | 0.76 |
| 20 km | 0.88 | 0.78 | 0.58 |

  Thin mountain air means little haze. Resist heavy fog; add a separate low valley mist layer for the morning preset only.

### 4.4 Tone mapping and grade

- In the test render (AgX at exposure 1.35, ACES at 0.8, Neutral at 1.0), AgX desaturated turf and looked flat. ACES gave more contrast. Khronos Neutral kept the most saturated colour but dark forest went slightly neon. These are views of one synthetic scene, so choose again with real NAIP.
- Recommendation: ACES at 0.8, or AgX plus a grade (contrast 1.15, saturation 1.2) through `LUTPass`. On tiers without HDR, apply the same grade as GLSL after tone mapping.
- The map view is authored in display colours: `material.toneMapped = false`. Where the map appears inside the lit 3D world, Khronos PBR Neutral is made to keep base colours (https://github.com/KhronosGroup/ToneMapping).

## 5. Forest

Lodgepoles are tall and narrow with long bare trunks. Poly Haven `pine_tree_01` is broader and has 17.4 M polygons, so it is only a bake source. Build the lodgepole in bpy:

1. Trunk: 8-sided, 6 segments, 12 to 24 m, taper 0.30 m to 0.05 m, slight lean. Bark `pine_bark`.
2. Crown: starts at 40 to 60% of height in dense stands, 10% for edge trees. Width 2 to 4 m.
3. Branch cards: whorls every 0.35 to 0.5 m, 4 to 6 per whorl, droop 10 to 25 degrees. Use the CC0 twig atlas from `pine_sapling_small` or `fir_sapling_medium` (URLs in section 10). ambientCG `PineNeedles001` holds only loose brown needles: use it for litter decals.
4. Normals: blend 70% towards the direction from the crown axis, for soft volume shading.
5. Vertex colour: R = wind weight, G = phase, B = AO (dark near the trunk).
6. Make 5 variants: tall dense, edge, young, thin, dead snag. Snags and regrowth from the 1988 fires are typical of the park.

| LOD | Triangles | Phone range | Desktop range |
|---|---|---|---|
| 0 cards | 2,000 to 3,000 | 0 to 15 m | 0 to 35 m |
| 1 merged cards | 300 to 500 | 15 to 50 m | 35 to 120 m |
| 2 impostor | 2 | > 50 m | > 120 m |
| far (> 3 km) | 0 | macro colour + canopy bump | same |

- **Impostor**: 16 azimuths x 4 elevations (0, 20, 45, 70 degrees) in one 2048 x 1024 atlas per variant pair, albedo+alpha and world normal+AO. Blend two azimuths (Appendix A). The full hemi-octahedral version is better for high cameras: https://shaderbits.com/blog/octahedral-impostors and https://github.com/agargaro/octahedral-impostor (MIT; its author says it needs more work). A golf camera stays low, so the azimuth atlas is enough.
- Bake in Blender with an orthographic camera, transparent film, emission-only albedo and a normal pass. Dilate colour under alpha by 8 px or more, or mipmaps show dark halos.
- **Alpha**: `material.alphaToCoverage = true` with MSAA and the `smoothstep(alphaTest, alphaTest + fwidth(a), a)` form that three uses. Scale alpha per mip to keep coverage constant.
- **LOD switch**: dither with a 4x4 Bayer pattern over 5 m. Do not alpha-blend.
- **Wind**: trunk sway `0.02 * h² * sin(0.8 t + phase)` m with h = height/20 m; branch flutter 3 cm at 2 to 3 Hz. Impostors: shear the top by the same trunk sway.
- **Placement**: position and height per tree from the lidar canopy model. Pack x, z, height, yaw+variant in one `vec4` (16 bytes): 50,000 trees = 0.8 MB.
- **Culling**: 64 m cells, frustum-tested on the CPU, or `InstancedMesh2` with its BVH. Keep trees within 3 m of a shot line at LOD 0 or 1 so collisions look right.
- Tree generators as an alternative: ez-tree (npm, MIT). Blender extensions `sapling_tree_gen` 1.3.4 and `modular_tree` 5.6.0 exist but were not run headless [unverified].

## 6. Grass

| Zone | Method |
|---|---|
| Green, tee | No blades. Fine detail normal + stripes. On desktop, 3 to 5 mm shell fuzz within 6 m is optional |
| Fairway | Blades 12 to 18 mm, only within 6 m of the ball camera |
| First cut, rough | Blades 5 to 12 cm |
| Native meadow, sage | Clump cards from `grass_medium_01/02`, 20 to 45 cm, plus sagebrush meshes |

- Blade: 7 vertices, 5 triangles (3 segments). LOD 1: 3 vertices, 1 triangle, twice the width at half the count.
- Budgets [estimate]: phone low 0 blades (cards only, 3 k), phone high 25 k, desktop 120 k, ultra 300 k. Public WebGL demos draw 100,000 instanced quads of 8 triangles (https://al-ro.github.io/projects/grass/).
- Place blades on a jittered grid in 8 x 8 m tiles that follow the camera. Seed with the tile index so blades do not swim. Take colour from the macro texture at the root so grass and ground match; that hides the end of the blade range.
- Blades write depth and are opaque. No alpha test, no discard: this keeps hidden-surface removal working on tile-based GPUs.
- Shell grass costs 8 to 16 full-screen overdraw layers near the camera. Do not use it on phones.
- References: https://tympanus.net/codrops/2025/02/04/how-to-make-the-fluffiest-grass-with-three-js/ and https://github.com/thebenezer/FluffyGrass (MIT), https://github.com/simondevyoutube/Quick_Grass (MIT).

## 7. Water, steam, geysers

### 7.1 Hot springs

- Colour has two parts. Blue comes from water absorption in depth. The rings come from microbial mats, and NAIP already shows them: use NAIP as the bed colour.
- Absorption of pure water per metre (Pope and Fry, https://omlc.org/spectra/water/data/pope97.txt): 0.2755 at 620 nm, 0.0565 at 550 nm, 0.00922 at 450 nm. `T = exp(-(a+b) * path)`, path = depth x (1 + 1/cos(refracted view angle)).
- Topographic lidar does not reach the bed. Author depth: `depth = dMax * (1 - (1 - d/w)²)` from distance to shore `d`, half width `w`. NPS gives Grand Prismatic 370 ft (113 m) across and more than 121 ft (37 m) deep (https://www.nps.gov/yell/planyourvisit/exploreoldfaithful.htm). Clamp dMax to 12 m; it is already saturated blue.
- Surface: two scrolling ripple normals at very low amplitude (0.06), Fresnel F0 0.02, environment cube for reflection. A planar `Reflector` is not worth it on phones.

### 7.2 Rivers and falls

- Lidar DEMs are hydro-flattened, so derive flow from the centreline: a flow map with two phases (Vlachos, SIGGRAPH 2010, https://advances.realtimerendering.com/s2010/index.html).
- `n = mix(tex(uv - flow*p0), tex(uv - flow*p1), abs(2*p0 - 1))`, `p0 = fract(t/T)`, `p1 = fract(t/T + 0.5)`, T = 3 s.
- Foam where slope is above 2% or shore distance below 0.5 m. Firehole and Gibbon water: use the pool shader with depth 0.3 to 1.2 m and a pebble bed (`dry_river_pebbles`).
- Falls: 3 curved strips with stretched noise scrolling at falling speed, plus 12 mist sprites at the foot.

### 7.3 Steam

- Camera-facing soft sprites, 8 to 24 per vent, premultiplied alpha, depth write off, drifting with the same wind vector as grass and ball flight.
- Soft intersection **without a depth prepass**: sample the terrain height in the fragment shader and fade by `clamp((P.y - hAt(P.xz)) / 0.6, 0, 1)`.
- Overdraw is the cost. Cap total steam coverage at 1.0 screen on phones and 3.0 on desktop: count projected sprite area on the CPU and drop the furthest sprites. Fade out sprites closer than 2 m.
- Desktop-ultra only: a half-resolution ray-marched volume (24 steps) for Grand Prismatic.

### 7.4 Geyser eruptions

- Stateless GPU particles: position is a closed form of seed and time (Appendix A, `GEYSER_VERT`), so eruption state is one uniform and replays are deterministic.
- `v0 = sqrt(2 g H)`. Old Faithful is 106 to more than 180 ft high, average 130 ft or 40 m (same NPS page): v0 = 28.0 m/s without drag; for 55 m, 32.8 m/s. With the shader's linear drag of 0.12 per second the apex is 18% lower (33 m), so set the uniform `uH` to 1.25 x the wanted height: v0 = 31.3 m/s, 2.7 s to the top (calculated).
- 1,500 particles on phone, 6,000 on desktop, in bursts: `power(t)` = pulses of 0.6 to 1.0 at 0.7 to 1.5 Hz inside an envelope. Add 20 large steam sprites that rise from the column and lean with the wind.

## 8. Budgets and quality tiers

### 8.1 Hard facts

- A WebKit engineer states that iPhone web processes have a soft limit of about 1.5 GB and may be killed above it. https://bugs.webkit.org/show_bug.cgi?id=277848
- A user report shows a kill at 2,048 MB on iPhone 17 Pro. https://developer.apple.com/forums/thread/823061
- Texture-heavy reloads can kill the page with no error or `webglcontextlost` event for the script. https://bugs.webkit.org/show_bug.cgi?id=300782
- PlayCanvas suggests 100 to 200 draw calls for low-end phones. https://developer.playcanvas.com/user-manual/optimization/guidelines/
- No authoritative triangle budget was found. Triangle figures below are estimates.

### 8.2 Tiers [estimates, to be tuned on devices]

| | Phone low | Phone high | Desktop | Desktop ultra |
|---|---|---|---|---|
| Target | 30 fps | 60 fps | 60 fps | 60 fps |
| Max pixel ratio | 1.25 | 1.5 | 1.5 | 2 |
| Dynamic resolution | 0.6 to 1 | 0.65 to 1 | 0.75 to 1 | 0.75 to 1 |
| Output buffer | 8-bit, no passes | half float | half float | half float |
| Post | none | bloom, half res | bloom, LUT | + DoF in replays |
| Draw calls (all passes) | 80 | 150 | 300 | 500 |
| Triangles, main view | 500 k | 700 k | 2.5 M | 5 M |
| Hex tiling | no | no | yes | yes |
| Trees LOD0 / LOD1 / impostor in view | 10 / 100 / 3 k | 20 / 200 / 6 k | 60 / 800 / 15 k | 150 / 2 k / 30 k |
| Grass blades | 0 | 25 k | 120 k | 300 k |
| NAIP macro | 2048² | 4096² | 4096² | 8192² |
| Anisotropy | 2 | 4 | 8 | 16 |
| Clouds | baked sky | baked sky | `Sky` animated | takram optional |

### 8.3 GPU memory (calculated, mipmaps included)

| Item | Phone high | Desktop |
|---|---|---|
| Height, inner 2048² `R16UI` | 8 MB | 8 MB |
| Height, far: 2048² at 20 m / 4096² at 10 m | 8 MB | 32 MB |
| NAIP macro 4096², ETC1S (4 bpp on phone, 8 bpp on desktop) | 11 MB | 21 MB |
| Far macro 2048² | 3 MB | 5 MB |
| Terrain normal, masks, course fields, bake (4 x 2048², 8 bpp) | 21 MB | 21 MB |
| Detail arrays, 4 + 4 layers, 1024² / 2048², 8 bpp | 11 MB | 43 MB |
| Tree atlases and bark | 20 MB | 45 MB |
| Golfer, animals, props | 20 MB | 60 MB |
| Sky cube and environment map | 8 MB | 16 MB |
| Shadow maps, 2 cascades | 8 MB | 32 MB |
| Render targets at 585 x 1266 / 1920 x 1080 (4x MSAA half float + depth, resolve, 2 effect targets) | 51 MB | 142 MB |
| **Total** | **about 170 MB** | **about 425 MB** |

Set a hard limit of 250 MB GPU and 500 MB for the whole page on phones. Relate WASM memory, decoded audio and CPU height arrays count towards the same process limit.

Rules:
- Free CPU copies after upload (`texture.onUpdate = () => { texture.image.data = null }`, except heights). Call `ImageBitmap.close()` after upload; WebKit had a bug where it did not account for that memory (https://bugs.webkit.org/show_bug.cgi?id=295618).
- Load one hole at a time. Dispose the previous hole's textures before loading the next.
- WebP or JPEG textures expand to 32 bpp on the GPU: a 1024² map is 5.3 MB against 0.7 MB for ETC1S.

### 8.4 Runtime control

```ts
// crash guard: a page killed while visible leaves the flag set
const crashed = localStorage.getItem('boot') === 'running';
const mark = () => localStorage.setItem('boot', document.hidden ? 'ok' : 'running');
document.addEventListener('visibilitychange', mark);
addEventListener('pagehide', () => localStorage.setItem('boot', 'ok'));
mark();
if (crashed) tier = lower(tier);

// dynamic resolution: resize at most every 1.5 s, because it reallocates targets
ema += (dt - ema) * 0.05;
if (now - last > 1500) {
  if (ema > target * 1.15 && scale > min) { scale = Math.max(min, scale * 0.88); resize(); }
  else if (ema < target * 0.8 && scale < 1) { scale = Math.min(1, scale * 1.06); resize(); }
}
```

- `requestAnimationFrame` is capped by the display, so `ema` never falls far under 16.7 ms on a 60 Hz phone. Raise resolution only after 10 s without a slow frame, and remember the level that failed.
- If the frame interval sticks at 33 ms whatever the resolution, assume low power mode and set the target to 30 fps [unverified].
- **Heat:** golf is mostly still. Render at 30 fps while the player aims, 60 fps during swing, flight and roll, and stop rendering when the map or a menu covers the view. This is the best defence against thermal throttling. No numbers for sustained limits were found [unverified].
- Start at phone high only if `MAX_TEXTURE_SIZE >= 8192` and a 1 s test render of the loading view holds 60 fps. User-agent lists age badly.
- Compile materials during loading with `renderer.compileAsync(scene, camera)`.

### 8.5 Texture and mesh compression [tested]

`ktx2-encoder` on a 1024² colour map with mipmaps: ETC1S quality 160 = 201 KB in 5.7 s; UASTC with RDO + Zstd = 1,332 KB in 16.8 s. A 4096² ETC1S map would be about 3.2 MB [estimate].

```ts
import { encodeToKTX2 } from 'ktx2-encoder'; import sharp from 'sharp';
const imageDecoder = async (b) => { const { data, info } = await sharp(b).ensureAlpha().raw()
  .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height }; };
await encodeToKTX2(buf, { isUASTC: false, qualityLevel: 160, generateMipmap: true, imageDecoder }); // colour
await encodeToKTX2(buf, { isUASTC: true, needSupercompression: true, enableRDO: true,
  rdoQualityLevel: 1, generateMipmap: true, imageDecoder });                                          // normals, masks
```

- `KTX2Loader` in r188 turns ETC1S into ETC2 (4 bpp) on phones and BC7 (8 bpp) on desktop, and UASTC into ASTC 4x4 (8 bpp). Encode normal and mask maps as linear, not sRGB. Do not store fine weights in ETC1S.
- GLB order: `ktx2-encoder/gltf-transform` transform first, then `gltfpack -i in.glb -o out.glb -cc -kn -km`. Checked result: `EXT_meshopt_compression` + `KHR_texture_basisu` in one file. In the app: `GLTFLoader.setKTX2Loader(...)`, `setMeshoptDecoder(MeshoptDecoder)`.
- Sizes: wolf 2.70 MB to 0.36 MB (1024² ETC1S); golfer 13.4 MB to 1.0 MB and bear 3.67 MB to 0.39 MB (1024² WebP + meshopt, before KTX2).
- Download budget: at most 25 MB before the first shot, about 12 MB more per hole [estimate].

## 9. Shader and algorithm references

| Source | Licence | Use |
|---|---|---|
| https://github.com/fstrugar/CDLOD | MIT | terrain LOD |
| https://github.com/mmikk/hextile-demo | MIT | hex tiling incl. normal maps |
| https://github.com/agargaro/octahedral-impostor, https://github.com/agargaro/instanced-mesh | MIT | impostors, instancing |
| https://github.com/dgreenheck/ez-tree | MIT | tree generator |
| https://github.com/sebh/UnrealEngineSkyAtmosphere | MIT | sky LUTs |
| https://github.com/takram-design-engineering/three-geospatial | MIT | atmosphere, clouds |
| https://github.com/ebruneton/precomputed_atmospheric_scattering | BSD-style | atmosphere |
| https://github.com/wwwtyro/glsl-atmosphere | Unlicense | small sky function |
| https://github.com/jbouny/ocean | MIT | water reference |
| https://github.com/tuxalin/procedural-tileable-shaders, https://github.com/Erkaman/glsl-worley | MIT | noise |
| https://github.com/zeux/meshoptimizer | MIT | mesh simplify and compress |
| https://github.com/KhronosGroup/ToneMapping | Apache-2.0 | PBR Neutral |
| https://github.com/mapbox/martini | ISC | static mesh alternative |

Avoid `spacejack/terra`: CC BY-NC 4.0.

## 10. Models, textures, skies (CC0)

Licences: Poly Haven https://polyhaven.com/license (CC0), ambientCG https://docs.ambientcg.com/license/ (CC0). Every ID below returned HTTP 200 for the URL pattern shown [tested].

### 10.1 URL patterns

```
Poly Haven file list   https://api.polyhaven.com/files/<id>          (use "include" for textures and .bin)
model .blend           https://dl.polyhaven.org/file/ph-assets/Models/blend/1k/<id>/<id>_1k.blend
model .gltf            https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/<id>/<id>_1k.gltf
texture                https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/<id>/<id>_diff_2k.jpg   (_arm_2k, _nor_gl_2k)
sky EXR / HDR          https://dl.polyhaven.org/file/ph-assets/HDRIs/exr/1k/<id>_1k.exr
                       https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/<id>_2k.hdr
ambientCG              https://ambientcg.com/get?file=<ID>_2K-JPG.zip  (also _1K-JPG)
```

Send a normal User-Agent header. `_arm` = AO, roughness, metalness in R, G, B.

### 10.2 Plants (polygons are for the whole file, often several variants in a row)

| ID | Polygons | 1k blend, MB | Use |
|---|---|---|---|
| pine_sapling_small | 398,144 | 33.5 | 3 variants, about 1 m; **twig atlas for lodgepole cards**, young trees |
| fir_sapling_medium | 2,308,249 | 63 | twig atlas; best narrow conifer shape for spruce and fir |
| pine_sapling_medium | 9,784,670 | 224 | bake source |
| pine_tree_01 | 17,427,094 | 627 | bake source; too broad for lodgepole |
| fir_tree_01 | 7,853,731 | 275 | bake source |
| dead_tree_trunk, _02 | 101,802 / 155,864 | 8.8 / 9.6 | deadfall, collision objects |
| tree_stump_01, _02 | 41,046 / 62,345 | 6.5 / 7.5 | props |
| root_cluster_01, dry_branches_medium_01 | 225,261 / 16,803 | 13.8 / 5 | burned forest floor |
| wild_rooibos_bush | 76,521 | 4.3 | 5 variants; recolour grey-green for sagebrush |
| searsia_lucida | 841,648 | 23.3 | larger shrub, sagebrush or willow |
| shrub_02, shrub_04 | 52,317 / 47,813 | 2.9 / 3.2 | dry stalks |
| grass_medium_01 | 1,606,633 | 8 | green clumps |
| grass_medium_02 | 1,043,926 | 2 | dry clumps: 5 variants of 714 to 2,489 triangles, 16 to 40 cm (the big number is a demo sphere) |
| dandelion_01, celandine_01, flower_heliophila | 64,099 / 1,746,764 / 324,914 | 3.5 / 2.7 / 8.2 | wildflowers |
| moss_01, fern_02 | 246,170 / 6,232 | 1.9 / 1.8 | shade detail |

Twig atlases (1k PNG, HTTP 200):
- `https://dl.polyhaven.org/file/ph-assets/Models/png/1k/pine_sapling_small/pine_sapling_small_twig_alpha_1k.png` (same path for `_twig_diff_1k`, `_twig_nor_gl_1k`, `_twig_rough_1k` as listed by the files API)
- `https://dl.polyhaven.org/file/ph-assets/Models/png/1k/fir_sapling_medium/fir_sapling_medium_twigs_diff_1k.png` (`_twigs_alpha_1k`, `_twigs_nor_gl_1k`)
- ambientCG `Foliage001` (12.2 MB at 2K): 9 separate grass blades, good for rough and meadow cards. `PineNeedles001` (13.7 MB): loose brown needle pairs for ground litter, not for tree branches.

No CC0 lodgepole, sagebrush, lupine or Indian paintbrush model was found.

### 10.3 Rocks

| ID | Polygons | 1k blend, MB | Use |
|---|---|---|---|
| namaqualand_boulder_02 to _06 | 110,746 to 204,584 | 7 to 11 | warm ochre boulders: closest to Yellowstone rhyolite |
| boulder_01 | 123,976 | 9.3 | red-brown boulder |
| rock_07, rock_09 | 27,830 / 23,280 | 3.7 / 3.5 | small rocks |
| rock_moss_set_01, _02 | 63,127 / 57,647 | 4.5 / 4.7 | sets |
| rock_face_01, _02 | 20,174 / 29,566 | 4.4 / 4.9 | cliff pieces |
| namaqualand_cliff_02, mountainside | 363,896 / 287,755 | 17.1 / 15.1 | canyon walls |

Decimate in bpy to LOD0 2,000, LOD1 400, LOD2 80 triangles and bake the normals from the source.

### 10.4 Ground textures

Previews of every ID below were looked at. Detail is divided by its mean (3.4), so structure matters more than colour.

| Surface | Poly Haven ID (tile size) | ambientCG |
|---|---|---|
| Green, tee | - | **Grass005**, Grass008 (short clean lawn) |
| Fairway, first cut | - | **Grass004** (1.4 m, mixed blades), Grass001 (1.4 m, darker) |
| Dry meadow | grass_ground (2.5 m), withered_grass (2 m), sparse_grass (2 m), leafy_grass (2 m, small red leaves) | - |
| Damp or mossy edge | - | Ground037 (2.1 m) |
| Forest litter | **forrest_ground_03** (2 m), forest_ground_04 (3.15 m), forrest_sand_01 (2 m) | Ground023 (broad leaves, use sparingly) |
| Bunker sand | **dense_sand** (1.8 m), damp_sand (2 m), sand_03 (2 m, rippled) | Ground054 (3.5 m, footprints: trampled sand) |
| Cart path, bare soil | gravelly_sand (2.5 m), sandy_gravel_02, gravel_floor_04 | - |
| Geyser-basin sinter | - | **Gravel023** (1.5 m, white gravel) |
| Thermal mud | brown_mud_02 (1.3 m), mud_cracked_dry_03 (1.5 m) | - |
| River bed | dry_river_pebbles (2 m), ganges_river_pebbles (2.16 m) | - |
| Rhyolite cliff | **worn_rock_natural_01** (yellow, 2 m), rock_face_03 (2.7 m) | Rock030 (grey-brown) |
| Basalt, obsidian | lichen_rock (2 m, dark) | **Rock035** (black) |
| Mid-distance ground | aerial_grass_rock (15 m), aerial_rocks_02 (50 m, mossy), rocky_terrain_02 (90 m, green) | - |
| Bark | pine_bark (2 m, reddish), knotted_pine_bark (1.7 m) | Bark001 (grey), Bark012 (tan) |
| Burned ground, snow | burned_ground_01 (1 m), snow_02 (2 m) | Snow010A |

Gap: Mammoth terraces. ambientCG `Travertine009` is a polished tile, not a natural terrace. Shape terraces from the DEM and use sinter gravel plus a procedural drip normal map.

ambientCG 2K JPG zips are 9 to 40 MB each and hold JPG maps; extract only colour, NormalGL, roughness and displacement.

### 10.5 Skies

| Preset | ID | Note |
|---|---|---|
| Midday | **kloofendal_48d_partly_cloudy_puresky** | sun about 48 degrees high |
| Morning | qwantani_morning_puresky | |
| Evening | **syferfontein_18d_clear_puresky**, qwantani_late_afternoon_puresky | |
| Clear | kloofendal_43d_clear_puresky | |
| Sunset | belfast_sunset_puresky | |

1k EXR files are about 4 to 6.5 MB. Convert to a 512² cube in half float or a UASTC HDR KTX2 for shipping. No Yellowstone HDRI exists; use pure skies because the horizon is real terrain.

## 11. Golfer

Full pipeline ran headless in bpy 5.3.1: human, clothes, skin, rig, CMU swing retarget, GLB export [tested].

### 11.1 Character: MPFB 2.0.18

- Add-on (GPL-3.0; use as a build tool, do not commit it): `https://extensions.blender.org/download/sha256:c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad/add-on-mpfb-v2.0.18.zip` (46 MB).
- Core assets and exported characters are CC0: https://static.makehumancommunity.org/about/license.html
- Asset packs (CC0, HTTP 200): `https://files.makehumancommunity.org/asset_packs/<name>/<name>_cc0.zip` with `makehuman_system_assets` (281 MB), `shirts01` (24.5 MB, polo), `pants01` (21.9 MB), `shoes01` (83 MB), `hats01` (6.6 MB), `gloves01` (3.2 MB), `hair01`. `shirts02` and `shoes02` are CC BY. Index: https://static.makehumancommunity.org/assets/assetpacks.html

```python
# env BLENDER_USER_RESOURCES=<build dir>
bpy.ops.extensions.package_install_files(filepath=zip, repo='user_default', enable_on_install=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.preferences.addon_enable(module='bl_ext.user_default.mpfb')
from bl_ext.user_default.mpfb.services import LocationService, HumanService
ud = LocationService.get_user_data()              # unzip the packs here
b = HumanService.create_human(macro_detail_dict={'gender':1.0,'age':0.5,'muscle':0.6,'weight':0.5,
    'proportions':0.6,'height':0.55,'cupsize':0.5,'firmness':0.5,
    'race':{'asian':0.33,'caucasian':0.34,'african':0.33}})
rig = HumanService.add_builtin_rig(b, 'cmu_mb')   # 31 bones, names match the CMU BVH
for f in ('namuhekam_male_polo_shirt','toigo_wool_pants','shoes01'):
    HumanService.add_mhclo_asset(f'{ud}/clothes/{f}/{f}.mhclo', b, asset_type='Clothes',
                                 subdiv_levels=0, material_type='MAKESKIN')
HumanService.set_character_skin(mhmat_path, b, skin_type='GAMEENGINE')
```

- Result: 19,158 body vertices, 1.79 m tall, 2.4 s to build, 13.4 MB GLB before compression.
- To do: delete helper geometry and body faces under clothes (small poke-through was visible), limit to 4 bone influences, decimate the body to about 8,000 triangles for phones, bake to one 1024² atlas, pose fingers for a grip.
- Build at least one male and one female golfer with varied skin tones from the same script.
- Alternative: Quaternius universal base characters and animation library, CC0 (https://quaternius.com/packs/universalbasecharacters.html, https://quaternius.com/packs/universalanimationlibrary.html). Stylised, so useful for placeholders only. Blender Studio characters: licence and realism not checked [unverified].

### 11.2 Swing: CMU mocap subject 64

- 64_01 to 10 swing, 11 to 15 putt, 16 to 20 place tee, 21 to 25 place ball, 26 to 30 pick up ball.
- BVH (HTTP 200): `https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/master/data/064/64_04.bvh`. 120 fps, scale 0.056444 to metres, skip the first 3 frames (T-pose).
- Terms quoted in that repository's READMEFIRST: "This data is free for use in research and commercial projects worldwide." A mirror adds that the data itself may not be resold, even converted. So ship only the baked clip inside the golfer GLB, not the BVH files. The CMU site itself could not be opened (503) [unverified at source].
- Best clips: 64_04 (413 frames; top at 211, impact at 266) and 64_10 (563 frames; top at 293, impact at 352).
- Timing: the captured downswing lasts 55 frames = 0.46 s and hands peak at only 4.5 m/s, so it looks slow. Speed up the downswing about 1.8x to reach 0.25 s. The 0.25 s target for good players is [unverified].
- The putt clips hardly move. Use them for the address pose and animate the stroke in code: shoulders rotate +/- 8 to 15 degrees about the upper spine, 2:1 backswing to forward time.

Retarget rule per bone, in world space: `q_target(t) = q_src(t) * q_src_rest⁻¹ * A`, where `A` is the target rest rotation after turning its bone direction onto the source rest direction. This handles the A-pose to T-pose difference.

At runtime:
- Split the clip into address, backswing, downswing, follow-through. Drive the backswing phase directly from the player's drag, then play the rest at a speed set by shot power.
- Parent the club to the right hand. Solve the left hand to the grip with two-bone IK. The mocap has no club, so correct the wrist so the club head passes within 2 cm of the ball at the impact frame.
- Trigger ball launch and strike sound from the impact frame.

## 12. Animals

Sketchfab's own download API needs a token. **Objaverse** mirrors CC-licensed Sketchfab models as direct GLB files: `https://huggingface.co/datasets/allenai/objaverse/resolve/main/<path>`. All rows below returned HTTP 200 [tested]. All are CC BY 4.0 unless noted, so credit is required (section 14). Uploaders state the licence; the origin of their textures was not proven.

| Animal | Path under `glbs/` | Data | Verdict |
|---|---|---|---|
| **Bison** | `000-058/3c1734c020cc47fa90166a15ce585430.glb` | 965 faces, 28 joints, 1 clip 5.25 s, 207 KB, by victory_ | Best. Photo texture, good at 15 m or more. Rescale to about 3.2 m long |
| Bison, hero source | `000-032/d9e2d7f3ed0e4f9e98e154d0f05cfd9d.glb` | 584,896 faces, no UV or texture, 15.1 MB, by sciamop | Decimate, then project colour from the row above or paint procedurally |
| **Wolf** | `000-009/1de9441cb0744c0d8459ce957b8d0a57.glb` | 30,484 faces, not rigged, 2.70 MB, by sdpm | Best look. Needs decimate and a simple rig |
| Wolf, rigged | `000-042/56de4df672654ed599777d2980bf0f53.glb` | 22,498 faces, 39 joints, 4.6 s clip, by rhcreations | Motion source; weaker look |
| **Bear** | `000-127/ce0d5eb86cf5459bb6bd20244cb44b27.glb` | 12,126 faces, 230 joints, 8 s clip, 3.67 MB, by Nyilonelycompany | Good grizzly. Delete stray unweighted vertices (spike over the head) |
| **Raven** | `000-111/45a169ef98804f06a9b7a4af1a04d6f9.glb` | 5,690 faces, 3.16 MB, by zixisun51 | Realistic, static |
| Raven, flying | `000-074/d5a9b0df4da3493688b63ce42c8a83e2.glb` | 2,208 faces, 92 joints, take-off 10.5 s, 4.19 MB, by alexanders823 | For flight |
| Raven, CC0 scan | `000-116/ec9c0ac738fd4495af334ea2092e8d89.glb` | 384,290 faces, 60.9 MB, museum scan | Perched prop, decimate |
| **Bald eagle** | `000-011/9f25e7c83840435396225970ba47b75e.glb` | 144,844 faces, 26.5 MB, glide pose, by filip.hans.nyberg | Decimate; soaring needs no flap |
| Eagle, light | `000-093/ae252eac5e2e4299be268aa0b320cd8a.glb` | 6,174 faces, 3.58 MB, by OscarWW | Phone |
| Elk, sculpt | `000-094/9fdefa464e9044dca5fb5ce5d2aad4dd.glb` | 63,556 faces, no texture, 1.82 MB, by asik | Usable shape; needs texture and rig |

- **Elk gap.** The best model, "Realistic Animated Elk" by WildMesh_3D (CC BY, 7,886 faces, 53 clips), needs a Sketchfab login: https://sketchfab.com/3d-models/realistic-animated-elk-3d-model-787834f9caa2474d9f1814b807c072d7. Its page says it is an old version with rig problems. Otherwise: decimate the sculpt to 6,000 triangles, colour it by vertex (dark brown neck and legs, tan body, cream rump), and rig 20 bones.
- Quaternius animated animals (12, CC0, https://quaternius.com/packs/ultimateanimatedanimals.html) are stylised. Their walk clips can be retargeted.
- NPS rules: stay 100 yards (91 m) from bears, wolves and cougars, and 25 yards (23 m) from other animals (https://www.nps.gov/yell/planyourvisit/safety.htm). Use these as minimum spawn distances from the player. It is true to the park and hides low detail.

### 12.1 Procedural bison fallback (outline, not run)

1. Skin modifier on a 14-vertex spine and leg skeleton: length 3.2 m, hump top 1.8 m at 28% of body length, hip 1.4 m, chest radius 0.55 m, waist 0.38 m, head 0.55 m long carried at 0.9 m height.
2. Add metaballs for hump, forehead and shoulder; join; voxel remesh at 2 cm; smooth; decimate to 6,000 triangles.
3. Horns: two tapered curves, 12 rings, radius 4 cm to 0.5 cm.
4. Vertex colour: front third near black-brown (0.05, 0.03, 0.02), rear lighter (0.18, 0.11, 0.06), noise at 5 cm and 30 cm.
5. Fur: 6 to 10 shell layers on desktop, up to 6 cm on hump and beard, 1 cm at the rear; on phones, 150 alpha cards for beard, pantaloons and hump outline.
6. Rig: 18 bones with automatic weights. Clips: graze (head down, 4 s loop), idle tail flick, walk (1.2 s cycle).

## 13. Audio

### 13.1 Park ambience: NPS sound library

Page: https://www.nps.gov/yell/learn/photosmultimedia/soundlibrary.htm. Terms on the page: files "were recorded in the park and are in the public domain. They may be downloaded and used without limitation; however, please credit the 'National Park Service' where appropriate."

Base URL `https://www.nps.gov/nps-audiovideo/legacy/mp3/imr/avElement/` + file (all HTTP 200):

| Use | File | Size |
|---|---|---|
| Elk bugle | yell-ElkBugle1.mp3, yell-ElkBugle2.mp3 | 355 KB, 603 KB |
| Elk herd | yell-YELLElkChorus150922T04ms01.mp3 | 3.2 MB |
| Bison | yell-YELLMM8K2005914Bison.mp3, yell-YELLMM8K2005918Bison.mp3, YELL-BisonRut-JenniferJerrett.mp3 | 177 KB, 728 KB, 2.2 MB |
| Wolves | yell-YELLWolvesDec252013.mp3, yell-YELLWolves20160111T20ms2.mp3 | 1.4 MB, 2.0 MB |
| Raven | yell-RavenBlackSandBasin.mp3 | 411 KB |
| Dawn birds | yell-YELLDawnChorus.mp3 | 1.5 MB |
| Meadowlark, bluebird | yell-YELLWEME20150425ms.mp3, yell-YELLMOBL20150617T26.mp3 | 587 KB, 420 KB |
| Sandhill crane, loon | yell-YELLFLBCSACR20075171.mp3, yell-YELLCOLO20160913T18ms.mp3 | 390 KB, 3.1 MB |
| Wind in trees | yell-040201LowerGeyserBasinWindInTreesBinaural01011.mp3 | 7.2 MB |
| River | yell-DipperandGeeseFireholeRiver.mp3 | 1.05 MB |
| Stream, wind, distant geyser | yell-030401GeyserHillStreamOffBoardwalkBackgroundGeyserRumblesAndWindBinaural0101.mp3 | 1.5 MB |
| Old Faithful | yell-YELLOldFaithful20150322T13ms.mp3 | 7.2 MB |
| Other geysers | yell-CastleGeyser.mp3, yell-YELLBeehiveGeyser20150322T03ms01.mp3 | 4.0 MB, 7.4 MB |
| Fumarole hiss | yell-NorrisPorcelainBasinFumarolesSmall.mp3 | 1.4 MB |
| Mud pots | yell-FountainPaintPot.mp3, yell-YELLArtistPaintPots141124.mp3 | 1.4 MB, 4.4 MB |
| Hot spring bubbling | yell-YELLBlackSandPool20150323T11ms01.mp3, yell-YELLBerylSpring20150315T45ms013.mp3 | 956 KB, 3.3 MB |
| Thunder | yell-Thunderandbirds140704.mp3 | 4.2 MB |

### 13.2 Golf and movement: BigSoundBank

CC0 per https://bigsoundbank.com/licenses.html. Pattern `https://bigsoundbank.com/UPLOAD/mp3/<id>.mp3` (all HTTP 200):

| ID | Sound |
|---|---|
| 0455 | Golf swing with a wooden club, 11 s, 419 KB (page: https://bigsoundbank.com/golf-swing-with-a-wooden-club-s0455.html) |
| 0854, 1253 | Steps in short grass; steps in grass, slow |
| 1045, 0584 | Ball rebounds; tennis ball bounce (tree or rock hits after pitch shift) |
| 2242 | Metal ball bounce (flagstick) |
| 0213, 0219 | Small stream; small waterfall |
| 0904 | Wind in the trees |
| 2363 | Applause |

UI sounds: Kenney Interface Sounds and Impact Sounds, CC0 (https://kenney.nl/assets/interface-sounds, https://kenney.nl/assets/impact-sounds). The direct zip URL was not found; download once by hand.

### 13.3 Synthesise strike and cup

No good free recording of a modern driver, iron, putter or cup drop was found. Generate them offline with numpy or scipy; they are then project-owned.

| Sound | Recipe (starting values, tune by ear) |
|---|---|
| Driver | 2 ms noise burst + damped sines 3.4, 4.6, 6.1 kHz, decay 25 to 40 ms |
| Iron | click + sines 1.8, 2.9, 5.2 kHz, decay 12 ms + turf thud 90 to 140 Hz, 60 ms |
| Putter | sines 1.1, 2.3 kHz, decay 18 ms, low level |
| Cup | 3 to 5 hits, 1.2 to 2.0 kHz resonances with 35 ms decay, spacing 90 ms shrinking x 0.7, low-passed at 5 kHz |
| Bunker | noise band 400 to 2,500 Hz, attack 3 ms, decay 120 ms |
| Swing whoosh | band-passed noise, centre follows club-head speed |

Playback: resume the `AudioContext` on the first touch (iOS needs a user gesture). Trim ambience to 20 to 40 s loops with 1 s cross-fades, AAC or MP3 at 96 kbps mono. Decoded audio is 32-bit float: 30 s mono at 44.1 kHz = 5.3 MB, so keep at most 8 loops in memory or stream with `<audio>`. Delay distant geyser and thunder by distance/335 m/s.

## 14. Credits to ship

- National Park Service (Yellowstone sound library).
- "The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217."
- CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/), one line per model used: title, author, Sketchfab link, licence, "modified". The bison link is https://sketchfab.com/3d-models/bison-3c1734c020cc47fa90166a15ce585430. For the others, title, author and source are inside the GLB at `asset.extras`; read them at build time and generate the credits file.
- Courtesy credits for CC0: Poly Haven, ambientCG, MakeHuman community, BigSoundBank (Joseph Sardin), Kenney.
- Keep an `assets/manifest.json` with id, URL, licence, author and SHA-256 for every download, and fail the build when a licence field is empty.

## 15. Risks

1. **No phone measurements.** Fragment cost of the terrain shader is the most likely phone problem. Profile it first on a real iPhone and a mid-range Android phone, before adding content.
2. **iOS process kills** are silent. The crash flag, per-hole loading and the 250 MB GPU cap are required, not optional.
3. **r188 is ahead of the ecosystem** (`postprocessing`, `n8ao`, `takram`). Do not plan on them.
4. **NAIP baked light.** If de-lighting is skipped, the scene will look wrong under any other sun position.
5. **Lodgepole realism** depends on our own bpy model. No CC0 lodgepole exists in the libraries checked. It fills most of every view, so build it first.
6. **Elk** has no ready asset without a Sketchfab login.
7. **Bison resolution.** 965 faces hold up only at a distance.
8. **CC BY provenance.** Uploader claims were not verified.
9. **Swing realism** depends on time-warp, wrist correction and finger pose that are not built yet.

## 16. Unverified

- All phone frame rates, triangle and draw-call tiers, thermal behaviour, and iOS low-power frame cap.
- `reversedDepthBuffer` (EXT_clip_control) and half-float MSAA render targets on current iPhones.
- CMU licence text at its original site (503); taken from a mirror.
- Pro downswing time of 0.25 s.
- Texture provenance of the Objaverse animals.
- Headless use of the Blender tree-generator extensions.
- `overrides` of `postprocessing` with three 0.188 at runtime.
- De-light constants, grade values and audio recipes: starting points only.

## Appendix A. GLSL used in the test render

Common notes:
- Terrain: `MeshStandardMaterial` + `onBeforeCompile`. Replace `<begin_vertex>` with `vec3 transformed = terrainPos(position); vWorld = transformed;`; `<map_fragment>` with the `shadeGround` call; `<roughnessmap_fragment>` and `<normal_fragment_maps>` from its result; `<aomap_fragment>` with `reflectedLight.indirectDiffuse *= gd.ao;`; and put `outgoingLight = aerial(outgoingLight, cameraPosition, vWorld);` before `<opaque_fragment>`.
- Cloud and baked shadow go into the sun term. `onBeforeCompile` sees unexpanded includes, so substitute the chunk text: `ShaderChunk.lights_fragment_begin.replace('getSunLightInfo( sunLight, directLight );', 'getSunLightInfo( sunLight, directLight ); directLight.color *= cloudShadow(vWorld);')`.
- Defines used: `HEX_TILING`, `DETAIL_NEAR 40.`, `DETAIL_FAR 120.`, `STRIPE_W 5.`.
- Hex tiling, biplanar, CDLOD morph and scattering follow the cited sources but were written for this project. `texHex` is the simple blend; for normal maps use the derivative-based version from hextile-demo.
- `p.y * iPatch.z * .04` in `terrainPos` is an optional skirt. Leave `p.y = 0` when the range rule in 3.2 is met.

### A.1 Terrain vertex (CDLOD morph, R16UI height)

```glsl
precision highp usampler2D;
attribute vec4 iPatch;            // xy = patch origin (m), z = patch size (m), w = lod
uniform usampler2D uHeight;       // R16UI, uniform step HSTEP metres
uniform vec4 uHeightXf;           // xy = world origin of texel(0,0) centre, z = 1/metresPerTexel, w = base elevation
uniform float uHStep;             // metres per count, 0.01
uniform vec2 uMorph[12];          // per lod: x = start distance, y = 1/(end-start)
uniform float uGrid;              // quads per patch side, 64 or 32
varying vec3 vWorld;
float hTexel(ivec2 t){ ivec2 s=textureSize(uHeight,0)-1; return float(texelFetch(uHeight,clamp(t,ivec2(0),s),0).r)*uHStep+uHeightXf.w; }
float hAt(vec2 xz){ vec2 t=(xz-uHeightXf.xy)*uHeightXf.z; vec2 f=fract(t); ivec2 i=ivec2(floor(t));
  if(f.x+f.y<1e-4) return hTexel(i);
  return mix(mix(hTexel(i),hTexel(i+ivec2(1,0)),f.x),mix(hTexel(i+ivec2(0,1)),hTexel(i+ivec2(1,1)),f.x),f.y); }
vec3 terrainPos(vec3 p){           // p.xz in 0..1 grid space, p.y = 1 on skirt vertices
  vec2 xz=iPatch.xy+p.xz*iPatch.z;
  float d=distance(cameraPosition.xz,xz);
  vec2 m=uMorph[int(iPatch.w)];
  float k=clamp((d-m.x)*m.y,0.,1.);
  vec2 frac=fract(p.xz*uGrid*.5)*2./uGrid;       // CDLOD: odd vertices slide onto even ones
  xz-=frac*iPatch.z*k;
  return vec3(xz.x,hAt(xz)-p.y*iPatch.z*.04,xz.y);
}
```

### A.2 Terrain fragment (macro, detail array, hex tiling, biplanar, stripes, sheen, wetness)

```glsl
varying vec3 vWorld;
uniform sampler2D uMacro, uNormalTex, uMask, uCourse;   // NAIP albedo, DEM normal(RG), splat weights, course fields
precision highp sampler2DArray;
uniform sampler2DArray uDetA;                          // layers: albedo rgb + height a
uniform sampler2DArray uDetN;                          // layers: normal xy + roughness b + ao a
uniform vec3 uDetMean[4];                              // linear mean colour of each uDetA
uniform float uDetScale[4];                            // 1/tile metres
uniform vec4 uMacroXf; uniform float uTime;
float hash12(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 hash22(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
// hex tiling: 3 randomly offset copies on a simplex grid, weights^7, explicit gradients
void hexGrid(vec2 uv,out vec3 w,out vec2 a,out vec2 b,out vec2 c){
  vec2 s=mat2(1.,0.,-.57735027,1.15470054)*uv*3.4641016;
  vec2 i=floor(s); vec3 t=vec3(fract(s),0.); t.z=1.-t.x-t.y;
  if(t.z>0.){ w=t.zyx; a=i; b=i+vec2(0,1); c=i+vec2(1,0); } else { w=vec3(-t.z,1.-t.y,1.-t.x); a=i+1.; b=i+vec2(1,0); c=i+vec2(0,1); }
  w=pow(w,vec3(7.)); w/=w.x+w.y+w.z; }
vec4 texHex(sampler2DArray t,vec2 uv,float l){ vec3 w; vec2 a,b,c; hexGrid(uv,w,a,b,c); vec2 dx=dFdx(uv),dy=dFdy(uv);
  return w.x*textureGrad(t,vec3(uv+hash22(a),l),dx,dy)+w.y*textureGrad(t,vec3(uv+hash22(b),l),dx,dy)+w.z*textureGrad(t,vec3(uv+hash22(c),l),dx,dy); }
#ifdef HEX_TILING
#define TEX(t,u,l) texHex(t,u,l)
#else
#define TEX(t,u,l) texture(t,vec3(u,l))
#endif
// biplanar: two most relevant projections only
vec4 biplanar(sampler2DArray t,float l,vec3 p,vec3 n){ vec3 dx=dFdx(p),dy=dFdy(p); n=abs(n);
  ivec3 ma=(n.x>n.y&&n.x>n.z)?ivec3(0,1,2):(n.y>n.z)?ivec3(1,2,0):ivec3(2,0,1);
  ivec3 mi=(n.x<n.y&&n.x<n.z)?ivec3(0,1,2):(n.y<n.z)?ivec3(1,2,0):ivec3(2,0,1); ivec3 me=ivec3(3)-mi-ma;
  vec4 x=textureGrad(t,vec3(p[ma.y],p[ma.z],l),vec2(dx[ma.y],dx[ma.z]),vec2(dy[ma.y],dy[ma.z]));
  vec4 y=textureGrad(t,vec3(p[me.y],p[me.z],l),vec2(dx[me.y],dx[me.z]),vec2(dy[me.y],dy[me.z]));
  vec2 w=vec2(n[ma.x],n[me.x]); w=clamp((w-.5773)/(1.-.5773),0.,1.); w=pow(w,vec2(2.)); return (x*w.x+y*w.y)/max(w.x+w.y,1e-4); }
struct Ground{ vec3 albedo; vec3 nrm; float rough; float ao; };
Ground shadeGround(vec3 P,vec3 V){
  Ground g; vec2 muv=(P.xz-uMacroXf.xy)*uMacroXf.zw;
  vec3 macro=texture2D(uMacro,muv).rgb;
  vec2 nxz=texture2D(uNormalTex,muv).rg*2.-1.; vec3 N=vec3(nxz.x,sqrt(max(0.,1.-dot(nxz,nxz))),nxz.y);
  vec4 w=texture2D(uMask,muv); vec4 crs=texture2D(uCourse,muv);  // r fairway, g green, b stripe phase, a wetness
  float dist=distance(cameraPosition,P);
  float fade=1.-smoothstep(DETAIL_NEAR,DETAIL_FAR,dist);
  vec3 ratio=vec3(1.); vec3 dn=vec3(0,0,1); float r=.95,ao=1.;
  if(fade>.001){
    float ws=0.; ratio=vec3(0.); dn=vec3(0.); r=0.; ao=0.;
    #define LAYER(i,ww) { float q=(ww); if(q>.02){ vec2 u=P.xz*uDetScale[i]; vec4 c=TEX(uDetA,u,float(i)); vec4 n=TEX(uDetN,u,float(i)); q*=.25+c.a; ws+=q; \
      ratio+=q*clamp(c.rgb/uDetMean[i],0.,3.); dn+=q*vec3(n.rg*2.-1.,1.); r+=q*n.b; ao+=q*n.a; } }
    LAYER(0,w.r) LAYER(1,w.g) LAYER(2,w.b)
    if(w.a>.02){ float q=w.a; vec4 c=biplanar(uDetA,3.,P*uDetScale[3],N); q*=.25+c.a; ws+=q; ratio+=q*clamp(c.rgb/uDetMean[3],0.,3.); dn+=q*vec3(0,0,1); r+=q*.85; ao+=q; }
    ws=max(ws,1e-3); ratio/=ws; dn/=ws; r/=ws; ao/=ws;
    ratio=mix(vec3(1.),ratio,fade); dn=normalize(mix(vec3(0,0,1),dn,fade)); r=mix(.95,r,fade); ao=mix(1.,ao,fade);
  }
  vec3 alb=macro*ratio;                                            // mean-preserving
  // mowing: lean direction flips per stripe, brightness depends on view
  vec2 vh=normalize(V.xz+1e-5); float ph=crs.b*6.2831853; vec2 dirM=vec2(cos(ph),sin(ph));
  float s=sin(dot(P.xz,vec2(-dirM.y,dirM.x))*3.14159265/STRIPE_W); float aa=fwidth(dot(P.xz,vec2(-dirM.y,dirM.x)))/STRIPE_W;
  float lean=clamp(s/max(aa*3.,.08),-1.,1.)*(1.-smoothstep(.5,1.5,aa));
  float graze=1.-abs(V.y);
  float mow=max(crs.r,crs.g*.5);
  alb*=1.+mow*lean*dot(dirM,vh)*(-.16)*mix(.4,1.,graze);
  float sheen=crs.g*pow(clamp(1.-dot(N,V),0.,1.),3.); alb=mix(alb,alb*1.12+vec3(.012,.018,.006),sheen); r=mix(r,.62,crs.g*.7);
  // wetness (Lagarde): darker, more saturated, smoother
  float wet=crs.a; alb*=mix(1.,.55,wet); r=mix(r,.12,wet*wet); dn=normalize(mix(dn,vec3(0,0,1),wet*.7));
  vec3 T=normalize(vec3(N.y,-N.x,0.)), B=normalize(cross(T,N));
  g.nrm=normalize(T*dn.x+B*dn.y+N*dn.z); g.albedo=alb; g.rough=r; g.ao=ao; return g; }
```

### A.3 Cloud shadow and aerial perspective

```glsl
uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform sampler2D uCloudTex; uniform vec4 uCloud; // coverage, scale 1/m, base m, strength
uniform vec2 uCloudOff; uniform float uHaze;
float cloudShadow(vec3 P){ vec2 q=(P.xz+uSunDir.xz/max(uSunDir.y,.15)*(uCloud.z-P.y))*uCloud.y+uCloudOff;
  float n=texture2D(uCloudTex,q).r*.65+texture2D(uCloudTex,q*3.7).r*.35; return 1.-uCloud.w*smoothstep(1.-uCloud.x,1.-uCloud.x+.22,n); }
// analytic single scattering along a segment with exponential density; betaR from Hillaire 2020
vec3 aerial(vec3 col,vec3 C,vec3 P){ vec3 D=P-C; float L=length(D); D/=max(L,1e-3);
  const vec3 bR=vec3(5.802,13.558,33.1)*1e-6; vec3 bM=vec3(3.996e-6)*uHaze;
  #define SEG(H) (exp(-C.y/H)*(abs(D.y)*L/H<1e-3?L:(1.-exp(-D.y*L/H))*H/D.y))
  float oR=SEG(8000.), oM=SEG(1200.); vec3 tau=bR*oR+bM*1.11*oM; vec3 T=exp(-tau);
  float mu=dot(D,uSunDir), g=.8; float pR=.0596831*(1.+mu*mu), pM=.1193662*(1.-g*g)*(1.+mu*mu)/((2.+g*g)*pow(1.+g*g-2.*g*mu,1.5));
  vec3 S=(bR*oR*(pR*uSunCol+uSkyCol*.0795775*4.)+bM*oM*(pM*uSunCol+uSkyCol*.0795775*4.))/max(tau,1e-6);
  return col*T+S*(1.-T); }
```

### A.4 Hot spring

```glsl
precision highp float; varying vec3 vWorld; uniform sampler2D uMacro,uPool; uniform vec4 uMacroXf; uniform float uTime; uniform samplerCube uEnv;
uniform vec3 uSunDir,uSunCol,uSkyCol; uniform sampler2D uRipple;
void main(){ vec2 uv=(vWorld.xz-uMacroXf.xy)*uMacroXf.zw; vec4 p=texture2D(uPool,uv); // r depth/12m, g edge temperature 0..1 (1 = 85C vent)
  float depth=p.r*12.; vec3 V=normalize(cameraPosition-vWorld);
  vec2 n1=texture2D(uRipple,vWorld.xz*.31+uTime*vec2(.012,.009)).rg+texture2D(uRipple,vWorld.xz*.83-uTime*vec2(.017,.006)).rg-1.;
  vec3 N=normalize(vec3(n1.x*.06,1.,n1.y*.06)); float ndv=max(dot(N,V),.02);
  float path=depth*(1.+1./sqrt(1.-(1.-ndv*ndv)/1.77));                     // down + refracted up
  const vec3 aW=vec3(.2755,.0565,.00922), bW=vec3(.0007,.0015,.0042);      // absorption, scattering 1/m
  vec3 bed=texture2D(uMacro,uv+N.xz*.002*depth).rgb*1.25;
  vec3 T=exp(-(aW+bW)*path); vec3 refr=bed*T+(uSunCol*uSunDir.y*.32+uSkyCol)*(bW*8./(aW+bW))*.08*(1.-T);
  float F=.02+.98*pow(1.-ndv,5.); vec3 R=reflect(-V,N); vec3 spec=textureCube(uEnv,R).rgb+uSunCol*pow(max(dot(R,uSunDir),0.),900.)*8.;
  gl_FragColor=vec4(mix(refr,spec,F),smoothstep(0.,.02,p.r)); 
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

### A.5 Grass blade vertex

```glsl
attribute vec4 iRoot;  // xyz root, w = hash
attribute vec3 iShape; // height m, width m, yaw
uniform float uTime; uniform vec2 uWind; uniform sampler2D uNoise; uniform vec2 uRange; varying vec3 vN; varying float vT; varying float vH;
void main(){ float t=position.y; float d=distance(cameraPosition,iRoot.xyz);
  float keep=step(iRoot.w,1.-smoothstep(uRange.x,uRange.y,d)*.95); float wide=1.+2.*smoothstep(uRange.x*.4,uRange.y,d);  // fewer, wider blades with distance
  float g=texture2D(uNoise,iRoot.xz*.021-uWind*uTime*.021).r; float w2=length(uWind);
  float bend=.18+.35*iRoot.w+w2*.09*g+.03*w2*sin(uTime*(5.+3.*iRoot.w)+iRoot.w*40.)*t;
  vec2 f=vec2(cos(iShape.z),sin(iShape.z)); vec2 dir=normalize(f+uWind*.25*g+1e-4);
  float h=iShape.x*keep; vec3 P=iRoot.xyz+vec3(dir.x*bend*t*t*h,h*t*(1.-.35*bend*t),dir.y*bend*t*t*h);
  vec3 side=vec3(-f.y,0.,f.x); vec3 V=normalize(cameraPosition-P); side=normalize(mix(side,normalize(cross(vec3(0,1,0),V)),.5));
  P+=side*position.x*iShape.y*wide*(1.-t*t)*keep;
  vec3 tan_=normalize(vec3(dir.x*2.*bend*t,1.,dir.y*2.*bend*t)); vN=normalize(mix(normalize(cross(side,tan_))+side*position.x*.7,vec3(0,1,0),.45)); vT=t; vH=iRoot.w;
  gl_Position=projectionMatrix*viewMatrix*vec4(P,1.); }
```

### A.6 Grass blade fragment

```glsl
precision highp float; varying vec3 vN; varying float vT; varying float vH; uniform vec3 uSunDir,uSunCol,uSkyCol,uTip,uBase;
void main(){ vec3 N=normalize(gl_FrontFacing?vN:-vN); vec3 a=mix(uBase,uTip,vT)*(.85+.3*vH); float nl=dot(N,uSunDir);
  vec3 c=a*(uSunCol*(max(nl,0.)+.35*max(-nl,0.)*vT)*.3183+uSkyCol*(.4+.6*vT)); gl_FragColor=vec4(c,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

### A.7 Tree impostor vertex

```glsl
attribute vec4 iTree; attribute vec2 iVar;  // xyz base, w height ; yaw, tint
uniform float uAspect; varying vec2 vF0,vF1; varying float vB; varying vec2 vUv; varying float vTint;
const float NA=16.; const float NE=4.;       // 16 azimuths x 4 elevations (0,20,45,70 deg)
void main(){ vec3 c=iTree.xyz+vec3(0,iTree.w*.5,0); vec3 V=cameraPosition-c; float L=length(V); V/=L;
  float az=fract((atan(V.z,V.x)-iVar.x)/6.2831853)*NA; float a0=floor(az); vB=az-a0;
  float el=degrees(asin(clamp(V.y,0.,1.))); float er=el<20.?el/20.:el<45.?1.+(el-20.)/25.:2.+(el-45.)/25.; er=clamp(floor(er+.5),0.,NE-1.);
  vec3 R=normalize(vec3(V.z,0.,-V.x)); vec3 U=normalize(cross(V,R)); vUv=uv; vTint=iVar.y;
  vF0=(vec2(a0,er)+uv)/vec2(NA,NE); vF1=(vec2(mod(a0+1.,NA),er)+uv)/vec2(NA,NE);
  vec3 P=c+(R*position.x*uAspect+U*position.y)*iTree.w; gl_Position=projectionMatrix*viewMatrix*vec4(P,1.); }
```

### A.8 Tree impostor fragment

```glsl
precision highp float; uniform sampler2D uAlb,uNrm; uniform vec3 uSunDir,uSunCol,uSkyCol; varying vec2 vF0,vF1; varying float vB; varying vec2 vUv; varying float vTint;
void main(){ vec4 a=mix(texture2D(uAlb,vF0),texture2D(uAlb,vF1),vB); vec4 n=mix(texture2D(uNrm,vF0),texture2D(uNrm,vF1),vB); // n.xyz world normal at yaw 0, n.w = ao
  float al=smoothstep(.4,.4+max(fwidth(a.a),1e-3),a.a); if(al==0.) discard;     // pairs with material.alphaToCoverage
  vec3 N=normalize(n.xyz*2.-1.); float nl=dot(N,uSunDir); vec3 c=a.rgb*mix(.8,1.2,vTint)*(uSunCol*.3183*(clamp(nl*.8+.2,0.,1.))*n.a+uSkyCol*n.a);
  gl_FragColor=vec4(c,al);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

### A.9 Geyser particle vertex

```glsl
attribute vec4 iSeed; uniform float uTime,uH,uLife,uPower; uniform vec2 uWind; varying float vA; varying vec2 vQ; varying float vAge;
void main(){ float k=fract(iSeed.x+uTime/uLife); float t=k*uLife; float v0=sqrt(19.62*uH)*uPower*mix(.55,1.,iSeed.y);  // apex uH metres
  float th=iSeed.z*6.2831853, sp=.045*sqrt(iSeed.w); vec3 v=vec3(cos(th)*sp,1.,sin(th)*sp)*v0; const float kd=.12;     // linear drag 1/s
  vec3 g=vec3(0.,-9.81,0.); vec3 w=vec3(uWind.x,0.,uWind.y); float e=(1.-exp(-kd*t))/kd; vec3 P=(v-g/kd-w)*e+(g/kd+w)*t;
  float hit=step(0.,P.y); vA=hit*smoothstep(0.,.05,k)*(1.-k); vAge=k; vQ=uv;
  float s=mix(.25,2.4,k); vec3 C=(modelMatrix*vec4(P,1.)).xyz; vec3 V=normalize(cameraPosition-C); vec3 R=normalize(cross(vec3(0,1,0),V));
  vec3 vel=normalize(v*exp(-kd*t)+g*t+1e-3); C+=R*position.x*s+vel*position.y*s*1.8; gl_Position=projectionMatrix*viewMatrix*vec4(C,1.); }
```

### A.10 Spray and steam fragment

```glsl
precision highp float; uniform sampler2D uNoise; uniform vec3 uSunDir,uSunCol,uSkyCol; varying float vA; varying vec2 vQ; varying float vAge;
void main(){ float r=length(vQ-.5)*2.; float n=texture2D(uNoise,vQ*.6+vec2(vAge*.7,-vAge)).r; float d=smoothstep(1.,.1,r+(n-.5)*.9)*vA*.35;
  if(d<.004) discard; vec3 c=uSunCol*.3183*(.55+.45*uSunDir.y)+uSkyCol*.9; gl_FragColor=vec4(c*d,d);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
```

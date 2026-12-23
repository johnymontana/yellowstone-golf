# Patterson-style cartography: build reference

Scope: how to reproduce Tom Patterson / NPS Harpers Ferry Center map style in code for (a) the park overview map, (b) the hole map, (c) the real-time 3D scene.

Evidence tags used below:

- **[P]** published by Patterson or a co-author; source linked.
- **[M]** measured by us in the official NPS Yellowstone map files (layer names, colours, blend modes, type sizes read from the PDF).
- **[T]** tested by us: code run or endpoint fetched on 2026-12-23.
- **[C]** our choice for this game. Not from a source.

Not read: Patterson's own site, shadedrelief.com, which answers scripts with a bot challenge (HTTP 403). Everything tagged [P] comes from his journal papers instead. See "Unverified" at the end.

## 1. The short version

1. Base raster = land-cover colour, with relief that leaves flat ground untinted. Shadows are cool blue-gray multiplies, sunlit slopes are warm-white screens. Printed tones stay between L* 72 and 98 inside the park [M]. If it looks dramatic, it is too dark.
2. Relief signal = 60 % NW shaded relief + 40 % texture shading [P].
3. Light: azimuth 315°, altitude 45°. Vertical exaggeration (VE) 3 for the overview, 2–2.5 for the hole map [C, tuned against M].
4. Water is flat `#c1e0ef` with a 10 pt darker inner edge. Rivers and shorelines are one colour, `#48b1dc`. No casings [M].
5. Labels are not haloed. The relief under them is lightened with a soft-edged mask at 80 % [M].
6. Everything outside the park gets a 49 % white overlay [M].
7. Do all blends on sRGB-encoded values, as Photoshop does by default. Bake the map to an sRGB texture. Do not rebuild these blends in linear light.
8. The official map is public domain, and its relief can be georeferenced to about 26 m (median). Use it as the overview base or as the target for ours.

## 2. The official map as ground truth

| File | Link | Notes |
|---|---|---|
| Park map, 2023 | [NPGallery asset](https://www.nps.gov/npgallery/AssetDetail/dc30085e-3713-4a8f-856b-19ac1c566066) | `/npgallery/GetAsset/dc30085e-3713-4a8f-856b-19ac1c566066/original.pdf` (30 MB); `/compressed.zip` holds the Illustrator file (222 MB) with relief at 7573 × 8738 CMYK, 319 ppi [T] |
| Six detail maps | [NPGallery asset](https://www.nps.gov/npgallery/AssetDetail/e5ebe52c-c400-4e38-ab93-31f3215419a6) | Old Faithful, Mammoth, Canyon and others; the model for our hole map |
| 2025 brochure | [PDF](https://www.nps.gov/yell/planyourvisit/upload/2025_Yellowstone-Unigrid_Web-508.pdf) | Banner and display type |

The asset page states that the map is in the public domain and that derivatives are allowed.

### 2.1 Layer stack, bottom to top [M]

| # | Layer | Style | Blend, opacity |
|---|---|---|---|
| 1 | Relief (RGB/CMYK raster) | includes land-cover colour and texture | Normal 1 |
| 2 | Grand Teton NP, JDR Parkway tints | 5C 10Y; 10C 20Y | Multiply .50 |
| 3 | Park boundary | `#8cc09e` 0.72 pt | Normal |
| 4 | Park boundary vignette | `#8cc09e` ribbon | Multiply .75 |
| 5 | Continental Divide | `#e29617` 0.6 pt | Normal |
| 6 | State line | `#666666` 0.4–0.72 pt, dash 15 2 1 2 | Normal |
| 7 | Open water fill | `#c1e0ef` | Normal |
| 8 | Open water vignette | `#91cbe6` to white, inner edge | Multiply .40 |
| 9 | Caldera line | `#d8cce3` | Multiply 1 |
| 10 | Drainages | `#48b1dc`, 0.72 pt; small ones are tapered filled shapes | Normal |
| 11 | Shorelines | `#48b1dc` 0.36 pt | Normal |
| 12 | Non-park mask | white | Normal .49 |
| 13 | Unpaved road | 1.3 pt black, then 0.72 pt white | Normal |
| 14 | Minor road | `#231f20` 1 pt | Normal |
| 15 | Main road | `#a83e2e` 1.44 pt, **no casing** | Normal |
| 16 | Leaders | black 0.29 pt | Normal |
| 17 | Town dot | `#ffd300`, 0.36 pt black outline | Normal |
| 18 | Hydrothermal dot | `#b3559f`, 0.05 in diameter | Normal |
| 19 | Waterfall tick | `#0096cc` 0.58 pt | Normal |
| 20 | **Text mask** | paper-coloured shapes under type | Normal .80 |
| 21 | Type, pictographs | see section 6 | Normal |
| 22 | Call-out boxes | `#558777`, white bold type | Normal |
| 23 | North arrow, scale, legend | black | Normal |

The mask at 12 sits above water and boundaries but below roads and type, so outside roads and labels stay full strength.

### 2.2 Printed relief colours [M]

Percentiles are by lightness.

| Area | p1 | p10 | p50 | p90 | p99 |
|---|---|---|---|---|---|
| Plateau forest | `#aec3bb` | `#bccbc1` | `#c3d0c6` | `#cbd7cd` | `#dae2d7` |
| Hayden Valley meadow | `#dfd9c8` | | `#e9e3d1` | | `#ede7d6` |
| Northern range | | | `#eae4d2` | `#f0ebda` | `#fdf6e4` |
| NW mountains | `#9ab4b9` | | `#c4d2c8` | `#e4e6dd` | `#f6f7f6` |
| Absaroka, in park | `#9bb7b7` | | `#cfdad3` | | `#f9faf9` |
| Alpine (outside park) | `#a7bdc6` | `#b6c7cc` | `#dbe2e0` | `#f8f9fb` | |

Our section 4 code on 100 m data gives forest `#a4b9bb / #b9c8c2 / #c4d1c6 / #d0d9ce / #dae0d7` and meadow p50 `#e5e1cf` [T]. Forest is within 3 RGB steps of print from p10 up; only the deepest 1 % is darker (up to 10 steps). Meadow is up to 4 steps off.

### 2.3 Using the official relief directly [T]

We fitted the PDF park boundary to the public NPS boundary in EPSG:3857. Residuals on the ground: median 26 m, p90 64 m, p99 220 m. The larger ones are probably line generalization.

World file for the relief image extracted from the PDF (3562 × 4110, 45 m ground per pixel), EPSG:3857:

```
63.6994
0.0279
-0.00696
-63.8298
-12411924.20
5687917.57
```

For the 7573 × 8738 relief in the Illustrator file (21 m per pixel), multiply the first four terms by 3562/7573 (columns: lines 1–2) and 4110/8738 (rows: lines 3–4), then shift the origin by half a pixel.

Caveat: label knockouts are baked into that raster. If our labels sit elsewhere, light ghosts remain. So: use it for a quick start and as the visual target; ship our own relief.

## 3. Methods, by paper

### 3.1 Relief

| Topic | What to do | Source |
|---|---|---|
| Light | From upper left (NW). In a square, the light sits about 2/3 of the way from centre to corner. Rotate up to 30° to suit a landform. | [CP 28](https://cartographicperspectives.org/index.php/journal/article/view/cp28-patterson) |
| Density | Densest shadow 15 % black, flats 4 %, highlights 1 % in the older print practice | [ICA 2018](https://ica-proc.copernicus.org/articles/1/90/2018/ica-proc-1-90-2018.pdf) |
| Flat tone | Ordinary hillshades put 10–20 % gray on flat ground. Clip it with curves so land-cover colour is the base tone. | [CP 47](https://cartographicperspectives.org/index.php/journal/article/download/cp47-patterson-kelso/pdf/2477) |
| Texture merge | 60 % shaded relief + 40 % texture shading, then lighten and colour. Texture shading alone is too dark. Most useful in low, irregular terrain, which suits the Yellowstone plateau. | ICA 2018 |
| Rock | Full-contrast texture shading, masked to the steepest slopes only | ICA 2018 |
| Generalize | Downsample the DEM first, then median-filter the *rendered relief*. A median filter on the DEM gives crinkles. | ICA 2018; [Resolution bumping, 2001](https://carto.geogr.msu.ru/cmc/publications/papers/cartographica/carto_38-1_10_nationalpark.pdf) |
| Resolution bumping | Low-res host at 10–20 % of the original resolution, blended about 40 % detailed to 60 % smooth. **"Does not work well with large-scale elevation data"**: overview only. | Resolution bumping, 2001 |
| Aerial perspective | Contrast rises with elevation. Formula in 3.2. | ICA 2018; [Zenodo code](https://doi.org/10.5281/zenodo.3947033) |
| Illumination | Warm yellow on sunlit slopes, complementary cool blue in shadow, transparent, stronger with height | ICA 2018; [Getting Real, CP 43](https://cartographicperspectives.org/index.php/journal/article/view/cp43-patterson) |
| Shadows over colour | Darken by Hue/Saturation *Lightness* −30 to −55 through the inverted relief mask. It keeps hue: forest becomes darker green, not gray. | CP 47 |
| Relief ink | A non-black relief colour (beige in desert) interferes less with type | ICA 2018 |

Another published set of illumination values, not Patterson's: relief Multiply at 50–70 %; shadow fill RGB 110/92/175, Hue blend, 65 %; light fill RGB 201/69/23, Screen, 75 %, mask input levels 135/0.50/240; median radius 2; unsharp 75 %, 1.0, 0 ([Tait, CP 42](https://cartographicperspectives.org/index.php/journal/article/download/cp42-tait/pdf/2792)). These are far too saturated for Yellowstone; copy the structure, not the colours.

### 3.2 Aerial perspective formula

From the Java released with Jenny and Patterson's paper (MIT header; [Zenodo](https://doi.org/10.5281/zenodo.3947033)). `v` is relief gray 0–1, `z` is relative elevation 0–1, `vf` is the gray of flat ground.

```
delta = 0.95 * vf
v1    = delta + (vf - delta) / vf * v      # contrast squeezed around the flat tone
w     = 1 - (z / zt)^k                     # zt = 1, k = 1.375
out   = w * v1 + (1 - w) * v
```

Published constants: `vf` = 200/255, `delta` = 0.95 `vf`, `k` = 1.375. Flat ground keeps its tone at every height. At the lowest elevation only 5 % of the contrast is left, which is too strong for us: most of the park is one mid-level plateau. We blend 35 % of the result with 65 % of the plain relief [C].

### 3.3 Texture shading

Leland Brown's method applies the operator (−∇²)^(α/2), that is, multiplication by |f|^α in the frequency domain ([talk page](https://sipg.isr.tecnico.ulisboa.pt/texture-shading/), [slides](https://app.box.com/v/textureshading)). It has no light direction, so ridges are light and valleys dark whatever their bearing.

| Implementation | Defaults | License |
|---|---|---|
| [fasiha/texshade-py](https://github.com/fasiha/texshade-py) | FFT; α ≤ 1 looks pleasing, 2 is "probably too high" | not found |
| [xDEM `texture_shading`](https://xdem.readthedocs.io/en/latest/gen_modules/xdem.DEM.texture_shading.html) | α = 0.8, range 0–2, symmetric padding | Apache-2.0 |
| [GMT.jl `lelandshade`](https://www.generic-mapping-tools.org/GMTjl_doc/documentation/utilities/lelandshade) | detail 1.0, contrast 2.0, texture weight 0.6 | MIT |

Parameter ranges for us [C]:

| Parameter | Overview, 50–100 m cells | Hole map, 1 m cells |
|---|---|---|
| α (detail) | 0.5–0.8, use **0.67** | 0.5–0.8, use **0.67** |
| Contrast | 0.3–0.6, use **0.4** | 0.4–0.8, use **0.5** |
| Weight | 0.4 | 0.4 |
| VE of hillshade | 2.5–3.5, use **3** | 2–3, use **2.5** |
| DEM pre-smoothing σ | resolution bump, factor 4, 60 % detailed | 0.8–1.2 m |

The published 40:60 bump, factor 6, was too soft at our 100 m cells, so we use 60:40, factor 4 [C].

**Tiling trap [T].** The operator is global. Cutting the DEM into 500 px tiles, even with 256 px of overlap, gave tone errors of up to 0.30 (mean 0.19) on a −1…1 scale, which show as seams. Two fixes:

1. Preferred: run each output map in one pass. 1500 × 1500 takes 0.08 s with a DCT.
2. If tiled: subtract a σ = 40 px Gaussian from the result, use one global `sigma`, and overlap by 160 px. Maximum error falls to 0.017.

### 3.4 Colour

- **Natural colour** comes from land cover, recoloured from landscape photographs, not from elevation ([ICA 2018](https://ica-proc.copernicus.org/articles/1/90/2018/ica-proc-1-90-2018.pdf); [CP 47](https://cartographicperspectives.org/index.php/journal/article/download/cp47-patterson-kelso/pdf/2477)).
- NLCD at small scale: blur 0.5 px, but keep water sharp; resample with nearest neighbour; let land cover run under the vector shoreline so no gap shows (CP 47).
- CP 47 Figure 10 swatches, sampled from the PDF [M]: alpine `#fefefe`, evergreen `#56a776`, other forest `#86af7d`, woody wetland `#7ab58e`, herbaceous wetland `#a0cbb9`, water `#c0dcf3`, barren `#f2ebcb`, shrub `#e9d5a8`, desert shrub `#dbb788`, grassland `#f6f195`, pasture `#e9f18a`, crop `#d6e186`, orchard `#bddc88`, low development `#aa94b4`, high development `#5b497b`. These are legend colours before relief; the printed Yellowstone map is much paler.
- **Cross-blended hypsometric tints** ([CP 69](https://cartographicperspectives.org/index.php/journal/article/view/cp69-patterson-jenny)) blend arid, humid and polar ramps by climate. The authors do not recommend them for large-scale maps. Published arid ramp, metres → RGB: 0 160,152,141; 200 180,170,158; 600 202,190,174; 1000 212,201,180; 2000 212,184,163; 3000 212,193,179; 4000 212,207,204; 5000 220,220,220. Cold humid: 0 120,159,152; 200 145,177,171; 600 180,192,180; from 1000 m equal to arid. Yellowstone (about 1,570–3,480 m in our DEM window) falls entirely in the pinkish part, so use section 5.1 instead.
- **Berann** ([CP 36](https://cartographicperspectives.org/index.php/journal/article/view/cp36-patterson)): warm peaks against cool blue shadows, cool background, warm foreground. Patterson calls Berann's yellow-green meadows "incongruous in the Yellowstone region", which is semi-arid. Keep meadows buff.

### 3.5 Texture

- Only forest, glacier, lava and rock get texture. Everything else stays plain, to rest the eye. Use "a mere hint" (CP 43).
- Forest: slight emboss at the forest edge so the canopy stands above clearings, lit from the same upper-left direction (CP 43).
- On very large-scale maps do not use generic textures (CP 43). The hole map draws real trees instead.
- Measured noise in the printed relief at 150 ppi: L* standard deviation 1.2 in meadow and 1.6 in forest [M]. That is about ±1 %. More looks dirty.

### 3.6 Water

- No casings, tapered rivers, one hydro colour, never pure cyan. A soft white glint may sit near a point of interest (CP 43).
- Berann lakes: dark blue in narrow bays, lighter in open water, white glints, few reflections. Rivers dark blue, rapids bluish white (CP 36).
- Measured shoreline vignette [M]: `#a2cee5` at the shore, `#add4e9` at 3 pt, `#b4d9eb` at 5 pt, `#bbdced` at 7 pt, `#c1e0ef` from 10 pt inward. That is a linear ramp over 10 pt.

### 3.7 Oblique and 3D views

- **Plan oblique relief** ([CP 57](https://cartographicperspectives.org/index.php/journal/article/view/cp57-jenny-patterson)): shear with `y' = y + z * cot(angle)`. 45° is typical, 30–50° works best; above 60° it looks like ordinary relief. In three.js: with y up, north at −z and an orthographic camera looking straight down, set the terrain matrix to `m.set(1,0,0,0, 0,1,0,0, 0,-cot,1,0, 0,0,0,1)`, where `cot` = cot(angle). High points then shift north, up the screen (not tested). A good option for a "3D map" toggle, because nothing is hidden and scale is constant east–west.
- **Bird's-eye views** ([CP 52, 2005](https://cartographicperspectives.org/index.php/journal/article/view/cp52-patterson)):
  - pitch 40–60° works well;
  - light from lower left or lower right, not from NW, so visible faces are lit;
  - cast shadows are good here and wrong on flat shaded relief, where they make drainages look misplaced;
  - add slightly more haze than is natural, a weak secondary blue light, and a darker foreground;
  - never plant trees where none exist, though removing the odd one for visibility is fine;
  - tree shape and colour need only be approximately right, and no flat 2D trees from steep angles;
  - avoid flat, repeating and "clean bright" textures;
  - label with light semi-bold type and a dark drop shadow.
- **Berann's structure** (CP 36): VE 1.5–4, ground curved away from about 2/3 of the depth so the horizon appears, sky and clouds in the top third, low morning or afternoon sun at right angles to the main ridges.
- **Imagery** (ICA 2018): NPS does use NAIP and Landsat 8. NAIP shadows fall the wrong way for a NW-lit map. Fix: make a hillshade at the photo's sun position, use it as a mask, and lighten the shadows. Print the photo lightly under the NW relief, on all but the steepest slopes.

### 3.8 Manual finish

Patterson still retouches by tablet (ICA 2018), and rendered bird's-eye views are finished in Photoshop with depth and object masks (CP 52). Our substitutes: a hand-edited `retouch.png` (neutral gray = no change, soft-light blend, one per map), and per-hole art-direction values in JSON.

[Eduard](https://eduard.earth/) learns manual Swiss-style relief with a U-Net ([Jenny et al. 2020](https://arxiv.org/abs/2010.01256)). It is a desktop app; we found no open-source release. It could make one hand-finished overview relief, but nothing here depends on it.

## 4. Reference code [T]

Needs numpy and scipy only. All arrays are north-up; colours are sRGB-encoded 0–1.

```python
import numpy as np
from scipy import fft as sf, ndimage as ni

def hillshade(z, cell, az=315., alt=45., ve=1.):
    """Lambert shade 0..1, row 0 = north. Horn-like gradient from a Sobel kernel."""
    p = ni.sobel(z, 1, mode='nearest') / (8*cell) * ve        # dz/dx, east positive
    q = -ni.sobel(z, 0, mode='nearest') / (8*cell) * ve       # dz/dy, north positive
    a, h = np.radians(az), np.radians(alt)
    lx, ly, lz = np.sin(a)*np.cos(h), np.cos(a)*np.cos(h), np.sin(h)
    return np.clip((-p*lx - q*ly + lz) / np.sqrt(1 + p*p + q*q), 0, 1)

def soft_hillshade(z, cell, ve=1., azs=(315, 285, 345, 15), w=(.52, .20, .20, .08), alt=45.):
    """NW key light plus weak side lights: opens up NW-SE ridges that a single light flattens."""
    return sum(k*hillshade(z, cell, a, alt, ve) for a, k in zip(azs, w)) / sum(w)

def resolution_bump(z, factor=6, hi=.4):
    """Patterson resolution bumping: hi*detailed + (1-hi)*downsampled. Small-scale maps only."""
    lo = ni.gaussian_filter(z, .5*factor, mode='nearest')
    return hi*z + (1-hi)*lo

def frac_laplacian(z, alpha=.67, cell=1.):
    """(-Laplacian)^(alpha/2) z with reflecting edges, via DCT-II. O(N log N)."""
    H, W = z.shape
    Z = sf.dctn(z.astype(np.float64), type=2, norm='ortho', workers=2)
    ky = np.pi*np.arange(H)/(H*cell); kx = np.pi*np.arange(W)/(W*cell)
    Z *= (ky[:, None]**2 + kx[None, :]**2)**(alpha/2)          # k=0 -> 0 for alpha>0
    return sf.idctn(Z, type=2, norm='ortho', workers=2)

def texture_tone(t, contrast=1., sigma=None):
    """Signed tone -1..1. Pass one fixed sigma for every tile of a map."""
    s = sigma or 1.4826*np.median(np.abs(t - np.median(t)))
    return np.tanh(contrast*t/(2.*s)), s

def aerial(v, zrel, vf, zt=1., k=1.375, d=.95):
    """Jenny & Patterson 2020 (MIT). v grey 0..1, zrel 0..1, vf = grey of flat ground."""
    delta = d*vf
    vp = delta + (vf - delta)/vf*v
    w = 1 - np.clip(zrel/zt, 0, 1)**k
    return w*vp + (1-w)*v

def relief_signal(z, cell, ve=1., alpha=.67, contrast=1., w_tex=.4, k_aerial=1.375, aer=.6, soft=True):
    """Signed relief: -1 darkest shadow, 0 flat ground, +1 full sun."""
    hs = (soft_hillshade if soft else hillshade)(z, cell, ve=ve)
    flat = np.sin(np.radians(45.))
    lo, hi = np.percentile(z, [1, 99]); zr = np.clip((z-lo)/max(hi-lo, 1e-6), 0, 1)
    hs = (1-aer)*hs + aer*aerial(hs, zr, flat, k=k_aerial)
    s = np.where(hs < flat, (hs-flat)/flat, (hs-flat)/(1-flat))
    t, _ = texture_tone(frac_laplacian(z, alpha, cell), contrast)
    return np.clip((1-w_tex)*s + w_tex*t, -1, 1)

def dead_zone(s, eps=.04):                                     # Patterson: no tone on flat ground
    return np.sign(s)*np.clip(np.abs(s)-eps, 0, None)/(1-eps)

def hex3(h): return np.array([int(h[i:i+2], 16) for i in (1, 3, 5)])/255.

def shade(rgb, s, shadow=hex3('#94b8db'), light=hex3('#fff6e2'), ks=1., kl=1.):
    """Cool multiply on shadow slopes, warm screen on sunlit slopes. rgb is sRGB 0..1."""
    sh = np.clip(-s, 0, 1)[..., None]*ks; li = np.clip(s, 0, 1)[..., None]*kl
    out = rgb*(1 - sh*(1-shadow))
    return 1 - (1-out)*(1 - li*light*(rgb.mean(-1, keepdims=True)**.5))

def forest_bump(mask, cell, crown=4., h=12., seed=1):
    """Height field for forest: raised edge + crown noise. Hillshade it, add at 15-25 %."""
    r = np.random.default_rng(seed).standard_normal(mask.shape)
    n = ni.gaussian_filter(r, crown/(2.355*cell)); n /= n.std()
    return ni.gaussian_filter(mask.astype(float), max(.6, 1.5/cell))*h + mask*n*h*.12

def water(shape_mask, px_per_pt, fill=hex3('#c1e0ef'), edge=hex3('#a0cde4'), width_pt=10.):
    d = ni.distance_transform_edt(shape_mask)/px_per_pt
    k = np.clip(1-d/width_pt, 0, 1)[..., None]
    return fill*(1-k) + edge*k

def knock_out(rgb, text_mask, px_per_pt, spread_pt=1.6, strength=.8, paper=None):
    """Type mask baked into the relief: local lightening with a soft edge, not a hard halo."""
    r = spread_pt*px_per_pt
    m = ni.gaussian_filter(ni.maximum_filter(text_mask.astype(float), size=int(2*r)|1), r*.6)
    base = ni.gaussian_filter(rgb, (8*r, 8*r, 0)) if paper is None else paper   # local mean colour
    base = 1 - (1-base)*.75                                                       # and a little lighter
    return rgb + (base-rgb)*(np.clip(m, 0, 1)*strength)[..., None]
```

Checks run [T]:

| Check | Result |
|---|---|
| Operator against exact eigenvalues on a cosine, α = 0.5, 0.67, 1, 2 | max error < 2e-14 |
| α = 2 against −Laplacian (5-point) on smooth noise | 0.7 % |
| Cone lit from NW: NW face, SE face, flat | 1.0, 0.0, 0.707 |
| Aerial perspective: flat tone at the bottom, any tone at the top | unchanged |
| 1500 × 1500 DCT texture shading | 0.08 s |
| Full 1000 × 1100 relief signal and shading | 0.32 s |

Overview recipe as rendered [T]:

```python
zb  = resolution_bump(dem, factor=4, hi=.6)
s   = dead_zone(relief_signal(zb, cell=100., ve=3., alpha=.67, contrast=.4, w_tex=.4, aer=.35))
rgb = shade(landcover_rgb, s, ks=.85, kl=1.)
rgb = rgb * (1 + .009*stipple*(1 + .4*forest))[..., None]     # stipple: unit-variance noise, sigma .6 px
rgb = np.where(lake[..., None], water(lake, px_per_pt), rgb)
rgb = np.where(inside[..., None], rgb, 1 - (1-rgb)*(1-.49))   # non-park mask
rgb = knock_out(rgb, text_mask, px_per_pt)                    # last raster step; draw type on top
```

Weights: the 1000 × 1100 overview is 57 KB as WebP q75, 105 KB at q85. The 1140 × 1140 hole map is 93 KB and 139 KB. Use q85 or better: these pale gradients band easily.

## 5. Colour specification

### 5.1 Elevation ramp for Yellowstone [C]

Built from the printed tones in 2.2. Use it where land cover is missing, for legends and for elevation profiles. Interpolate in Oklab or Lab.

| m | ft | Hex | Reads as |
|---|---|---|---|
| 1600 | 5250 | `#eae4d2` | Gardiner, dry lowland |
| 1900 | 6230 | `#e6e1cd` | northern range sage |
| 2150 | 7050 | `#dbddca` | valley floor |
| 2350 | 7710 | `#cbd5c5` | plateau, regrowth |
| 2600 | 8530 | `#c3d0c6` | conifer plateau |
| 2850 | 9350 | `#cfdad3` | upper forest |
| 3050 | 10010 | `#dbe2e0` | alpine |
| 3300 | 10830 | `#eceff0` | high summits |
| 3480 | 11420 | `#f8f9fb` | top |

### 5.2 Land cover

"Overview" matches print. "Hole map" is more saturated so that turf reads. "NAIP" is the measured 2024 median colour, a starting point for 3D albedo, not a map colour.

| Class | Overview | Hole map | NAIP 2024 p50 (p10–p90) [T] |
|---|---|---|---|
| Lodgepole forest | `#c3d0c6` | floor `#b9c7ae`; crown `#4f7355` to `#a3bd8a` | `#4d573f` (`#313d35`–`#807c5f`) |
| Burn and regrowth | `#cbd5c5` | `#c9d2ae`; snags `#8d8f86` | not sampled |
| Sagebrush steppe | `#e6e1cd` | `#d9d8bd` | not sampled |
| Dry meadow | `#e9e3d1` | `#e6e2c4` | `#85805f` (`#4f5842`–`#c7c0ae`) |
| Wet meadow | `#d6e0d0` | `#c6d8b4` | `#556041` (NDVI > .35) |
| Sinter | `#f1ede4` | `#f3efe6` | `#a39982` (`#4e5644`–`#e1e0dd`) |
| Hot pool | dot `#b3559f` | rim `#e8a24a`, water `#58b7c8` | not sampled |
| Alpine, scree | `#dbe2e0` | `#dcdfda` | not sampled |
| Lava, cliff | texture shading over base, slope > 35° | `#c9c3ba` | not sampled |
| Lake | `#c1e0ef`, edge `#a0cde4` | same | not sampled |
| River | `#48b1dc` | fill `#c1e0ef`, shoreline `#48b1dc` 0.5 px | not sampled |
| Shadow multiplier | `#94b8db` | same | |
| Sunlight screen | `#fff6e2` | same | |

### 5.3 Golf and cultural features [C]

| Feature | Style |
|---|---|
| Fairway | `#b2cc8c`, mow stripes ±2 % lightness, 5 m wide |
| Rough | `#c3cfa0` |
| Green, tee | `#9ccb8f`; collar `#a9c886` |
| Bunker | `#f6efdb`, 35 % inner shadow on the NW lip |
| Boardwalk | `#a07f5c`, 1.6 px with a 0.6 px gap line |
| Building | `#4a4642` fill, 2 px SE shadow at 25 % |
| Road, hole map | `#efece4` fill, `#b9b2a4` 0.5 px edge; NPS detail maps use red `#a93e2f` 1.44 pt for main roads and gray for the rest [M] |
| Trail | `#5f6e44` dashed [M] |
| Contour, hole map | `#8a6a48`, 1 m at 16 %, 5 m index at 34 % |
| Hydrothermal feature | `#b3559f` dot [M] |

## 6. Type

### 6.1 Fonts

NPS uses Frutiger (Adobe) and NPS Rawlinson (Terminal Design). Both are licensed and cannot ship with us ([NPS style guides](https://www.nps.gov/subjects/hfc/nps-graphic-identity-and-style-guides.htm)). The park map itself uses only Frutiger [M].

We measured open fonts against Frutiger on 264 horizontal labels of the park map. 1.00 means equal label width [T].

| Font (all OFL) | Roman | Bold | Italic | Bold Italic | Note |
|---|---|---|---|---|---|
| **Noto Sans** | 1.01 | 1.06 | 0.94 | 1.01 | true italic, width axis |
| Open Sans | 1.00 | 1.06 | 0.94 | 1.01 | nearly identical |
| Commissioner | 0.97 | 0.99 | slant only | slant only | slanted roman (`slnt` axis), no true italic |
| Istok Web | 0.96 | 0.95 | 0.96 | 0.96 | static, 4 styles |
| Source Sans 3 | 0.89 | 0.94 | 0.87 | 0.92 | narrower, smaller x-height |
| National Park | 0.94 | 1.01 | none | none | drawn after routed park signs; no italic, so no water labels |

Choice [C]:

- **Map labels: Noto Sans** variable, roman and italic, weights 300–800. Set `wdth` 91 on bold to match Frutiger's label width (1.00) [T].
- **Wordmark and hole numbers: National Park** ([Google Fonts repository](https://github.com/google/fonts/tree/main/ofl/nationalpark)). It is a sign-lettering design, not the official NPS face.
- **Long text: Source Serif 4** in place of Rawlinson.

License texts are in [google/fonts](https://github.com/google/fonts/tree/main/ofl). Ship each font's `OFL.txt`, self-host, and subset to Latin.

### 6.2 Hierarchy

Print sizes are measured on a 1218 × 1407 pt page. Screen sizes are ours for a phone at 390 CSS px; multiply by 1.15 on desktop.

| Feature | Print [M] | Screen [C] | Colour |
|---|---|---|---|
| Village, course | Black 11 | 800, 14 px | `#231f20` |
| Park name | Bold 16, wide tracking | 700, 15 px, +0.3 em | `#4a8070` |
| Entrance | Bold 7 | 700, 11 px | `#a83e2e` |
| Point of interest | Bold 6 | 700, 11 px | `#231f20` |
| Large lake | Italic 8 caps, tracked | italic 400, 14 px, +0.12 em | see 6.3 |
| Small lake, creek | Italic 5.5–6 | italic 400, 11 px | see 6.3 |
| River | Bold Italic 7, on a curve | italic 700, 11 px | see 6.3 |
| Range | Light Italic 10–14 | italic 300, 15 px, +0.1 em | `#333333` |
| Plateau | Light Italic 6–8 caps, on a curve | italic 300, 12 px, +0.15 em | `#333333` |
| Valley | Bold Italic 7 caps | italic 700, 11 px | `#231f20` |
| Geyser basin | Bold Italic 7 caps | italic 700, 11 px | see 6.3 |
| Geyser | Bold Italic 6 | italic 700, 11 px | see 6.3 |
| Peak and elevation | Italic 6 and Roman 5 | italic 400, 11 px | `#231f20` |
| Neighbouring forest | Light 10 caps, tracked | 300, 13 px, +0.2 em | `#333333` |
| Call-out | Bold 7–9, white on a box | 700, 12 px | white on `#558777` |

Rules: sans roman or bold for human features, italic for natural ones; blue only for water; purple only for hydrothermal; nothing below 11 px on screen.

### 6.3 Contrast on screen [T]

Several print colours fall below the WCAG 4.5:1 text ratio on their own backgrounds.

| Use | Print colour | Ratio | Use on screen | Ratio |
|---|---|---|---|---|
| Water type on `#c1e0ef` | `#0096cc` | 2.4 | `#006489` | 4.8 |
| Hydrothermal type on `#e9e3d1` | `#b3559f` | 3.5 | `#8f3a7e` | 5.3 |
| White on call-out | `#558777` | 4.1 | `#3f6f60` | 5.8 |
| Black on forest | `#231f20` | 10.2 | same | |

Keep the print colours for dots, lines and labels of 18 px and above.

### 6.4 Knockout

NPS practice [M]: shapes under the type in paper colour at 80 %, so the relief fades behind words. No outline is visible.

- **Fixed map, one zoom:** call `knock_out()` with a mask drawn from the final label positions. Spread 1.6 pt, blur 0.6 of that.
- **Zoomable map:** labels keep their screen size, so the knockout must be live. In Canvas 2D, draw each label twice with `shadowColor = 'rgba(236,238,228,.8)'` and `shadowBlur = 5 * dpr`, then once with no shadow. Over water, use `rgba(210,232,243,.8)`. Do not use a hard white `strokeText` halo.
- Break lines under type instead of overprinting: drop the contour or river segment inside the label box.

### 6.5 Curved labels

1. Take the river centreline or a hand-drawn spine. Simplify, then smooth: 3 rounds of Chaikin, or a cubic B-spline.
2. Reject spines where the turn within one glyph width is above about 25°.
3. If the text would read right to left, reverse the spine.
4. Offset 0.35 em to the outside of the bend for rivers. Lakes and ranges sit on the spine, centred.
5. Place each glyph by arc length: `x += advance + tracking`. Rotate it to the tangent at its centre.
6. Lakes: spine = a gentle arc along the long axis of the polygon, text 60–70 % of its length.
7. Space ranges and plateaus out with tracking up to 0.4 em, not with size.
8. Repeat river names about every 400 px.

SVG `<textPath>` does steps 3–5 for static maps. For the zoomable map, use Canvas 2D with `measureText` per glyph pair, and cache each label as a bitmap.

### 6.6 Furniture

- **Banner.** Solid black across the top; in the 2025 brochure 79 pt high on a 1684 pt page, about 4.7 % [M]. Title in white Bold 36 pt at the left edge; agency lines in white Bold 9 pt at the right [M]. Ours: 56 px on phone, 72 px on desktop, game name at left, hole or region at right. **No arrowhead and no "National Park Service" or "U.S. Department of the Interior" line.**
- **Scale bar.** Two scales on one thin black line, kilometres with ticks up and miles with ticks down [M]. Ours: metres and yards on the hole map. Recompute at each zoom, choose 1-2-5 lengths, 60–140 px long.
- **North arrow.** Small arrow in a circle [M]. On the hole map it rotates, because play runs up the page.
- **Legend.** Swatches touch, have no black outline and include relief (CP 47).
- **Pictographs.** NPS symbols are "free and in the public domain" ([NPS](https://www.nps.gov/subjects/gisandmapping/map-symbols-patterns-for-nps-maps.htm)); the same page has lava, sand, swamp and tree patterns. SVG versions: [symbol-library](https://github.com/nationalparkservice/symbol-library), `src/standalone/<name>-black-22.svg`. Black square, white figure, 2 px radius.

## 7. Applications

### 7.1 Park overview: hole selection

- **Data.** 3DEP at 50 m for the window E 486000–586000, N 4880000–4990000 (EPSG:26912), NLCD or LANDFIRE land cover, 3DHP water, NPS roads and boundary.
- **Output.** One 2048 × 2253 image for phones and one 4096 × 4506 for desktop, WebP q85, sRGB. Weight about 440 KB and 1.8 MB, scaled from the measured 100 m result. No tile pyramid.
- **Interaction.** Raster on a plane or `<canvas>`; vectors, labels and hole markers live on top. Pan and pinch from 1× to 4×.
- **Hole markers.** Yellow dot `#ffd300` with a 1 px black ring, as for NPS towns, holding the hole number. Played holes: `#3f6f60`, white number. Locked: outline only. Touch target 44 px.
- **Label priority.** Holes, then villages, lakes, basins, ranges, rivers. Greedy placement with a grid; try right, left, top, bottom.
- **Relate content on the map.** Draw relations as thin leaders, 0.75 px black, as in the NPS call-outs. Avoid coloured network lines across the relief.
- **Forest tone.** NLCD marks much of the 1988 burn as shrub (class 52). At Old Faithful 52 was the most common class [T]. We draw class 52 above 2,150 m as regrowth green, not sage. LANDFIRE codes or a fire perimeter are more exact.

### 7.2 Hole map: yardage book

Rendered prototype: 760 m square at 0.67 m per pixel from a 2 m resample of 3DEP, with DS 911 sinter, WorldCover land cover, 3,771 trees, synthetic fairway and bunkers, in 6.8 s of Python [T].

Order, bottom to top:

1. Land-cover colour with 2–4 m soft edges. Sinter edges stay crisp (1 m).
2. Rough, fairway with stripes, collar, green, tee.
3. Relief: 1 m DEM smoothed with σ 0.8 m, VE 2.5, four-light hillshade, texture shading contrast 0.5, `ks` .85, `kl` .7. No resolution bump.
4. Bunkers with an inner NW shadow.
5. Water with vignette, 0.5 px shoreline.
6. Contours, clipped out of water and greens. On greens, use 0.1 m contours in a separate inset, with slope arrows.
7. Tree shadows: disc offset to the SE by 1.1 × crown radius, blurred 1 px, multiply `#8fa9b5` at 75 %.
8. Tree crowns, drawn north to south, so nearer crowns overlap.
9. Boardwalks, buildings, hydrothermal dots.
10. Knockout, then labels, yardages, scale, north arrow.

Tree symbol: a disc of the lidar crown radius, shaded from `#a3bd8a` at NW to `#4f7355` at SE, with ±1.8 % random lightness per tree. Lodgepole crowns are small (radius 0.8–2.6 m), so draw them at 1.2× below 1.5 px per metre. Dead snags: a 1 px `#8d8f86` star with 5 rays and no shadow fill.

Finding trees from a canopy height model (first-return surface minus bare earth):

```python
import numpy as np
from scipy import ndimage as ni
def treetops(chm, cell=1., hmin=3.):
    """Local maxima with a height-dependent window. Returns row, col, height, crown radius (m)."""
    s = ni.gaussian_filter(np.nan_to_num(chm), .6/cell); out = []
    for lo, hi, win in ((hmin, 8, 3.), (8, 16, 3.), (16, 60, 5.)):       # window width in metres
        n = max(3, int(round(win/cell)) | 1)
        yy, xx = np.mgrid[-(n//2):n//2+1, -(n//2):n//2+1]; fp = yy**2+xx**2 <= (n/2)**2
        pk = (s == ni.maximum_filter(s, footprint=fp)) & (s >= lo) & (s < hi)
        out += [(r, c, chm[r, c]) for r, c in zip(*np.nonzero(pk))]
    a = np.array(out); return np.c_[a, np.clip(.45 + .085*a[:, 2], .8, 2.6)]
```

On 900 synthetic trees at least 3.2 m apart this found 94 % within 1.5 m [T]. We have not run it on real Yellowstone lidar. The window sizes and the crown formula `0.45 + 0.085 h` are guesses to calibrate [C]. Use the same tree list for the map and for the 3D instances, so the two always agree.

Orientation: rotate so that play runs up the page, then compute the hillshade with `az = 315 + bearing of play` (mod 360) on the unrotated DEM, so that light still comes from the upper left of the *screen*. Otherwise relief inverts on holes that play south.

Yardage arcs: 0.75 px `#231f20` at 60 %, every 50 yd from the green centre, with labels in Bold 11 px and knockout.

### 7.3 Real-time 3D scene

What carries over from the maps: warm light against blue shadow, lower contrast with distance, no pure black, muted natural greens, buff meadows.

| Setting | Value [C] | Basis |
|---|---|---|
| Sun | 20–35° high, 45–100° off the line of play | Berann's low side light (CP 36) |
| Sun colour, sky fill | `#ffe9c4`; hemisphere `#a9c4de` over `#b8ab8c` | warm light, blue shadow (CP 36, CP 52) |
| Sun to fill ratio | 3:1 to 4:1 | keeps shadows open |
| Vertical exaggeration, playable terrain | **1.0** | ball physics must match the view |
| Distant ridges, beyond 5 km | 1.15–1.3, blended in from 3 km | weaker form of Berann's 1.5–4 |
| Visual range | 78 km (β = 5e-5 per m) | slightly more than natural haze (CP 52) |
| Haze colour | the sky colour at the horizon | CP 36 |
| Sky | darker at the zenith, light at the horizon, warmer towards the sun | CP 36 |
| Tone mapping | AgX, exposure 1.0–1.2 | soft highlights on sinter |
| Detail falloff | normal-map strength × 0.5 at 300 m, 0 at 1.5 km | generalize front to back (resolution bumping paper) |
| NAIP albedo | desaturate 10 %, lift p10 shadows by 30 %, mix 35 % with land-cover colour beyond 300 m | ICA 2018 |

With β = 5e-5 at 2,240 m and a 1,500 m scale height, green-channel haze is 2 % at 400 m, 14 % at 3 km, 36 % at 10 km and 77 % at 40 km. The hole stays clear and the ridges step back.

Shader for three.js 0.188. We compiled it and compared it with a CPU calculation at those four distances; values agree to 4 decimals [T].

```js
import * as THREE from 'three';
export const AERIAL = {                       // one shared object for every material
  uHazeBeta: { value: 5.0e-5 },               // extinction per metre at uHazeY0 (visual range 3.912/beta = 78 km)
  uHazeRGB: { value: new THREE.Vector3(0.80, 1.00, 1.30) },
  uHazeY0: { value: 2240 }, uHazeH: { value: 1500 },
  uHazeSky: { value: new THREE.Color('#b9cfe0') },   // THREE.Color converts hex to linear
  uHazeSun: { value: new THREE.Color('#ffe9c4') },
  uSunDir: { value: new THREE.Vector3(-0.55, 0.42, -0.72).normalize() },
};
const PARS = /* glsl */`
uniform float uHazeBeta, uHazeY0, uHazeH; uniform vec3 uHazeRGB, uHazeSky, uHazeSun, uSunDir;
vec3 aerial(vec3 col, vec3 rel) {             // rel = world position - camera, metres, y up
  float d = length(rel), k = rel.y / uHazeH;
  float a = abs(k) < 1e-3 ? 1.0 - 0.5*k : (1.0 - exp(-k)) / k;
  float tau = uHazeBeta * exp(-(cameraPosition.y - uHazeY0) / uHazeH) * d * a;
  vec3 T = exp(-uHazeRGB * tau);
  float s = pow(max(dot(rel / max(d, 1e-3), uSunDir), 0.0), 8.0);
  return col * T + mix(uHazeSky, uHazeSun, 0.6*s) * (1.0 - T);
}`;
export function applyAerial(mat) {            // lit materials only: they define vViewPosition
  mat.fog = false;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, AERIAL);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        gl_FragColor.rgb = aerial(gl_FragColor.rgb, (vec4(-vViewPosition, 0.0) * viewMatrix).xyz);`);
  };
  mat.customProgramCacheKey = () => 'aerial-v1';
  return mat;
}
export const PattersonGrade = {               // ShaderPass after OutputPass, display-space sRGB
  uniforms: { tDiffuse: { value: null }, uAmt: { value: 0.35 }, uSat: { value: 0.90 }, uLift: { value: 0.035 },
    uCool: { value: new THREE.Vector3(0.58, 0.72, 0.86) }, uWarm: { value: new THREE.Vector3(1.0, 0.965, 0.886) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uAmt, uSat, uLift; uniform vec3 uCool, uWarm; varying vec2 vUv;
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float L = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(L), c, uSat);
      float sh = 1.0 - smoothstep(0.0, 0.55, L), hi = smoothstep(0.55, 1.0, L);
      c = mix(c, c * uCool / dot(uCool, vec3(0.2126,0.7152,0.0722)), uAmt*sh);      // hue shift, luma kept
      c = mix(c, c * uWarm, uAmt*hi);
      c = uLift*uCool*(1.0 - L) + c*(1.0 - uLift*(1.0 - L));                      // no pure black
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    }`,
};
```

Notes:

- three's own fog runs *after* tone mapping and colour conversion when drawing straight to the canvas (`meshphysical.glsl.js`, include order in 0.188 [T]). This patch runs before tone mapping, so the result is the same with or without a composer.
- `applyAerial` works on lit materials only (Lambert, Phong, Standard, Physical), because it needs `vViewPosition`. Give the sky dome the same horizon colour and no haze.
- If a material already uses `onBeforeCompile`, chain the callbacks and change `customProgramCacheKey`.
- Phones: skip the grade pass. Put the split tone into the light colours and use the haze patch alone.
- World units must be metres, with `y` the real elevation minus the scene origin. Subtract the same origin from `uHazeY0`.
- 3D water: store distance to shore in a texture and use the same inner edge over about 6 m, `mix(shore, open, smoothstep(0., 6., distM))`.
- Labels in the scene: light semi-bold type with a dark soft shadow (CP 52), not the map style.

## 8. Data layers, tested

Test box: lon −110.845 to −110.820, lat 44.452 to 44.472 (Upper Geyser Basin), 2026-12-23. ArcGIS query template:

```
<layer>/query?where=1%3D1&geometry=-110.845,44.452,-110.820,44.472&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&outSR=4326&f=geojson
```

### 8.1 Working

| Layer | Endpoint | Result |
|---|---|---|
| Buildings | `https://services1.arcgis.com/fBc8EJBxQRMcHlei/arcgis/rest/services/YELL_BUILDINGS/FeatureServer/9` | 185 |
| Roads | same base, `YELL_ROADS/FeatureServer/0` | 220 |
| Trails | `YELL_TRAILS/FeatureServer/0` | 57 |
| Rivers, lakes | `YELL_HYDRO_RIVERS/FeatureServer/0`, `YELL_HYDRO_LAKES/FeatureServer/0` | 6, 0 |
| Points of interest | `YELL_POINTS_OF_INTEREST/FeatureServer/0` | 62 |
| Visitor services | `YELL_VISITOR_SERVICES/FeatureServer/0` | 26 |
| Vegetation, fire history, soils | `YELL_VEG_LAND_COVER/…/0`, `YELL_Fire_History/…/0`, `YELL_Soil_Types/…/4` | 4, 1 (North Fork 1988), 9 |
| Park boundary | same base, `NPS_Land_Resources_Division_Boundary_and_Tract_Data_Service/FeatureServer/2`, `where=UNIT_CODE='YELL'` | 1 |
| Parking | `https://mapservices.nps.gov/arcgis/rest/services/NationalDatasets/NPS_Public_ParkingLots_Geographic/FeatureServer/0` | 16 |
| NHD | `https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer/` layers 6 flowline, 9 area, 12 waterbody | 9, 1, 3 |
| 3DHP | `https://hydro.nationalmap.gov/arcgis/rest/services/3DHP_all/FeatureServer/` layers 50 flowline, 60 waterbody | 9, 3 |
| GNIS | `https://carto.nationalmap.gov/arcgis/rest/services/geonames/MapServer/` layers 5 landforms, 7 other hydro | 2, 62 (named geysers) |
| LANDFIRE EVT, 30 m | `https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2025/LF2025_EVT_CONUS/ImageServer/exportImage` with `format=tiff&pixelType=S16&interpolation=RSP_NearestNeighbor` | OK |
| NLCD 2024, 30 m | COG mirror `https://data.source.coop/kylebarron/usgs-landcover/annual-nlcd/c1/v1/cu/mosaic/Annual_NLCD_LndCov_2024_CU_C1V1.tif` | OK; whole park read at 100 m |
| WorldCover 2021, 10 m | `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N42W111_Map.tif` | OK; [CC BY 4.0](https://esa-worldcover.org/en/data-access) |
| Burn perimeters | `https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_MTBS_01/MapServer/53` | North Fork 1988, 563,089 acres |
| Geology, 1:4,800 | [USGS DS 911](https://pubs.usgs.gov/ds/0911/), `downloads/ds911_shape.zip` (NAD83 UTM 12N) | 560 units, 1,377 hydrothermal features. Codes: `si` sinter, `osi` old sinter, `sg` sand and gravel, `fa` alluvium, `pk` kame, `pm` Mallard Lake flow |
| Thermal areas, parkwide | [USGS P1457JVI](https://doi.org/10.5066/P1457JVI), CC0 | 118 polygons |
| 3DEP elevation | `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage` with `format=tiff&pixelType=F32` | OK, about 25 s per 1500 × 1500 |
| 1 m DEM tile | `https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/WY_YellowstoneNP_2020_D20/TIFF/USGS_1M_12_x51y493_WY_YellowstoneNP_2020_D20.tif` | listed by the TNM API for this box; file not downloaded here |
| NAIP 2024-08-01, 0.6 m, 4 bands | Search `https://planetarycomputer.microsoft.com/api/stac/v1/search?collections=naip&bbox=…`; sign with `https://planetarycomputer.microsoft.com/api/sas/v1/token/naip`; read the COG | OK, no account; EPSG:26912 |
| OSM | `https://api.openstreetmap.org/api/0.6/map?bbox=-110.835,44.456,-110.825,44.464` | OK, 2.1 MB; [ODbL](https://www.openstreetmap.org/copyright), credit required |

For all `YELL_*` layers add `PUBLICDISPLAY='Public Map Display' AND DATAACCESS='Unrestricted'` to `where`. Some records are marked as not for public display.

LANDFIRE codes ([2024 table](https://landfire.gov/sites/default/files/CSV/2024/LF2024_EVT.csv)) by map class:

| Map class | EVT codes |
|---|---|
| Lodgepole | 7050, 7167 |
| Other conifer | 7055, 7056 spruce-fir; 7166 Douglas-fir; 7020, 7049, 7057 limber pine |
| Aspen | 7011, 7061 |
| Sagebrush | 7080, 7125, 7126 |
| Meadow, grassland | 7140, 7145 |
| Wet meadow, riparian | 9012, 9017, 9019, 9021, 9022, 9512, 9829 |
| Alpine, rock | 7070, 7143, 7144, 9016, 9018, 9033 |
| Recently burned | 7195–7197 |
| Water; developed | 7292; 7296–7299 |

### 8.2 Do not use, or not working

| Source | Problem |
|---|---|
| `YELL_BOUNDARY` | Record marked "No Public Map Display / Internal NPS Only". Use the national boundary service. |
| `NPS_Public_Buildings`, `_POIs`, `_Roads`, `_Trails` | 0 features in Yellowstone |
| Wyoming Geological Survey `YVO_Geyser_basins`, `YVO_Thermal` | Attributes only; the server withholds geometry. Use DS 911. |
| MRLC GeoServer (official NLCD) | HTTP 500, later a timeout |
| USGS `USGSNAIPPlus` export | HTTP 504 twice, later a timeout. Use the COGs. |
| Overpass (overpass-api.de) | Connection reset from this machine; may work elsewhere |
| WorldCover on sinter | Sinter comes out as bare, built-up or moss. Overlay DS 911 `si` and `osi`. |

## 9. License and safety rules

1. **No NPS Arrowhead.** Its use is controlled by law, regulation and policy ([NPS](https://www.nps.gov/subjects/hfc/nps-graphic-identity-and-style-guides.htm)). Do not suggest NPS endorsement. Add "Not affiliated with the National Park Service".
2. NPS maps and symbols: public domain. Credit them anyway.
3. Do not ship Frutiger or Rawlinson, or fonts extracted from the PDFs.
4. OSM: credit "© OpenStreetMap contributors". Publishing a database derived from it triggers share-alike. NPS layers cover most needs, so OSM can be left out.
5. WorldCover: "© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium".
6. USGS asks for acknowledgment on DS 911.
7. Zenodo aerial-perspective code: MIT header, record CC BY 4.0. Keep the notice with `aerial()`.
8. Holes laid over hydrothermal ground are fiction. The map should keep the purple hydrothermal features and boardwalks visible and treat sinter as out of play.

## 10. Unverified

- Patterson's web tutorials (texture shading, drybrush, 3D trees, Retro/Swiss colour) were not read. Pages exist at `shadedrelief.com/texture_shading/`, `/realism/`, `/shelton/`, `/berann/`, `/color-coordinated-relief/`. A **drybrush** recipe is therefore not given, and our tree symbol is our own.
- The CaGIS 2020 aerial-perspective article was not readable (403). The formula comes from its released code.
- Eduard: price and license not confirmed; "no open-source release" means we did not find one.
- License of `symbol-library` and `texshade-py`: no license file found, so do not copy their code or files without checking. The symbols themselves are stated to be public domain on nps.gov.
- [Allmendinger and Karabinos](https://doi.org/10.1130/GES02531.1) apply texture shading to 1 m lidar; we read only the abstract.
- Canvas 2D `shadowBlur` cost with many labels on phones: not measured.
- Haze, grade and light values were checked for correct arithmetic, not judged on a finished scene. Tune them on screen.
- The rasters in the 2048 and 4096 px sizes were not produced; their weights are estimates.

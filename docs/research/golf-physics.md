# Golf ball physics and game feel: implementation spec

Everything is SI unless a column says otherwise. "Sim" means computed with the reference code in section 11. Labels used below:

- **Sourced**: a URL is given.
- **Derived**: computed here from sourced values.
- **Design**: a value I chose. Tune it in playtests.
- **Unverified**: I could not confirm it against a primary source.

## 1. Decisions

1. Integrate flight with RK4 at `dt = 0.01 s` using the tuned `Cd(Re,S)` and `Cl(S)` in section 2. Mean carry error against 12 TrackMan PGA Tour clubs is 0.77% (worst 1.95%).
2. Compute air density from terrain elevation and weather. At 7,350 ft and 70 F, tour-speed full shots carry 5-8% farther, wedges 1-4%, and mid-handicap irons only 1-2%. Do not apply a flat percentage.
3. Balls also land flatter up there (driver 32 deg instead of 39 deg) and run out more (36 yd instead of 23 yd on a medium fairway). Size landing areas for that.
4. Use the "plough + friction" bounce in section 5. It is calibrated to R&A and USGA measurements. Penner's tilted-surface model could not fit wedges and drivers with one parameter set.
5. Primary control: one-thumb **pull back, then flick through the ball**. Pull length sets power, downswing time sets tempo, flick direction sets path, and crossing offset sets face. The same code serves touch and mouse.
6. Accessibility alternative: a **3-tap meter** (also Space on a keyboard), plus a one-tap option.
7. A full simulated shot (flight, bounces, roll) takes 1.3 ms in Node 22 on the build machine, so live aim previews are affordable. Phone timing is not measured.

## 2. Flight model

### 2.1 Equations

```
u      = v - wind(p, t)                     air-relative velocity
Re     = rho |u| 2R / mu        S = |w| R / |u|
dv/dt  = (rho A |u| / 2M) * ( -Cd u + Cl (w_hat x u) ) - g y_hat
dw/dt  = -lambda (|u| / R) w                lambda = 2.0e-5
```

| Constant | Value | Status |
|---|---|---|
| Mass M | 0.04593 kg | Rules of Golf maximum |
| Radius R | 0.02135 m | Rules of Golf minimum diameter 42.67 mm |
| g | 9.80665 m/s2 | standard |
| Spin decay lambda | 2.0e-5 (Smits & Smith); 2.5e-5 (Tavares) | [Nathan](https://baseball.physics.illinois.edu/spindown-rev1.pdf) |

Spin axis: `w = omega (cos(a) right - sin(a) up)`. Positive `a` curves the ball right. The spin axis stays fixed in flight, wind included ([TrackMan](https://www.trackman.com/blog/golf/spin-axis)).

### 2.2 Tuned coefficients (use these)

```
s  = clamp(S, 0.05, 0.9)
Cd = 0.1231 + 0.2414 / (1 + exp((Re/1e5 - 0.6678)/0.05)) + 0.2085 (1 - exp(-7.7569 s))
Cl = 0.3951 (1 - exp(-s/0.1683)) - 0.0664 s        (times S/0.05 when S < 0.05)
```

| Re | S=0.08 | S=0.10 | S=0.20 | S=0.30 | S=0.50 |
|---|---|---|---|---|---|
| 50,000 Cd | 0.453 | 0.469 | 0.521 | 0.545 | 0.561 |
| 70,000 Cd | 0.303 | 0.319 | 0.371 | 0.394 | 0.410 |
| 100,000 and up Cd | 0.220 | 0.236 | 0.288 | 0.312 | 0.328 |
| Cl (any Re) | 0.144 | 0.170 | 0.261 | 0.309 | 0.342 |

### 2.3 How this compares with the literature

| Source | What it reports |
|---|---|
| Bearman & Harvey 1976, via [US10118696B1](https://patents.google.com/patent/US10118696B1/en) | Cl 0.08 to 0.25 over S 0.02-0.3; Cd 0.27 to 0.32 for S > 0.1; independent of Re for 126,000-238,000 |
| Smits & Smith 1994, via the [same patent](https://patents.google.com/patent/US10118696B1/en) | Driver range (Re 70,000-210,000, S 0.08-0.2): `Cd = 0.24 + 0.18 S + 0.06 sin(pi(Re-90000)/200000)`, `Cl = 0.54 S^0.4`, spin rate constant 2e-5 |
| WSU, [Lyu, Kensrud, Smith, Tosaya 2018](https://www.mdpi.com/2504-3900/2/6/238) | Cd about 0.5 at Re 5e4 and 0.2 at 1e5; Cl about 0.10/0.15/0.25/0.32 at S 0.04/0.08/0.19/0.32. A 0.02 change in coefficients moves carry by up to 18 m |
| [libgolf](https://gdifiore.github.io/libgolf/docs/aerodynamic_model.html) (GPL-3.0, do not copy code) | Cd 0.500 at Re <= 0.5e5 falling to 0.200 at 1.0e5, plus 0.18 S; saturating Cl |
| [opengolfcoach 0.3.0](https://docs.rs/crate/opengolfcoach/0.3.0/source/src/trajectory.rs) (licence not checked) | Its coefficients give 3.5% mean carry error in my integrator, with apex about 5 yd too high |

The tuned Cl matches the WSU points to about 0.01. The tuned Cd has the WSU drag crisis but sits slightly higher at high Re. Quintavalla's USGA model coefficients were not found (unverified).

### 2.4 Residuals against TrackMan PGA Tour averages

Reference air: 25 C, sea level, 50% RH (rho 1.177). The TrackMan sheet does not state its air conditions, so this is an assumption. Launch data and targets: [TrackMan PDF](https://support.trackmangolf.com/hc/en-us/article_attachments/7349802113051).

| Club | Ball mph | Launch deg | Spin rpm | Carry TM / sim (yd) | Err | Apex TM / sim (yd) | Land TM / sim (deg) |
|---|---|---|---|---|---|---|---|
| Driver | 167 | 10.9 | 2686 | 275 / 272.2 | -1.0% | 32 / 33.2 | 38 / 39.5 |
| 3-wood | 158 | 9.2 | 3655 | 243 / 246.1 | +1.3% | 30 / 31.1 | 43 / 42.7 |
| 5-wood | 152 | 9.4 | 4350 | 230 / 231.0 | +0.4% | 31 / 32.0 | 47 / 45.5 |
| Hybrid | 146 | 10.2 | 4437 | 225 / 220.6 | -1.9% | 29 / 31.0 | 47 / 45.3 |
| 3-iron | 142 | 10.4 | 4630 | 212 / 212.9 | +0.4% | 27 / 29.9 | 46 / 45.1 |
| 4-iron | 137 | 11.0 | 4836 | 203 / 203.6 | +0.3% | 28 / 29.0 | 48 / 45.1 |
| 5-iron | 132 | 12.1 | 5361 | 194 / 193.4 | -0.3% | 31 / 29.6 | 49 / 46.5 |
| 6-iron | 127 | 14.1 | 6231 | 183 / 182.6 | -0.2% | 30 / 31.8 | 50 / 49.0 |
| 7-iron | 120 | 16.3 | 7097 | 172 / 169.1 | -1.7% | 32 / 32.0 | 50 / 50.1 |
| 8-iron | 115 | 18.1 | 7998 | 160 / 159.3 | -0.4% | 31 / 32.0 | 50 / 50.8 |
| 9-iron | 109 | 20.4 | 8647 | 148 / 148.2 | +0.1% | 30 / 31.5 | 51 / 51.4 |
| PW | 102 | 24.2 | 9304 | 136 / 134.5 | -1.1% | 29 / 31.7 | 52 / 52.9 |

| Mean absolute error | Carry | Apex | Landing angle |
|---|---|---|---|
| PGA Tour (12 clubs) | 0.77%, max 1.95% | 1.46 yd | 1.2 deg |
| LPGA Tour (11 clubs, [TrackMan PDF](https://support.trackmangolf.com/hc/en-us/article_attachments/7349801987483)) | 1.44%, max 3.0% | 0.94 yd | 1.9 deg |

Apex runs 1-3 yd high on some clubs (3-iron +2.9, PW +2.7), which is up to 11%. Carry is the better-constrained number. The LPGA 3-wood row was down-weighted because its launch data and landing angle do not agree with each other (sim lands 8.7 deg flatter).

### 2.5 Checks on data not used, or used only weakly, in the fit

| Check | Target | Sim |
|---|---|---|
| [2023 PGA averages](https://www.golfmonthly.com/tour/how-far-pga-tour-players-hit-every-club-in-the-bag), carry (launch angles estimated from the older set) | 12 clubs | within 2.7% |
| 300 yd drive, 20 mph headwind ([golf.com](https://golf.com/instruction/weather-conditions-effect-golf-ball/)) | 259 yd | 255 yd |
| 300 yd drive, 20 mph tailwind (same) | 333 yd | 332 yd |
| 250 yd shot moved to 7,000 ft and 90 F ([golf.com](https://golf.com/instruction/heat-altitude-affect-golf-ball-distance/)) | 270 yd | 265 yd |
| 6,200 ft gain, Titleist rule: feet x 0.00116 = % ([Titleist](https://www.titleist.com/teamtitleist/b/tourblog/posts/the-effect-of-altitude-golf-ball-aerodynamics), search excerpt only, page returned 403). Used as a fit target | 7.2% | 5.1-7.4% by club |
| Landing state for 180 mph / 10 deg / 2520 rpm ([R&A 2008](https://assets.randa.org/c42c7bf4-dca7-00ea-4f2e-373223f80f76/2887f275-0659-4812-a1be-30ab00a8472c/R04%20-%20An%20Investigation%20into%20Ball-Turf%20Impact%20Characteristics%20_Master%20Copy_%20_5.pdf)). Weak fit target | 29.5 m/s, 36 deg, 1950 rpm | 28.5 m/s, 38.7 deg, 1936 rpm |
| Curve at spin axis 10 deg, 150 / 200 yd shots ([TrackMan](https://www.trackman.com/blog/golf/spin-axis)) | 11 / 15 yd | 11.8 / 17.7 yd |

**Lesson for tuning:** a fit to sea-level data alone matched carry equally well but gave almost no temperature effect and only 4-6% at 6,200 ft. The position of the drag crisis controls altitude behaviour. Keep the altitude rows in the unit tests.

## 3. Air and wind

### 3.1 Air density

`air()` in section 11 uses standard-atmosphere pressure by elevation, plus temperature and humidity. If live weather supplies station pressure, pass it in. Do not pass sea-level-corrected pressure.

Density (kg/m3) at 40% RH, and carry change against sea level at 77 F (derived):

| Elevation ft | Pressure hPa | 40 F | 60 F | 80 F | Driver / 6i / 9i at 60 F | at 80 F |
|---|---|---|---|---|---|---|
| 0 | 1013 | 1.270 | 1.219 | 1.171 | -1.1 / -0.8 / -0.6% | 0% |
| 5,300 (north entrance) | 834 | 1.045 | 1.003 | 0.962 | +5.3 / 5.7 / 4.9% | +5.8 / 5.9 / 4.8% |
| 6,200 ([Mammoth](https://www.nps.gov/yell/planyourvisit/seasons.htm)) | 806 | 1.010 | 0.969 | 0.930 | +6.1 / 6.6 / 5.6% | +6.5 / 6.5 / 5.3% |
| 6,700 | 791 | 0.991 | 0.951 | 0.913 | +6.5 / 7.0 / 6.0% | +6.8 / 6.9 / 5.5% |
| 7,350 | 772 | 0.967 | 0.928 | 0.890 | +7.0 / 7.5 / 6.3% | +7.2 / 7.2 / 5.8% |
| 7,800 ([Lake area, 7,782](https://www.nps.gov/yell/planyourvisit/seasons.htm)) | 758 | 0.950 | 0.912 | 0.875 | +7.3 / 7.8 / 6.6% | +7.5 / 7.5 / 5.9% |
| 8,400 | 741 | 0.929 | 0.891 | 0.855 | +7.7 / 8.2 / 6.8% | +7.8 / 7.7 / 6.1% |
| 10,240 (Mt Washburn) | 690 | 0.865 | 0.830 | 0.796 | +8.6 / 9.0 / 7.3% | +8.4 / 8.0 / 6.1% |

- Humidity barely matters: at 2,300 m and 25 C, going from 10% to 90% RH lowers density 1.3%.
- July averages: Mammoth 83/49 F, Yellowstone Lake 74/43 F, with frequent afternoon thunderstorms ([NPS](https://www.nps.gov/yell/planyourvisit/seasons.htm)). Default: 70 F, 35% RH, 5-10 mph wind (design).
- Cold balls are slower. Published total effect is 2.5 yd per 10 F at 155 mph ball speed ([golf.com](https://golf.com/instruction/weather-conditions-effect-golf-ball/)); my aero model gives 1.3-1.6 yd. Cover the rest with `ballSpeed *= 1 + 0.0004 * (T_F - 70)` (derived).

Per club at 7,350 ft, 70 F, 35% RH (rho 0.910):

| Club | Tour carry, sea level to 7,350 ft | Apex yd | Land deg | Mid-handicap carry |
|---|---|---|---|---|
| Driver | 272 to 292 (+7.1%) | 33 to 28 | 39 to 32 | 204 to 211 (+3.7%) |
| 3-wood | 246 to 265 (+7.5%) | 31 to 25 | 43 to 34 | 186 to 192 (+2.8%) |
| 5-iron | 193 to 207 (+6.8%) | 30 to 25 | 46 to 39 | 149 to 151 (+1.4%) |
| 7-iron | 169 to 181 (+7.1%) | 32 to 28 | 50 to 44 | 131 to 133 (+1.4%) |
| 9-iron | 148 to 157 (+6.1%) | 31 to 29 | 51 to 46 | 113 to 114 (+1.0%) |
| PW | 135 to 142 (+5.5%) | 32 to 29 | 53 to 48 | 101 to 102 (+0.4%) |
| SW | 109 to 112 (+2.9%) | 27 to 25 | 52 to 48 | 76 to 77 (+0.4%) |

Slow shots gain little because thin air also lowers Re and pushes them into the high-drag regime. Titleist says the same in direction: gains shrink for slower swings and shorter shots. The exact size for slow swings is not validated. PGA Tour players cite around 10% at altitude, and up to 15% for high-ball hitters ([PGA Tour](https://www.pgatour.com/article/news/latest/2024/08/21/altitude-adjustment-colorado-castle-pines-golf-club-elevation-challenge-bmw-championship)), so the model is on the conservative side.

**Course design:** multiply sea-level hole lengths by about 1.07 for tour-speed play. For a height change `dh`, the first-order adjustment is `dh / tan(landing angle)`. Aim previews must run the simulation, because a driver from a 30 m elevated tee gains about 39 yd.

### 3.2 Wind

Wind shown in the UI is the 10 m mean. Use the log profile with roughness length z0:

```
U(h) = U10 * ln((h + z0)/z0) / ln((10 + z0)/z0)      clamp h to 0..150 m above ground
```

| Terrain | z0 (m) |
|---|---|
| Snow, mud flat, no vegetation | 0.005 |
| Open grass | 0.03 |
| Bushes, many obstacles (use for sagebrush with scattered trees) | 0.5 |
| Forest | 1.0 |

Source: [roughness length table](https://en.wikipedia.org/wiki/Roughness_length). Factors for z0 = 0.03: 0.73 at 2 m, 1.00 at 10 m, 1.12 at 20 m, 1.19 at 30 m, 1.24 at 40 m.

Effect at 7,350 ft on tour driver / 6-iron / PW (calm 292 / 196 / 142 yd, sim):

| U10 | Headwind | Tailwind | Crosswind drift |
|---|---|---|---|
| 5 mph | 287 / 191 / 138 | 295 / 199 / 145 | 7 / 6 / 5 |
| 10 mph | 281 / 185 / 132 | 298 / 201 / 148 | 13 / 13 / 11 |
| 20 mph | 266 / 166 / 115 | 301 / 201 / 150 | 26 / 26 / 22 |

Wind costs a smaller share at altitude than at sea level (driver, 20 mph headwind: about -10% instead of -15%). The altitude figure uses the log profile, which is stronger aloft, so the like-for-like gap is a little larger. Three different drag-crisis widths gave the same result.

- **Gusts (design):** Ornstein-Uhlenbeck noise along and across the wind. `sigma_along = U10 / ln(10/z0)` (0.17 U10 on grass), `sigma_cross = 0.75 sigma_along`, correlation time 5 s. Seed it per shot so replays and stored shots match. Update: `g += -g dt/T + sigma sqrt(2 dt/T) N(0,1)`.
- **Tree shelter (design):** multiply wind by 0.35 below the local canopy top, blending to 1.0 at 1.5x canopy height, for 8 tree heights downwind. Canopies measurably change flight and landing spot at Augusta's 12th ([Yaghoobian & Mittal](https://link.springer.com/article/10.1007/s12283-017-0239-9)).

## 4. Club launch tables

Sea-level sim, 25 C. "Run" is bounce plus roll on level ground.

### 4.1 PGA Tour average

Launch data for driver to PW is from TrackMan (section 2.4). **GW, SW and LW rows are derived**: I found no published tour averages.

| Club | Ball mph | Launch | Spin | Carry yd | Apex yd | Land deg | Time s | Run fairway | Run green |
|---|---|---|---|---|---|---|---|---|---|
| Driver | 167 | 10.9 | 2686 | 272 | 33 | 39 | 6.9 | 23 | 18 |
| 3-wood | 158 | 9.2 | 3655 | 246 | 31 | 43 | 6.8 | 17 | 12 |
| 5-wood | 152 | 9.4 | 4350 | 231 | 32 | 46 | 6.8 | 13 | 8 |
| Hybrid | 146 | 10.2 | 4437 | 221 | 31 | 45 | 6.7 | 13 | 8 |
| 3-iron | 142 | 10.4 | 4630 | 213 | 30 | 45 | 6.5 | 13 | 8 |
| 4-iron | 137 | 11.0 | 4836 | 204 | 29 | 45 | 6.4 | 13 | 8 |
| 5-iron | 132 | 12.1 | 5361 | 193 | 30 | 46 | 6.3 | 11 | 5.5 |
| 6-iron | 127 | 14.1 | 6231 | 183 | 32 | 49 | 6.3 | 8 | 2.7 |
| 7-iron | 120 | 16.3 | 7097 | 169 | 32 | 50 | 6.2 | 6 | 1.5 |
| 8-iron | 115 | 18.1 | 7998 | 159 | 32 | 51 | 6.1 | 5 | 0.9 |
| 9-iron | 109 | 20.4 | 8647 | 148 | 31 | 51 | 5.9 | 4 | 0.6 |
| PW | 102 | 24.2 | 9304 | 135 | 32 | 53 | 5.8 | 3 | -0.3 |
| GW 50 | 95 | 26.2 | 9700 | 122 | 29 | 52 | 5.4 | 3 | -0.2 |
| SW 55 | 88 | 28.8 | 10200 | 109 | 27 | 52 | 5.1 | 3 | -0.6 |
| LW 60 | 77 | 32.0 | 10400 | 89 | 22 | 51 | 4.6 | 3 | -0.2 |

### 4.2 Scratch and mid-handicap

Driver ball speeds are sourced: scratch or better 161 mph, 5 hcp 147, 10 hcp 138, average golfer (14.5) 133, bogey 131 ([TrackMan](https://www.trackman.com/blog/ball-speed)). Matching club speeds are 110 / 101 / 95 / 94 / 92 mph ([TrackMan](https://www.trackman.com/blog/what-is-club-speed)). **All other launch values here are derived**, by scaling tour data and keeping carries consistent with published amateur distances ([Shot Scope via MyGolfSpy](https://mygolfspy.com/news-opinion/instruction/how-far-should-you-hit-each-iron-complete-iron-distance-chart-for-every-handicap/)).

| Club | Scratch: mph / launch / spin | Carry / apex / land | Mid (14): mph / launch / spin | Carry / apex / land |
|---|---|---|---|---|
| Driver | 161 / 11.3 / 2610 | 261 / 31 / 38 | 133 / 12.6 / 3200 | 204 / 25 / 38 |
| 3-wood | 152 / 9.6 / 3550 | 236 / 29 / 41 | 126 / 11.8 / 3900 | 186 / 22 / 38 |
| 5-wood | 147 / 9.8 / 4220 | 223 / 30 / 44 | 121 / 13.0 / 4500 | 176 / 23 / 41 |
| Hybrid | 141 / 10.6 / 4300 | 213 / 29 / 44 | 116 / 14.0 / 4600 | 167 / 23 / 41 |
| 4-iron | 131 / 11.4 / 4690 | 194 / 26 / 43 | 110 / 14.5 / 4700 | 155 / 21 / 40 |
| 5-iron | 126 / 12.5 / 5200 | 183 / 27 / 44 | 107 / 15.6 / 5000 | 149 / 21 / 41 |
| 6-iron | 121 / 14.5 / 6040 | 173 / 29 / 47 | 103 / 17.4 / 5500 | 141 / 22 / 43 |
| 7-iron | 115 / 16.7 / 6880 | 161 / 29 / 49 | 98 / 19.4 / 6200 | 131 / 22 / 45 |
| 8-iron | 110 / 18.5 / 7760 | 151 / 29 / 49 | 94 / 21.3 / 6900 | 123 / 22 / 46 |
| 9-iron | 104 / 20.8 / 8390 | 140 / 29 / 50 | 89 / 23.8 / 7500 | 113 / 22 / 47 |
| PW | 97 / 24.6 / 9020 | 126 / 29 / 51 | 83 / 26.6 / 7900 | 101 / 21 / 48 |
| GW 50 | 91 / 26.6 / 9410 | 115 / 27 / 51 | 77 / 28.8 / 8200 | 90 / 20 / 48 |
| SW 55 | 85 / 29.2 / 9890 | 104 / 25 / 52 | 70 / 31.5 / 8500 | 76 / 17 / 48 |
| LW 60 | 75 / 32.4 / 10090 | 85 / 21 / 51 | 61 / 34.5 / 8500 | 60 / 14 / 48 |

**Putter:** launch 2 deg, initial spin 0, ball speed `v0 = sqrt(2 a d)` with `a` from section 6. Maximum 6 m/s (design).

**Partial shots:** ball speed and spin both scale by `0.30 + 0.70 p^0.85`, where `p` is power. That gives about 55% carry at half power and 76% at 0.7. For exact yardages, build a carry-against-power lookup per club at the current air density and invert it.

## 5. Bounce

### 5.1 Model

Work in the local surface frame with normal `n`. `vn` is the impact speed into the surface, `vt` the tangential velocity.

```
e     = ei + (e0 - ei) exp(-vn/vs)
loss  = min(0.92, p * vn)                    turf ploughing: momentum lost without making topspin
vt1   = vt (1 - loss)        w1 = w (1 - q * loss)
slip  = vt1 - R (w1 x n)     J  = (1 + e) vn
dv    = -(2/7) slip             if |slip| <= 3.5 mu J    (ball grips and leaves rolling)
        -mu J slip/|slip|       otherwise                 (ball slides through impact)
v'    = vt1 + dv + e vn n    w' = w1 - (5/(2R)) (n x dv)
```

Stop bouncing when the rebound normal speed is below 0.35 m/s, then slide and roll (section 6). The grip and slide equations are the standard rigid-ball result ([Biber et al. 2023](https://link.springer.com/article/10.1007/s12283-023-00442-4)). The ploughing term is mine.

**Why not Penner 2002:** Penner bounces the ball off a surface tilted by an angle proportional to speed and impact angle. Biber et al. fitted it to over 1,000 bounces: on natural turf the error fell only from 35.0% (flat) to 21.3%, and most balls left the turf still sliding. In my fits it reproduced fairway drives but pulled wedges back about 2-3 yd where the R&A measured -0.8 to +2.4 yd. Penner's own constants (critical angle 15.4 deg; `e = 0.510 - 0.0375v + 0.000903v^2`) are from memory and **unverified**.

### 5.2 Calibration

Targets are the [R&A 2008 study](https://assets.randa.org/c42c7bf4-dca7-00ea-4f2e-373223f80f76/2887f275-0659-4812-a1be-30ab00a8472c/R04%20-%20An%20Investigation%20into%20Ball-Turf%20Impact%20Characteristics%20_Master%20Copy_%20_5.pdf) (values read off its charts by eye, roughly +/-5%) and [USGA tests at Philadelphia Cricket Club](https://assets.randa.org/c42c7bf4-dca7-00ea-4f2e-373223f80f76/7ee33210-e78b-41e1-8036-48855f7060d8/R10%20-%20Bounce%20and%20Roll%20Testing%20at%20Philadelphia%20Cricket%20Club.pdf). Run in yards:

| Landing | Surface | Measured | Sim |
|---|---|---|---|
| 30.5 m/s at 20 / 30 / 40 / 50 deg | fairway firm (17th) | 73 / 54 / 34 / 15 | 74 / 52 / 33 / 19 |
| same | fairway (18th) | 61 / 40 / 20 / 0-5 | 61 / 39 / 22 / 11 |
| 28.6 m/s, 36 deg, 2250 rpm (driver) | fairway | 26-31 | 27.5 |
| same | fairway soft | 5 | 6.6 |
| 25.3 m/s, 44 deg, 4550 rpm (5-iron) | green firm / medium / soft | 10-12.5 / 6-7.5 / 1 | 11.6 / 6.4 / 0.8 |
| 23.5 m/s, 51 deg, 9000 rpm (sand wedge) | green firm / medium / soft | 1.1-2.4 / -0.8 to 0.2 / -0.7 | 1.0 / -0.5 / -0.7 |

Other anchors: average bounce and roll was 30.1 +/- 3.5 yd at 19 PGA Tour venues in 2007 and 17.8 +/- 13.3 yd in USGA tests; 0.15-0.2 in of irrigation removed 7.7 yd ([USGA](https://assets.randa.org/c42c7bf4-dca7-00ea-4f2e-373223f80f76/cdd48ad2-2ed1-4e67-ad53-1a6522110779/R03%20-%20Agronomic%20Impacts%20on%20Bounce%20and%20Roll%20Distance.pdf)). Use that for rain: move fairway parameters toward "soft" as soil moisture rises.

### 5.3 Surface parameters

The six turf rows from green firm to fairway soft are calibrated. **Every other row is a design value** set to give plausible run. I found no measurements for them.

| Surface | p | e0 | vs | ei | mu | q | mu_r | Run yd: driver / 7i / SW |
|---|---|---|---|---|---|---|---|---|
| Green firm | 0.032 | 0.49 | 13 | 0.145 | 0.21 | 0.3 | 0.56/stimp | 27 / 3.6 / 0.9 |
| Green medium | 0.036 | 0.46 | 11.7 | 0.12 | 0.20 | 0.3 | 0.56/stimp | 18 / 1.5 / -0.6 |
| Green soft | 0.050 | 0.50 | 7.5 | 0.09 | 0.35 | 0.8 | 0.56/stimp | 2.5 / 0.1 / -0.5 |
| Fairway firm | 0.0245 | 0.67 | 15.8 | 0.17 | 0.20 | 0.3 | 0.095 | 33 / 10 / 4.4 |
| Fairway | 0.029 | 0.61 | 15 | 0.18 | 0.19 | 0.3 | 0.11 | 23 / 5.9 / 2.7 |
| Fairway soft | 0.045 | 0.53 | 11 | 0.15 | 0.40 | 0.6 | 0.14 | 4.9 / 0.3 / -1.5 |
| Rough 2-3 in | 0.036 | 0.45 | 10 | 0.13 | 0.35 | 0.6 | 0.30 | 7.8 / 1.8 / -0.1 |
| Deep rough | 0.045 | 0.35 | 7 | 0.08 | 0.45 | 0.8 | 0.70 | 1.9 / 0.5 / 0 |
| Dry meadow | 0.033 | 0.52 | 13 | 0.16 | 0.35 | 0.5 | 0.24 | 12 / 3.0 / -0.1 |
| Sagebrush gravel | 0.036 | 0.50 | 14 | 0.18 | 0.45 | 0.5 | 0.30 | 9.7 / 2.2 / -0.7 |
| Sand | 0.050 | 0.15 | 5 | 0.02 | 0.55 | 1.0 | 0.50 | 0.5 / 0.2 / 0.1 |
| Sinter crust | 0.012 | 0.70 | 25 | 0.30 | 0.35 | 0.1 | 0.07 | 74 / 27 / 9 |
| Rock | 0 | 0.80 | 60 | 0.45 | 0.35 | 0 | 0.10 | 117 / 62 / 34 |
| Boardwalk | 0.004 | 0.62 | 40 | 0.30 | 0.40 | 0 | 0.06 | 115 / 42 / 17 |
| Road | 0 | 0.78 | 60 | 0.45 | 0.40 | 0 | 0.03 | 186 / 84 / 41 |
| Mud | 0.055 | 0.08 | 3 | 0 | 0.70 | 1.0 | 0.90 | 0.1 / 0 / 0 |
| Snow, firm | 0.042 | 0.30 | 6 | 0.05 | 0.25 | 0.8 | 0.15 | 5 / 0.8 / 0.1 |
| Snow, fresh | 0.055 | 0.04 | 3 | 0 | 0.50 | 1.0 | 0.90 | 0.1 / 0 / 0 |

Hard-surface runs assume endless flat ground. On real terrain, tilt `n` by random noise per bounce: rock 12 deg, sagebrush 8 deg, boardwalk 3 deg, rough 4 deg, fairway 1.5 deg, green 0.7 deg (1 sigma, design).

Plugging (design): in sand, if `vn > 14 m/s` and impact is steeper than 45 deg, 25% chance of a plugged lie. In fresh snow or mud, plug when `vn > 8 m/s`.

Treat thermal features and crust as out of bounds for play: a ball landing there is lost, and the golfer never walks onto it. The bounce values only serve the visual.

## 6. Roll, putting and the hole

### 6.1 Roll

A Stimpmeter releases the ball at 1.83 m/s ([US7563171](https://patents.google.com/patent/US7563171B2/en)). So `mu_r = v0^2 / (2 g d)` (derived):

| Stimp ft | 8 | 9 | 10 | 11 | 12 | 13 |
|---|---|---|---|---|---|---|
| mu_r = 0.56/stimp | 0.070 | 0.062 | 0.056 | 0.051 | 0.047 | 0.043 |
| Deceleration m/s2 | 0.69 | 0.61 | 0.55 | 0.50 | 0.46 | 0.42 |

- Rolling: `a = -mu_r g v_hat - (5/7) g grad(h)`. The 5/7 is the rolling inertia of a solid sphere.
- Sliding (after a landing or a putt strike): friction 0.35 g against slip, full gravity on the slope. A putt hit with no spin starts rolling at 5/7 of its initial speed.
- A ball stays put when slope < 1.4 mu_r: 9.8% at stimp 8, 7.8% at stimp 10, 6.5% at stimp 12. Hole surrounds should stay under 3-4%.
- **Terrain warning:** 1 m lidar has centimetre-level noise and no real putting surface. Do not putt on the raw DEM. Author each green as a smooth spline or low-pass patch blended into the DEM over 5-10 m, stored at 0.25 m or finer, with bicubic normals.

Break for a 3 m putt rolling 0.45 m past the hole (aim offset at the hole, sim):

| Stimp | 1% | 2% | 3% | 4% cross slope |
|---|---|---|---|---|
| 8 | 11 cm | 22 cm | 33 cm | 44 cm |
| 10 | 13 cm | 27 cm | 42 cm | 57 cm |
| 12 | 16 cm | 33 cm | 51 cm | 71 cm |

Start speed for the same putt at stimp 10: 1.36 m/s down 4%, 1.68 down 2%, 1.95 flat, 2.18 up 2%, 2.39 up 4%.

### 6.2 Hole capture

Hole radius 0.054 m. The ball drops if `v < v_max(off)`, with `v_max(off) = 1.63 (1 - (off/0.054)^2)` m/s.

| Offset from centre | 0 | 1 cm | 2 cm | 3 cm | 4 cm | 5 cm |
|---|---|---|---|---|---|---|
| v_max m/s | 1.63 | 1.57 | 1.41 | 1.13 | 0.74 | 0.23 |

- The formula and the 1.63 constant are attributed to Holmes 1991 from memory: **unverified**. Two sources support it. One quotes Holmes at about 1.6 m/s ([Korean study](https://koreascience.kr/article/JAKO201708160567431.pdf)). Another says a 0.65 m/s entry shrinks the hole about 25% ([Hurrion](https://www.paulhurrion.com/tuition/an-investigation-into-golf-ball-speed-at-hole-entry/)); the formula gives 22%.
- Below 1.31 m/s a centred ball falls in without touching the back lip ([Penner summary](https://discourse.mc-stan.org/uploads/short-url/tfw6u1hU6Xm0usC2I5QUJkulPCl.html)).
- Lip-outs (design): if `off < 0.054` and speed is between 1.0x and 1.35x `v_max`, turn the velocity toward the hole by `60 deg * off/0.054` and keep 70% of the speed. Otherwise the ball passes over and loses 10%.

### 6.3 Putting difficulty calibration

Monte Carlo, stimp 10, flat, 7% distance error, aimed 0.45 m past. PGA data: [2010 baseline](https://thesandtrap.com/t/51757/pga-tour-putts-gained-make-percentage-stats).

| Make % at (ft) | 3 | 5 | 8 | 10 | 15 | 20 | 30 |
|---|---|---|---|---|---|---|---|
| PGA Tour | 95 | 75 | 49 | 38 | 22 | 14 | 7 |
| Sim, direction sigma 1.2 deg | 97 | 81 | 59 | 48 | 30 | 21 | 12 |
| Sim, 1.4 deg | 94 | 73 | 50 | 41 | 26 | 20 | 11 |
| Sim, 2.0 deg | 80 | 57 | 38 | 31 | 18 | 13 | 7 |
| Sim, 3.0 deg | 62 | 41 | 25 | 20 | 13 | 9 | 5 |

1.4 deg reproduces tour putting, and 2.4 deg gives a 90-golfer's 50% at 5 ft ([Broadie 2012](https://business.columbia.edu/sites/default/files-efs/pubfiles/4996/assessing_golfer_performance.full.pdf)). Use these for AI opponents. Long putts drop slightly too often because green-reading error is not modelled; add 5% of the break as aim error for AI.

## 7. Lies and stance

Multipliers on the launch (ball speed, launch angle offset, spin). Example is a tour 7-iron, base carry 169 yd.

| Lie | Speed | Launch | Spin | Carry yd | Land deg | Extra face error |
|---|---|---|---|---|---|---|
| Tee, fairway, fringe | 1.00 | 0 | 1.00 | 169 | 50 | x1.0 |
| First cut | 0.99 | +0.3 | 0.90 | 168 | 50 | x1.05 |
| Flier (grass between, down grain) | 0.96 | +1.5 | 0.55 | 168 | 46 | x1.2 |
| Rough 2-3 in | 0.90 | +0.5 | 0.70 | 151 | 44 | x1.4 |
| Deep rough | 0.72 | +1.0 | 0.40 | 106 | 31 | x1.8 |
| Bare dirt, dry meadow | 0.97 | -1.5 | 1.05 | 163 | 47 | x1.2 |
| Gravel, sagebrush gap | 0.93 | -1.5 | 0.90 | 156 | 44 | x1.4 |
| Fairway sand | 0.93 | -0.5 | 0.85 | 156 | 45 | x1.3 |
| Plugged sand | 0.55 | -3 | 0.45 | 53 | 19 | x2.0 |
| Road, rock, boardwalk | 1.00 | -3.5 | 1.10 | 169 | 46 | x1.3 |
| Pine needles | 0.94 | +0.5 | 0.75 | 160 | 46 | x1.3 |
| Mud | 0.80 | +1 | 0.55 | 128 | 37 | x1.6 |
| Snow | 0.88 | +1 | 0.60 | 148 | 42 | x1.4 |

These are usual values. Outside the fairway the strike draws speed and spin from a range around them, by the seed of the stroke (`LIES` and `drawLie()` in `src/physics/lie.ts`; [ADR 0086](../adr/ADR/0086.md)):

| Lie | Speed | Spin |
|---|---|---|
| Tee, fairway, fringe, green | exact | exact |
| First cut | ±1.5% | ±5% |
| Flier | ±1%, and one in three jumps 3 to 5.7% | ±12% |
| Rough, sitting up / sitting down | ±4% / ±8% | ±12% / ±20% |
| Meadow, thin / sitting up / deep | ±3% / ±5% / ±12% | ±8% / ±15% / ±25% |
| Between bushes / against a bush | ±4% / ±12% | ±10% / ±25% |
| Pine needles / among twigs | ±5% / ±10% | ±15% / ±20% |
| Sand / plugged | ±5% / ±12% | ±15% / ±20% |
| Road, rock, boardwalk | ±2% | ±5% |

Casual plays without the range, Standard with 70% of it, Pro and Sim with all of it. The lie alone gives a 7-iron this standard deviation in distance: first cut 2 yd, sitting up 6, sitting down 12, deep meadow 16, flier 6 with a tail of up to 18. With the scatter of a practised hand on top, a ball sitting down spreads more than twice as far as one on the fairway on Sim. All of it is design: the sources give how much slower a ball leaves the rough, not how much that varies.

Sources behind the anchored rows; the rest are design values:

- Flier: ball speed 115 against 121 mph, less than half the 7,200 rpm spin, same carry ([GolfWRX](https://www.golfwrx.com/277599/hitting-shots-from-the-rough-at-tpc-scottsdale/)). Sim: 170.5 yd clean, 169.6 yd flier.
- Thick, into the grain: 87 yd carry at 1,300 rpm (same article).
- Cart path wedge: launch about 25% lower, slightly faster, more spin ([GolfWRX](https://golfwrx.com/242029/what-happens-when-you-hit-a-shot-off-the-cart-path/)).
- Flier chance in rough (design): 25% for 7-iron to PW in dry 1-3 in grass, 0% when wet or deep. Show the lie before the shot, for example "sitting up" or "grass behind".

**Slopes** (`up` and `side` in degrees, from a 1.5 m plane fit under the stance):

```
launch    += 0.9 * up
speed     *= 1 - 0.004 * |up|
faceDeg   += -side * tan(loft)            side > 0 = ball above the feet (right-handed: goes left)
error     *= 1 + 0.03 * (|up| + |side|)
block the shot when |up| > 25 or |side| > 20
```

The `tan(loft)` term is geometry. The rest is design, checked against a measured downhill 6-iron ([GolfWRX](https://golfwrx.com/?p=290455)): launch 14.2 to 8.3 deg cut carry 164 to 150 yd and landing angle 43 to 32 deg. The sim gives 167 to 157 yd and 45 to 31 deg.

## 8. Mishits, dispersion and scoring

### 8.1 Face and path to flight

Angles are relative to the target line, positive to the right.

```
az        = wf * face + (1 - wf) * path                    wf = 0.85 woods, 0.75 irons
dynLoft   = (launch - (1 - wf) * attack) / wf
spinLoft  = dynLoft - attack
axis      = atan( k * (face - path) / spinLoft )           k = 1.15 woods, 1.0 irons
```

The 85/75% split is from [GolfWRX](https://www.golfwrx.com/251459/use-the-new-ball-flight-laws-to-understand-your-tendencies/). Curve checked against [TrackMan](https://www.trackman.com/blog/golf/face-to-path):

| Face-to-path | Driver, TrackMan / sim | 6-iron, TrackMan / sim |
|---|---|---|
| 2 deg | 19 / 18.7 yd | 8 / 7.8 yd |
| 5 deg | 44 / 41.2 yd | 20 / 19.1 yd |

Rule of thumb for the finishing angle: driver `2.85 face - 1.85 path`; 6-iron `2.0 face - 1.0 path`.

### 8.2 Random dispersion (AI golfers, and ghost ellipses in the aim view)

Draw face, path and speed. Speed loss is `z = |N(0,1)|`, `speed *= 1 - 0.8 z sigma_v * (3 if bad else 1)`, which gives the short-side skew seen in real data.

| Skill | sigma face | sigma path | sigma speed | P(bad) | Driver angle sigma, sim | Broadie target | Driver carry p10-p90 yd |
|---|---|---|---|---|---|---|---|
| Tour | 1.20 | 1.25 | 1.5% | 5% | 4.0 deg | 4.0 | 262-272 |
| Scratch | 1.40 | 1.50 | 2.2% | 8% | 4.6 | 4.0-5.4 | 244-259 |
| Mid (14) | 2.50 | 2.70 | 4.0% | 18% | 6.1 | 6.4 | 166-200 |
| High (25+) | 3.50 | 3.90 | 6.0% | 28% | 7.2 | 8.1 | 116-175 |

Targets are the tee-shot angle spreads for score groups 64-79, 70-83, 84-97 and 97-120 in [Broadie 2008](https://business.columbia.edu/sites/default/files-efs/pubfiles/2851/broadie_wscg_v_200802.pdf). The skill labels only roughly match those groups. Draw the ellipse from 200 simulated shots, not from a formula, because it bends with wind and slope. The good/bad mixture follows [Broadie & Ko 2009](https://business.columbia.edu/sites/default/files-efs/pubfiles/4703/wsc_golf_broadie_ko.pdf).

### 8.3 Strokes gained

`SG = J(start) - J(end) - 1`, with J from Table B.1 of [Broadie 2012](https://business.columbia.edu/sites/default/files-efs/pubfiles/4996/assessing_golfer_performance.full.pdf). Interpolate linearly.

| Yards | Tee | Fairway | Rough | Sand | Recovery |
|---|---|---|---|---|---|
| 10 | - | 2.18 | 2.34 | 2.43 | 3.45 |
| 20 | - | 2.40 | 2.59 | 2.53 | 3.51 |
| 30 | - | 2.52 | 2.70 | 2.66 | 3.57 |
| 40 | - | 2.60 | 2.78 | 2.82 | 3.71 |
| 60 | - | 2.70 | 2.91 | 3.15 | 3.83 |
| 80 | - | 2.75 | 2.96 | 3.24 | 3.84 |
| 100 | 2.92 | 2.80 | 3.02 | 3.23 | 3.80 |
| 120 | 2.99 | 2.85 | 3.08 | 3.21 | 3.78 |
| 140 | 2.97 | 2.91 | 3.15 | 3.22 | 3.80 |
| 160 | 2.99 | 2.98 | 3.23 | 3.28 | 3.81 |
| 180 | 3.05 | 3.08 | 3.31 | 3.40 | 3.82 |
| 200 | 3.12 | 3.19 | 3.42 | 3.55 | 3.87 |
| 240 | 3.25 | 3.45 | 3.64 | 3.84 | 3.97 |
| 280 | 3.65 | 3.69 | 3.83 | 4.00 | 4.10 |
| 320 | 3.79 | 3.84 | 3.95 | 4.12 | 4.31 |
| 360 | 3.92 | 3.95 | 4.11 | 4.41 | 4.56 |
| 400 | 3.99 | 4.11 | 4.30 | 4.69 | 4.75 |
| 440 | 4.08 | 4.27 | 4.49 | 4.97 | 4.94 |
| 480 | 4.28 | 4.42 | 4.68 | 5.25 | 5.13 |
| 520 | 4.54 | 4.58 | 4.87 | 5.54 | 5.32 |
| 560 | 4.74 | 4.74 | 5.06 | 5.82 | 5.51 |
| 600 | 4.82 | 4.89 | 5.25 | 6.10 | 5.70 |

Expected putts (tour, [source](https://thesandtrap.com/t/51757/pga-tour-putts-gained-make-percentage-stats)):

| ft | 1 | 2 | 3 | 4 | 5 | 6 | 8 | 10 | 15 | 20 | 30 | 40 | 50 | 60 | 75 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Putts | 1.00 | 1.01 | 1.05 | 1.15 | 1.26 | 1.36 | 1.52 | 1.63 | 1.79 | 1.88 | 1.98 | 2.06 | 2.14 | 2.22 | 2.32 |

- Tee shots, linear form: tour `2.38 + 0.0041 d`, 90-golfer `2.79 + 0.0066 d` (same Broadie paper). Offer the second as a "vs. weekend golfer" view.
- Before lookup, divide the distance by the local carry ratio (1.07 at 7,350 ft), or altitude inflates everyone's score.
- Lie mapping (design): meadow, first cut and snow use rough; sand uses sand; forest, sagebrush, rock and mud use recovery.

### 8.4 Trees

No published ball-through-foliage model was found, so this is all design.

- **Trunk:** swept sphere against a tapered cylinder, radius from the model. Restitution 0.40, tangential speed x0.7, random normal tilt 10 deg.
- **Canopy:** a cone (conifer) or ellipsoid (aspen) per tree. Chance of contact along a path of length `s` inside it: `1 - exp(-kappa s)`.

| Canopy | kappa per m | Hit chance across 3 m |
|---|---|---|
| Lodgepole pine | 0.12 | 30% |
| Whitebark or limber pine | 0.20 | 45% |
| Aspen, in leaf / bare | 0.18 / 0.07 | 42% / 19% |
| Engelmann spruce, subalpine fir | 0.35 | 65% |
| Burned snag | 0.04 | 11% |

- **On contact:** 75% light (speed x U(0.6, 0.9), deflect up to 12 deg, spin x0.7) and 25% branch (speed x U(0.15, 0.5), scatter up to 60 deg, spin x0.3).
- Draw the random numbers from the shot seed, so the aim preview shows a probability and the stored shot replays exactly. Tint the preview arc where cumulative hit chance passes 20%.

### 8.5 Off the middle, fat, thin, and out of the sand

All design values, chosen so that each miss looks like the real one. The code is `strikeOf()` in `src/physics/swing.ts` and `launchFor()` in `src/physics/launch.ts` ([ADR 0085](../adr/ADR/0085.md)).

**Height of the strike**, `low` from 1 (as fat as it gets) to -1 (as thin as it gets):

```
low    = clamp(tempo beyond the good window / 0.5 + err * slows, -1, 1)
speed *= 1 - 0.35 * low        low > 0, fat
speed *= 1 - 0.08 * |low|      low < 0, thin
launch -= 5 * |low|,  spin *= 1 - 0.30 * |low|        thin only
```

`slows` is read from the flick between the top and the ring, by the pace in each quarter of the way. It is above 0 when the last quarter has less than 75% of the pace half-way, and 1 at 25%. It is below 0 when the first 30% of the way goes more than 1.2 times as fast as the average, and -1 at 1.7 times. A flick that gathers speed or holds it gives 0.

| | Driver: carry and roll | 7-iron: carry and roll |
|---|---|---|
| Middle, in time | 291 yd | 181 yd |
| `low` 0.3 | 244 yd | 152 yd |
| `low` 1 | 130 yd | |
| `low` -1 | 306 yd (182 in the air) | 186 yd (150 in the air) |

A thin iron runs on over dry ground as far as a clean one flies. It holds no green.

**Across the face.** A crossing more than 5% of `L` beside the ring meets the ball `250 mm * err` farther out for each pull length beyond that, 25 mm at most. Speed falls by the share in the table at the edge. The face also turns about the ball and gives it side spin back towards the line, as with a real wood.

| | Gear effect | Speed lost at the edge |
|---|---|---|
| Driver | 0.90 | 7% |
| 3-wood / 5-wood | 0.60 / 0.50 | 9% |
| 4-hybrid | 0.25 | 11% |
| Irons and wedges | none | 15% |

On Sim a driver crossed 10% to the right finishes 31 yd right. Without gear effect it would be 55. A 7-iron struck the same way loses 10 yd.

**Splash.** Where the club goes in, multipliers on the shot of 9.4:

| | Speed | Launch | Spin | Face error | Full splash with a sand wedge |
|---|---|---|---|---|---|
| Well behind | 0.84 | -3 | 0.45 | x0.8 | 11 yd in the air, 14 on the ground |
| Behind | 1 | 0 | 1 | x1 | 15 and 10 |
| Close | 1.12 | -1 | 2.1 | x1.25 | 19 and 6 |

Close to the ball there is hardly any sand to spare. A strike thinner than 0.12 begins to blade it, and at 0.37 it leaves at twice the speed and 24 degrees lower. From behind, that takes 0.4, from well behind 0.7. A fat strike costs 30% more when it is close and 20% less when it is far.

## 9. Swing controls

### 9.1 What existing games do

| Scheme | Used by | Strength | Weakness for us |
|---|---|---|---|
| Analog stick back and through | [EA Sports PGA Tour](https://www.ea.com/games/ea-sports-pga-tour/pga-tour/news/ea-sports-pga-tour-gameplay-deep-dive), [PGA TOUR 2K25](https://pgatour.2k.com/2k25/up-your-game/how-to-swing/) | Feels like a swing. Backswing sets power, through-swing sets tempo and path. 2K asks for a through-swing 3x faster than the backswing and also accepts mouse drag | A gesture on glass has no spring centre |
| Pull back, release on a sweeping needle | [Golf Clash](https://www.pocketgamer.com/articles/082981/golf-clash-tips-to-help-you-hit-good-clean-shots) | One thumb, portrait, easy to learn | Reaction test, not a swing. Overpull shakes the screen and speeds the needle |
| 3-click meter | [EA update](https://realsport101.com/article/ea-sports-pga-tour-3-click-swing-how-to-explained-settings-controls), [2K25](https://pgatour.2k.com/2k25/up-your-game/how-to-swing/), Everybody's Golf (from memory, unverified) | Works with one button | Depends on smooth frames: WGT players complained of a ["jumpy meter"](https://en.wikipedia.org/wiki/World_Golf_Tour) |

Frame hitches are likely here (streamed terrain on phones). Section 9.2 scores input timestamps rather than what was on screen, so a dropped frame does not cost the player a shot. That is the main reason to prefer it.

### 9.2 Primary scheme: pull and flick

| Step | Player does | Game does |
|---|---|---|
| 1. Aim | Drag on the upper part of the screen; tap the map to set a target | Moves the aim point and redraws the preview arc and landing ellipse |
| 2. Address | Thumb down in the swing zone (lower 45% of the screen) | That point becomes the ball anchor. A ring appears |
| 3. Backswing | Pull down | Golfer's backswing follows the thumb. A gauge shows power and a target tick |
| 4. Top | Reverse direction | Power locks at the farthest point. Pausing here is free |
| 5. Downswing | Flick up through the anchor | Ball leaves the instant the thumb crosses the anchor line |

**Exact mappings** (`L` = full pull length, `err` = difficulty multiplier):

| Output | Formula |
|---|---|
| `L` portrait | `clamp(0.26 * viewportHeight, 150, 230)` CSS px (219 px on 390x844) |
| `L` landscape / mouse | `clamp(0.32 * viewportHeight, 110, 180)` / 220 px |
| Room for it | `L` is the same from every start. One lower than `viewportHeight - 16 - 1.08 * L` is refused, and a ring shows where to begin |
| Power | `pull / L`, 0 to 1.08. Snaps within `powerSnap` to the figure that the player pulls to: the tick on Casual, the distance as it plays on Standard |
| Overswing | above 1.00 a driver gains up to 3% ball speed at 1.08 (291 yd becomes 303). The tempo windows shrink by up to a third and the face error grows by up to half |
| Reference downswing | `clamp(backswing ms / 3, 160, 320)` |
| Tempo error | `ln(downswing ms / reference)`. Negative is quick, positive is slow |
| Path | `0.40 * flick angle from vertical`, clamped to 7 deg, times `err` |
| Face | `0.45 * path + err * clamp(38 * (crossing offset / L) + 4 * tempo beyond the perfect window, -8, 8)` |
| Ball speed | x strike quality: -10% per unit of tempo error past perfect, and what a fat, thin or off-centre strike costs (8.5), floor 0.60 |
| Cancel | pull shorter than 12% of L, release without a flick, or a second finger |

Effects: a diagonal flick through the ball gives a controlled draw or fade that starts one side and returns. Missing the anchor sideways opens or closes the face and is the real miss. A quick swing pulls and strikes thin, a slow one pushes and strikes fat (right-handed; mirrored for left).

| Difficulty | err | Perfect tempo | Good tempo | Power snap | Driver angle spread* |
|---|---|---|---|---|---|
| Casual | 0.30 | +/-0.25 (162-267 ms on a 208 ms reference) | +/-0.50 | 5% | 0.8 deg |
| Standard (default) | 0.60 | +/-0.15 (179-242 ms) | +/-0.32 | 1% | 1.7 deg |
| Pro | 0.80 | +/-0.12 (184-235 ms) | +/-0.28 | off | 2.3 deg |
| Sim | 1.00 | +/-0.08 (192-225 ms) | +/-0.20 | off | 2.9 deg (tour is 4.0) |

*Monte Carlo with an **assumed** thumb scatter: 4 deg flick angle, 3% of L crossing offset, 14% tempo. Not measured on people. Record real traces in the first playtest and retune `err`. Results were the same at 60 Hz and 120 Hz sampling.

The 3:1 reference follows real swings: about 0.87 s back and 0.23 s down for men's drivers, with tour ratios from 2.7 to 5.1 ([MyGolfSpy](https://mygolfspy.com/news-opinion/the-ideal-tempo-is-3-to-1-myth-or-fact-heres-what-tour-players-do/)).

**Input rules**

- One Pointer Events path for touch, pen and mouse. Set `touch-action: none` on the canvas ([MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action)) and call `setPointerCapture`.
- Time everything with `event.timeStamp`, not frame time. Use `getCoalescedEvents()` when it exists; iOS Safari has it from 18.2 ([caniuse](https://caniuse.com/mdn-api_pointerevent_getcoalescedevents)).
- Ignore touches that start within 24 px of the left or right edge, or inside `env(safe-area-inset-bottom)`, to avoid system gestures (design; test on devices).
- iOS Safari has no `navigator.vibrate` ([MDN data](https://raw.githubusercontent.com/mdn/browser-compat-data/main/api/Navigator.json)). The mark, the full swing, the top and the strike are heard everywhere and felt on Android. A clean strike is one short knock, a fat one long and dull, a thin one three stings, one off the rim two uneven knocks (`src/game/feel.ts`).
- The club follows the thumb down from the top, so that both meet the ball in the same picture.

**One-handed layout.** About 49% of people hold a phone one-handed ([Hoober, via Smashing](https://smashingmagazine.com/2016/09/the-thumb-zone-designing-for-mobile-users)).

- Portrait: swing zone at the bottom centre, club and shot-type buttons just above it on the thumb side, read-only information at the top. Offer a left/right hand switch that mirrors the buttons.
- Landscape: swing zone is the right 40% of the screen (left when mirrored); clubs under the other thumb.
- Desktop: drag with the mouse. Wheel or Q/E changes club, A/D or arrows aim, W/S moves the target, Space runs the meter, G toggles the grid, F free camera, R replay, M map.

### 9.3 Accessibility: 3-tap meter

Tap to start, tap to set power, tap to strike. Works with touch, mouse, Space or a switch.

| Setting | Default | Range |
|---|---|---|
| Rise to 100% power | 1000 ms (then 200 ms to 108%) | 600-2500 ms |
| Fall to the impact mark | 700 ms | 450-1800 ms |
| Perfect strike | +/-35 ms | +/-20 to +/-150 ms |
| Good strike | +/-80 ms | +/-50 to +/-300 ms |

- Face error is `err * 6 deg * (late ms / 80)`, clamped to 8 deg. Path comes from the shape setting.
- Drive the meter by clock time, and score the tap's `timeStamp` against it.
- Past the good window an early tap strikes thin and a late one fat, all the way at 300 ms.
- **One-tap mode:** tap once and the swing is made at the distance that the player is told, by an ordinary thumb: 1.8 times the scatter of a practised one, and 8% more. It misses to the side at least as far as a usual flick, on every level.
- Also ship: colour-blind-safe zones with shape cues, captions for strike quality, reduced camera motion, full key remapping, and a larger swing zone.

### 9.4 Shot types and shaping

| Shot | Speed | Launch | Spin | Clubs |
|---|---|---|---|---|
| Full | 1.00 | 0 | 1.00 | all |
| Knock-down | 0.90 | -4 | 0.85 | 3i-PW |
| Stinger | 0.93 | -5 | 0.90 | 3w-4i |
| Pitch | 0.65 max | +2 | 0.90 | PW-LW |
| Chip | 0.35 max | -10 | 0.50 | 7i-LW |
| Flop | 0.62 max | +14 | 0.95 | SW-LW, good lie only |
| Bunker splash | 0.55 max | +8 | 0.60 | GW-LW |

All design values. Shape control: a 5-step dial from draw to fade sets path to +/-2 or +/-4 deg and face to half of that, and rotates the aim so the preview still finishes on target. A height control adds +/-2.5 deg launch and +/-10% spin. Hard rule: the preview uses the same `simulate()` as the shot, minus gusts and player error.

### 9.5 Putting

- Same gesture. Full pull equals 1.25x the current range (3, 6, 12, 25 or 40 m, picked automatically). Roll distance is **linear** in pull length, not speed.
- Tempo is ignored. Direction error is `err_p * (crossing offset / L)` degrees, with `err_p` 15 / 30 / 35 / 45 for Casual / Standard / Pro / Sim. With the assumed 3% scatter, Sim gives 1.35 deg, which is tour level.
- Show the plays-like length: `d * (mu_r + (5/7) slope) / mu_r`, slope positive uphill. A flat 5 m putt up 2% at stimp 10 plays 6.3 m.
- **Grid:** 0.5 m cells for 8 m around the line. Colour runs blue (below the ball) to orange (above). Beads move downhill at `0.15 m/s per 1% slope`, and none move on flat ground. 2K25 uses moving lines the same way.
- **Read levels:** Casual draws the full line. Standard draws the grid, and the caddie says to which side it breaks. Pro draws the grid for six seconds, and again after a walk. Sim draws nothing until the player has walked the green.
- On Casual, multiply `v_max` by 1.15. Keep the visible hole size honest.

### 9.6 Camera

All design values.

| Phase | Behaviour |
|---|---|
| Address | 2.6 m behind, 1.5 m up, 0.5 m to the side, 50 deg vertical FOV (62 in portrait). Ball at 30% from the bottom, clear of the thumb |
| Backswing | Push in 4%. No shake: it disturbs the gesture |
| Impact | Cut nothing for 0.35 s. FOV +3 deg for a well-struck driver |
| Flight | Follow at 12-18 m behind and 4 m above the ball, critically damped (time constant 0.35 s). Keep ball and landing point in frame |
| From 0.8 s before landing | Move to a view near the landing point, 6 m up, looking back or along the line. Hold through the roll |
| Putting | 1.8 m behind, 0.9 m up. When the ball is within 1 m, ease to 1.2 m from the hole |
| Approach within 2 m of the hole | Time scale 0.6 until it stops |

Never let the camera go below terrain + 0.5 m or inside a canopy. Draw a tracer in flight: the ball is under 2 px beyond about 40 m on a phone. A tap skips to the result after impact. With "reduce motion" on, use a fixed tee camera and cuts.

### 9.7 Difficulty

- Ship Standard as default. After three holes, offer (never force) a change if mean strike quality is under 0.85 or over 0.98.
- What is shown before a stroke is split into seven rows: flight, landing ring, power mark, gauge, distance, lie and green. The level fills them in, and the player can set each by hand. The table is in [ADR 0084](../adr/ADR/0084.md).
- Give first-time players a bay with three balls: full pull, half pull, then a deliberate draw.

## 10. Data to store per shot

Store inputs and seed, not trajectories. Replays then rebuild exactly:

`seed, club, shotType, surface, lie{type, up, side}, start{x,y,z}, target, swing{power, tempo, pathDeg, faceDeg}, launch{speed, launchDeg, azDeg, spin, axisDeg}, air{elev, tempC, rh, U10, dirDeg}, result{carry, total, apex, landDeg, end{x,y,z}, endSurface, holed}, sg, modelVersion`

These map to a graph shot: `(:Player)-[:HIT]->(:Shot)-[:WITH]->(:Club)`, `(:Shot)-[:FROM|ENDED_ON]->(:Surface)` and `(:Shot)-[:NEXT]->(:Shot)`. The labels are a suggestion; the Relate research owns the schema. `modelVersion` matters, because retuning any constant changes old replays.

## 11. Reference code (tested)

Both files ran in Node 22 with type stripping. Results from the TypeScript: driver 272.2 yd carry, 33.2 yd apex, 39.5 deg, 22.9 yd run; 6-iron 182.6 yd; PW 134.7 yd; driver at 7,350 ft 291.7 yd; Stimp-10 surface rolls 9.99 ft; 2% break at 3 m is 27 cm. Use these as unit tests, with a 1% tolerance.

### 11.1 `ball.ts`

```ts
// SI units. Any right-handed frame; `up` is +Y. Vectors are plain [x,y,z] tuples (no allocation tuning here).
export type V3 = [number, number, number];
export const M = 0.04593, R = 0.02135, G = 9.80665;
const KF = 0.5 * Math.PI * R * R / M;                       // a = KF*rho*v^2*C
export const add = (a: V3, b: V3, k = 1): V3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];

export interface Air { rho: number; mu: number }
export function air(elevM: number, tempC: number, rh = 0.4, pStation?: number): Air {
  const p = pStation ?? 101325 * Math.pow(1 - 2.25577e-5 * elevM, 5.25588);
  const T = tempC + 273.15, e = rh * 611.2 * Math.exp(17.67 * tempC / (tempC + 243.5));
  return { rho: (p - e) / (287.058 * T) + e / (461.495 * T), mu: 1.458e-6 * Math.pow(T, 1.5) / (T + 110.4) };
}
export function aero(Re: number, S: number): [number, number] {   // tuned constants, see residual table
  const s = Math.min(0.9, Math.max(0.05, S));
  const cd = 0.1231 + 0.2414 / (1 + Math.exp((Re / 1e5 - 0.6678) / 0.05)) + 0.2085 * (1 - Math.exp(-7.7569 * s));
  const cl = (0.3951 * (1 - Math.exp(-s / 0.1683)) - 0.0664 * s) * Math.min(1, S / 0.05);
  return [cd, cl];
}
export interface Ball { p: V3; v: V3; w: V3 }                    // w = spin vector rad/s
const SPIN_LAMBDA = 2.0e-5;
export function flightStep(b: Ball, dt: number, a: Air, wind: (p: V3) => V3): Ball {
  const f = (p: V3, v: V3, w: V3): [V3, V3, V3] => {
    const u = add(v, wind(p), -1), s = Math.max(len(u), 0.1), om = len(w);
    const [cd, cl] = aero(a.rho * s * 2 * R / a.mu, om * R / s);
    const k = KF * a.rho * s, L = om > 1 ? mul(cross(w, u), cl / om) : [0, 0, 0] as V3;   // |L| = cl*s
    return [v, [k * (L[0] - cd * u[0]), k * (L[1] - cd * u[1]) - G, k * (L[2] - cd * u[2])], mul(w, -SPIN_LAMBDA * s / R)];
  };
  const k1 = f(b.p, b.v, b.w), h = dt / 2;
  const k2 = f(add(b.p, k1[0], h), add(b.v, k1[1], h), add(b.w, k1[2], h));
  const k3 = f(add(b.p, k2[0], h), add(b.v, k2[1], h), add(b.w, k2[2], h));
  const k4 = f(add(b.p, k3[0], dt), add(b.v, k3[1], dt), add(b.w, k3[2], dt));
  const mix = (x: V3, i: 0 | 1 | 2): V3 => [0, 1, 2].map(j => x[j] + dt / 6 * (k1[i][j] + 2 * k2[i][j] + 2 * k3[i][j] + k4[i][j])) as V3;
  return { p: mix(b.p, 0), v: mix(b.v, 1), w: mix(b.w, 2) };
}
export interface Surface { p: number; e0: number; vs: number; ei: number; mu: number; q: number; mr: number }
/** Plough + friction bounce about unit normal n. Returns new v, w. */
export function bounce(v: V3, w: V3, n: V3, s: Surface): { v: V3; w: V3 } {
  const vn = -dot(v, n); if (vn <= 0) return { v, w };
  const e = s.ei + (s.e0 - s.ei) * Math.exp(-vn / s.vs), loss = Math.min(0.92, s.p * vn);
  const vt = mul(add(v, n, vn), 1 - loss), w1 = mul(w, 1 - s.q * loss);
  const slip = add(vt, cross(w1, n), -R), sl = len(slip), J = (1 + e) * vn;
  const dv = sl <= 3.5 * s.mu * J ? mul(slip, -2 / 7) : mul(slip, -s.mu * J / sl);
  return { v: add(add(vt, dv), n, e * vn), w: add(w1, cross(n, dv), -2.5 / R) };
}
/** One ground-contact step (slide, then roll). Returns false when at rest. n = unit normal at the ball. */
export function groundStep(b: Ball, dt: number, n: V3, s: Surface, muSlide = 0.35): boolean {
  const gn = G * n[1], gt: V3 = [n[0] * gn, n[1] * gn - G, n[2] * gn];   // tangential gravity
  b.v = add(b.v, n, -dot(b.v, n));
  const slip = add(b.v, cross(b.w, n), -R), sl = len(slip), sp = len(b.v);
  if (sl > 0.05) {
    const k = Math.min(muSlide * gn, sl / (3.5 * dt)) / sl;
    b.v = add(add(b.v, slip, -k * dt), gt, dt);
    b.w = add(b.w, cross(n, slip), 2.5 / R * k * dt);
  } else {
    if (sp < 0.03 && len(gt) * 5 / 7 <= s.mr * gn) { b.v = [0, 0, 0]; b.w = [0, 0, 0]; return false; }
    const dec = Math.min(s.mr * gn, sp / dt);
    b.v = add(sp > 1e-6 ? add(b.v, b.v, -dec * dt / sp) : b.v, gt, 5 / 7 * dt);
    b.w = mul(cross(n, b.v), 1 / R);                              // rolling constraint
  }
  b.p = add(b.p, b.v, dt); return true;                           // caller re-projects p onto the terrain
}
export const HOLE_R = 0.054;
/** off = perpendicular distance from hole centre to the ball's line of travel. */
export const captured = (speed: number, off: number, vMax = 1.63) => off < HOLE_R && speed < vMax * (1 - (off / HOLE_R) ** 2);

export interface Launch { speed: number; launchDeg: number; azDeg: number; spinRpm: number; axisDeg: number }
/** fwd, right: horizontal unit vectors, right = fwd x up. */
export function launchBall(p: V3, L: Launch, fwd: V3, right: V3): Ball {
  const d = Math.PI / 180, ca = Math.cos(L.azDeg * d), sa = Math.sin(L.azDeg * d), cl = Math.cos(L.launchDeg * d), sl = Math.sin(L.launchDeg * d);
  const f = add(mul(fwd, ca), right, sa), r = add(mul(right, ca), fwd, -sa), om = L.spinRpm * Math.PI / 30;
  return { p, v: add(mul(f, L.speed * cl), [0, 1, 0], L.speed * sl), w: add(mul(r, om * Math.cos(L.axisDeg * d)), [0, 1, 0], -om * Math.sin(L.axisDeg * d)) };
}
```

Loop: `flightStep` at 0.01 s until the segment crosses the terrain or a collider, then bisect to the contact, `bounce`, and repeat. Switch to `groundStep` at 1/240 s when the rebound is under 0.35 m/s. At 75 m/s the ball moves 0.75 m per step, so test trunks and signs with swept segments. Return to flight if the ground falls away faster than the ball drops.

### 11.2 `swing.ts`

```ts
export interface Sample { x: number; y: number; t: number }                 // CSS px, ms (event.timeStamp)
export interface Difficulty { err: number; tempoPerfect: number; tempoGood: number; powerSnap: number }
export const DIFFICULTY: Record<string, Difficulty> = {
  casual: { err: 0.30, tempoPerfect: 0.25, tempoGood: 0.50, powerSnap: 0.05 },
  standard: { err: 0.55, tempoPerfect: 0.18, tempoGood: 0.38, powerSnap: 0.025 },
  pro: { err: 0.80, tempoPerfect: 0.12, tempoGood: 0.28, powerSnap: 0 },
  sim: { err: 1.00, tempoPerfect: 0.08, tempoGood: 0.20, powerSnap: 0 },
};
export interface SwingResult { power: number; tempo: number; pathDeg: number; faceDeg: number; speedMul: number; strikeQ: number; backMs: number; downMs: number }
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const pullLength = (vw: number, vh: number, mouse: boolean) =>
  mouse ? 220 : vh >= vw ? clamp(0.26 * vh, 150, 230) : clamp(0.42 * vh, 120, 180);

/** pts: pointerdown .. sample after crossing the anchor line. Returns null if the swing is cancelled. */
export function evaluateSwing(pts: Sample[], L: number, d: Difficulty, targetPower = 1, rightHanded = true): SwingResult | null {
  const a = pts[0]; let top = 0;
  for (let i = 1; i < pts.length; i++) if (pts[i].y > pts[top].y) top = i;
  const pull = pts[top].y - a.y; if (pull < 0.12 * L) return null;                          // too short: cancel
  let start = 0; while (start < top && Math.hypot(pts[start].x - a.x, pts[start].y - a.y) < 6) start++;
  let i = top + 1; while (i < pts.length && pts[i].y > a.y) i++;
  let cross: Sample;
  if (i < pts.length) { const p = pts[i - 1], q = pts[i], u = (p.y - a.y) / (p.y - q.y); cross = { x: p.x + u * (q.x - p.x), y: a.y, t: p.t + u * (q.t - p.t) }; }
  else {                                                                                       // lifted early: extrapolate a real flick, else cancel
    const q = pts[pts.length - 1], p = pts[Math.max(top, pts.length - 4)], v = (p.y - q.y) / Math.max(1, q.t - p.t);
    if (v < 0.4 || (q.y - a.y) > 0.4 * pull) return null;
    const dt = (q.y - a.y) / v; cross = { x: q.x + (q.x - p.x) / Math.max(1, q.t - p.t) * dt, y: a.y, t: q.t + dt };
  }
  // last sample still near the top = start of downswing (a pause at the top is free)
  let ds = top; while (ds + 1 < pts.length && pts[top].y - pts[ds + 1].y < 0.05 * pull) ds++;
  const backMs = pts[top].t - pts[start].t, downMs = Math.max(1, cross.t - pts[ds].t);
  const ref = clamp(backMs / 3, 160, 320), tempo = Math.log(downMs / ref);                       // <0 quick, >0 slow
  const hand = rightHanded ? 1 : -1;
  const slope = Math.atan2(cross.x - pts[ds].x, pts[ds].y - cross.y) * 180 / Math.PI;           // + = flicked to the right
  const lateral = (cross.x - a.x) / L;                                                           // + = crossed right of the ball
  const te = Math.sign(tempo) * Math.max(0, Math.abs(tempo) - d.tempoPerfect);
  const path = clamp(0.40 * slope, -7, 7) * d.err;
  const face = 0.45 * path + d.err * clamp(38 * lateral + hand * 4 * te, -8, 8);
  let power = clamp(pull / L, 0, 1.08); if (Math.abs(power - targetPower) < d.powerSnap) power = targetPower;
  const bad = Math.max(0, Math.abs(tempo) - d.tempoGood), over = Math.max(0, power - 1);
  const strikeQ = clamp(1 - 0.10 * Math.abs(te) - 0.35 * bad - 1.0 * over, 0.70, 1);
  return { power, tempo, pathDeg: path, faceDeg: face, speedMul: strikeQ, strikeQ, backMs, downMs };
}
/** Power 0..1 to ball-speed factor so that carry (not speed) is close to linear in power. */
export const speedFromPower = (p: number) => 0.30 + 0.70 * Math.pow(clamp(p, 0, 1.08), 0.85);
```

## 12. Known gaps

- Penner 2002 and Holmes 1991 constants, and Quintavalla's USGA aero model, were not confirmed from the original papers.
- USGA launch-condition and rough reports returned HTTP 403, so amateur launch and spin values other than driver ball speed are derived.
- No measurements found for sand, rock, wood, snow, mud or sinter bounce, or for foliage. Those are design values.
- Carry gain at altitude for slow swings is a model prediction without a direct check.
- Human thumb accuracy is assumed. It is the first thing to measure in playtests.
- WGT and Everybody's Golf mechanics were not confirmed from primary sources.

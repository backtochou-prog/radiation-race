# RADIATION RACE

Arcade space racer (Three.js + TypeScript + Vite). THE ARK vs THE NOMADE, 3 laps of the Halo Run.

```
npm install
npm run dev        # play
npm run build      # production build → dist/
```

Controls: W/S thrust & brake · A/D steer · S + steer = drift · Shift boost · Space ability · C camera · Esc pause.

Phone (landscape): GAS and BRAKE pedals bottom-left, thumbstick (circle-in-circle) bottom-right for analog steering, BOOST and ABILITY above the stick, II pause and CAM top-left. Starting a race goes fullscreen and locks landscape where the browser allows.

| | THE ARK | THE NOMADE |
|---|---|---|
| Feel | heavy inertia, slow steering response, high top speed, big boost torque | instant response, strong grip, sharp drifts, fast acceleration |
| Ability | **Energy Shield**: 4 s of impact immunity, smashes debris, repels the rival | **Overdrive**: 2.6 s, +42 % top speed, orange jets and long trails |

Track features: boost gates (refill energy), animated boost pads, sliding sweeper machines and choke points in the Industrial Corridor.

Optional models: drop `ark.glb` / `nomade.glb` into `public/assets/ships/`.

QA (needs Playwright): `npm run preview`, then `node tests/race-sim.cjs` (full autopiloted races, both ships) and `node tests/shots.cjs <ship> <outdir>`.


## Free Flight (main mode)

Guided cinematic opening → handover → open-space flight through the Halo system (ring station, asteroid fields, refinery, ice moon, gas giant, pulsar; the original track world is now a landmark cluster). Fly 9 beacons — including a run *through* the Industrial Corridor — and beat the AI to the Halo Gate, or just explore.

**Throttle mastery.** Hold W to keep adding thrust (it weakens as you get faster), release to coast on momentum, re-apply to build again. There is no hard cap: drag rises with speed, and handling falls off (turn rate ∝ 1/(1+(v/handleV)²), momentum lags the nose). Past each ship's handling LIMIT the hull buffets and steering degrades further — the gauge, banner, audio and vignette warn you.

| | Ark | Nomade |
|---|---|---|
| thrust / knee | 62 / 520 | 100 / 300 |
| handling limit | 400 m/s | 330 m/s |
| feel | slow to build, carries speed, stable | explosive, sharp slow, slides & twitches fast |

Controls: W thrust · S brake → reverse · A/D yaw · R/F or mouse (click to capture) pitch · Shift/Space ability · C cockpit · Esc pause · Enter skip intro. Touch: GAS/BRAKE pedals, stick (X yaw, Y pitch), ABILITY.

## VR cockpit (Meta Quest 2, WebXR)

Menu → **VR Cockpit (Quest)** (needs a WebXR browser such as Quest Browser over HTTPS). Built on `public/assets/vr/Nomade_Quest2_Cockpit.glb`.
- Seated eye point, **RECENTER** button (also Y/left-B) for seated calibration.
- Grip/squeeze grabs the **two flight sticks** (left/right = yaw, forward/back = pitch, twist adds yaw) and the **throttle lever** (forward = thrust, behind the detent = brake/reverse; it stays where you leave it). Controls glow when a hand is in reach.
- Tactile panel (touch it, or point + trigger): CAM (cockpit ↔ external), RECENTER, ABILITY, LAYOUT (physical ↔ simple: right trigger thrust, left trigger brake, right stick yaw/pitch), COMFORT (vignette off/low/med/high + reduced turning), EXIT VR. A/X = ability, B = camera.
- Live instrument screens (speed gauge, throttle/brake, radar, engine strain, ability), projected HUD and a holographic nav arrow.
- Haptics via `hapticActuators[0].pulse` / `vibrationActuator` (feature-detected): grab, button, beacon, ability, impacts (stronger), rate-limited engine rumble while accelerating/over the limit.
- Comfort: horizon-stable cockpit (no roll), vibration applied to cockpit geometry not the head, adjustable vignette, no camera shake, no post-processing in XR.

QA: `node tests/flight-sim.cjs`, `node tests/flight-shots.cjs`, `node tests/vr-xr.cjs` (IWER Quest 2 **emulator** — logic only, not headset performance).

## Tree collection (Biosphere Passage)

Six procedural species per `docs/refs/tree-collection-blueprint.png`, built in `src/trees.ts` from modular parts (trunk/roots, branches, foliage clusters with alpha leaf cards, vines, wisteria drapes, palm fronds, glowing Lumina caps) plus a ground set (shrubs, ferns, flowers, rocks, mushrooms).
Instanced per variant/LOD with 3 shared materials (bark, leaf, glow), vertex-shader wind, distance LOD (hero ≤120 m, distant ≤900 m, ground plants ≤160 m). GLB exports of each species (LOD0+LOD1) are in `public/assets/trees/` (`node tests/export-trees.cjs`).

## Texture library

`public/assets/textures/` = RADIATION RACE Complete Texture Library v1 (README.txt + manifest.json inside). Loaded through `src/texlib.ts` (one cache, lazy, shared GPU textures, released on season swaps).

| Set | Used on |
|---|---|
| 01 Ark Hull Plates · 02 Worn Metal · 03 Technical Panels | Ark hull / nozzles + dock / rims + ribs; 02 also orbital debris + corridor trusses; 03 also pylons, pistons, crates |
| 04 Nomade Hull · 05 Ceramic Composite · 06 Nacelle Metal | Nomade plating / fins, tail, pod / nacelles, struts, bands |
| 07 Ark Glass Dome · 08 Nomade Cockpit Glass | Glass (physical transmission on the select screen at High quality; opacity-mapped in races) |
| 09 Biosphere Floor | Ark interior floor, Biosphere Passage floor |
| 10 Corridor Walls · 11 Floor Grating · 20 Hazard Stripes | Industrial tunnel / floor / pillars, sweepers, choke collars |
| 12 Asteroid Rock · 15 Rock Surface · 14 Moss Ground | Asteroids & formations / biosphere rocks / hills |
| 13 Tree Bark · 17 Leaves (6 atlases × 4 seasons) | All trunks/branches; Broadleaf→Canopy, Wisteria→Blossom, Maple→Crimson, Lumina→Lumina, Monstera→shrubs, Fern→ferns. Season in Settings |
| 16 Water Surface · 23 Water Foam | River (scrolling) + foam layer, waterfalls |
| 18 Engine Orange · 19 Shield Cyan | Engine cores + Ark light bands / Energy Shield pattern |
| 21 Planet Surface · 22 Space Backdrop | Planet (Night_Lights emissive, Clouds shell) / sky dome |
| 24–27 sprite sheets · 28 icons | Animated engine flames, exhaust, sparks, shield bursts / ship-select cards |

QA: `node tests/textures.cjs` lists every texture request, 404s and unused library files.

**HD / compressed textures:** `public/assets/textures-ktx2/{high,low}` (KTX2, 2K / 1K, generated by `tools/hd_textures.py` + `tools/encode_ktx2.mjs`; see docs/PERFORMANCE.md). Add `?tex=png` to the URL to compare with the original PNGs.

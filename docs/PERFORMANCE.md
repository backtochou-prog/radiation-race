# Debug & performance scan (2026-11-29)

Measured with `tests/profile.cjs` (per-subsystem CPU ms/frame, draw calls, triangles) and `tests/heap-sample.cjs`
(Chrome sampling heap profiler over 60 free-flight frames). Headless software GL: absolute GPU times are meaningless,
CPU times / counts / allocations are what these numbers show.

## Results (Free Flight, Nomade)

| Metric | Before | After |
|---|---|---|
| Point lights evaluated per lit pixel | 17 | 4 (pooled) |
| Draw calls — open space at start | 411 | 199 |
| Draw calls — asteroid field | 392 | 186 |
| Allocated per 60 frames (heap sampler) | 49.5 MB | 11.5 MB (−77 %) |
| Material version bumps / shader-program re-checks per frame | 19 materials ×2 | 0 |
| Physics + AI CPU per frame (start area) | 1.15 ms | 0.34 ms |
| HUD CPU per frame | 2.3 ms | 0.4 ms |
| 404s at startup | 4 | 0 |

## Fixes
- **Two-pass transparent DoubleSide materials** (three.js re-flags `needsUpdate` twice per frame for each): `forceSinglePass` on all of them (`optimizeMaterials`, VR cockpit glass too). Biggest allocation source; also halves those draws.
- **Light pool**: all point lights are virtual; 4 real lights follow the nearest/strongest ones (`World.updateLights`). Constant light count → no recompiles.
- **Static mesh merging** per shared material (`World.mergeStatic`), including the structures' local groups (rotating station stays valid).
- **Collision/AI spatial hash** (`SphereGrid`): bodies and the AI look-ahead test nearby cells only; AI look-ahead rewritten allocation-free. Flight sim results are bit-identical to before.
- Allocation-free `Track.matrix`, ship/trail/particle placement, ship contact; trail ring buffer reuses vectors.
- HUD: markers per frame, text/gauge at 15 Hz, DOM writes only on change.
- Corridor machinery animations pause when the camera is >1.4 km away.
- Optional ship GLBs are listed in `assets/ships/available.json` instead of probed (removed 4 × 404).

## Bugs found
- Ark interior biosphere floor was never added (a mid-line `//` comment swallowed the code).
- `startRace()` relied on the caller to set race mode; scripted/test entry showed the flight HUD in a race.
- VR (fixed earlier in this pass): controller ray used last frame's rig matrix at speed; grabbed controls measured in their own rotating frame.
- Dead code removed (`tsc --noUnusedLocals --noUnusedParameters` is clean).

## Remaining (not changed)
- ~200 draw calls / ~400–470k triangles in open space: fine on desktop, likely heavy for Quest 2 — next candidates are forest/asteroid LOD triangle budgets in VR and KTX2 textures (no encoder available here).
- Remaining per-frame allocation is mostly three.js uniform uploads (`setValueM4/V3f`), proportional to draw calls.
- No real-device measurement yet (Quest 2 frame timing must be checked on hardware).

## Phone recording fixes (2026-11-29, Pixel-class phone, Ark, Free Flight)
- Exhaust ribbons were sampled per frame → 50–90 m beams at 300+ m/s (huge overdraw, ugly white columns at overspeed). Trails now have a world-space length cap (Ark 11 m, Nomade 8 m, +60 % at speed).
- Speed dust was a "snowstorm": half the particles, ~½ size, ~½ opacity. Sky backdrop emissive layer toned down and tiled less (blotchy grain).
- Ice moon/planets looked like soap bubbles: brighter lit ice moon, weaker atmosphere rims.
- Missing a beacon at speed was hard to recover from: off-screen target behind you now pins to the left/right edge with a pulsing TURN AROUND, markers stay clear of the top HUD, and **Nav assist** (Settings; on by default for touch) gently steers toward the next beacon while the stick is idle (recovers 162° → 33° in 8 s at 330 m/s in the test).
- Phone HUD: speed gauge moved top-left; throttle/ability bars hidden on touch (pedals + ABILITY button show them) so nothing sits over the ship.
- Performance on Performance quality: 2 pooled point lights (was 4), half the exhaust particles, and **dynamic resolution** (pixel ratio drops in steps to 0.6× when frames run slower than 40 fps, recovers above 55 fps).

## HD textures (KTX2)
- `tools/hd_textures.py` synthesises genuine extra detail on top of the 768² library (Lanczos upscale + seeded, tileable
  per-material micro-detail: metal grain/scratches, rock grain/cracks, bark fibres, moss clumps, water ripples, backdrop
  stars; detail normals UDN-blended into the supplied normal maps). Planet maps become 2:1 (4096×2048 in the high tier).
- `tools/encode_ktx2.mjs` (Basis Universal via `ktx2-encoder`, ETC1S; normal maps in normal-map mode, full mip chains)
  writes two tiers to `public/assets/textures-ktx2/`:
  - **high** — 2048² colour/normal/emissive/opacity (+1024² roughness/metal/AO): 31 MB download (PNG 768² library was 19 MB)
  - **low** — 1024² everything: 14 MB; used on phones, Quest/Pico browsers and Performance quality
- Runtime (`texlib.ts`): KTX2Loader (transcoder in `public/basis/`) → GPU-compressed formats (BC/ETC2/ASTC) = far less
  VRAM than PNG RGBA; neutral placeholders are swapped in every material slot/uniform when each file arrives; PNG fallback
  on any failure; the loading screen waits for textures. Debug/compare: `?tex=png|high|low`.
- Verified: 188/188 library textures load as KTX2 in both tiers, 0 failures (`tests/texture-hd.cjs`).
- Code-drawn textures raised too: Nomade livery 1024→2048 with full-res grime, habitat windows 4×, boost-pad chevrons 4×.
- Not upgraded: VR cockpit kit textures (1024 PNG, loaded by the cockpit itself), sprite sheets and ship icons.

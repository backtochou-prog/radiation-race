# RADIATION RACE

Arcade space racer (Three.js + TypeScript + Vite). THE ARK vs THE NOMADE, 3 laps of the Halo Run.

```
npm install
npm run dev        # play
npm run build      # production build → dist/
```

Controls: W/S thrust & brake · A/D steer · S + steer = drift · Shift boost · Space ability · C camera · Esc pause. Touch controls appear on phones.

| | THE ARK | THE NOMADE |
|---|---|---|
| Feel | heavy inertia, slow steering response, high top speed, big boost torque | instant response, strong grip, sharp drifts, fast acceleration |
| Ability | **Energy Shield**: 4 s of impact immunity, smashes debris, repels the rival | **Overdrive**: 2.6 s, +42 % top speed, orange jets and long trails |

Track features: boost gates (refill energy), animated boost pads, sliding sweeper machines and choke points in the Industrial Corridor.

Optional models: drop `ark.glb` / `nomade.glb` into `public/assets/ships/`.

QA (needs Playwright): `npm run preview`, then `node tests/race-sim.cjs` (full autopiloted races, both ships) and `node tests/shots.cjs <ship> <outdir>`.

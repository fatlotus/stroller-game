# Grand Theft Stroller: Brooklyn

A real-time multiplayer, 3D GTA-style web game set across **Brooklyn Heights**, **Park Slope**, and **Williamsburg**. Roll luxury strollers, carriers, and wagons down real surveyed NYC streets while balancing wake windows, feeding & burping mini-games, social outings, and a 4-star **Angry Baby** system—powered by **Cloudflare Workers + Durable Objects**.

## Features

- **Stylized 3D Brooklyn World** (`MapLibre GL` + `Three.js`): Rendered asphalt street grid, raised sidewalks/curbs, painted lane markings, parks, East River water, lush instanced 3D street trees & park groves, and a toggleable Esri aerial satellite view (`[V]`).
- **8,697 Real NYC Buildings** (`NYC DoITT 5zhs-2jue` + `PLUTO 64uk-42ks`): Accurate footprints, heights, floor counts, 8 architectural facade styles (`brownstone`, `limestone`, `federal_brick`, `clapboard`, `prewar_apt`, `industrial`, `civic`, `modern`), ground-floor retail storefronts with awnings vs. residential stoop bases, 5 roof shapes (`flat`, `gabled`, `mansard`, `setback`, `spire`), and a line-of-sight cutaway shader.
- **3 Iconic East River Suspension Bridges**: Modelled at real WGS84 coordinates with Neo-Gothic granite towers & diagonal stay cables (**Brooklyn Bridge**), blue steel Beaux-Arts towers & animated B/D/N/Q train (**Manhattan Bridge**), and open-lattice silver-steel towers, 12m truss, straight backstays & animated JMZ train (**Williamsburg Bridge**).
- **Solid Wall-Sliding Collision**: Gear-accurate circle-vs-polygon collision against real building footprints plus a building-aware spring-arm camera (`[Q]` Look Ahead / Look Down, `[C]` 3rd-Person / Chase / Map).
- **34 Real-Life Brooklyn Venues & 6 Playable Rides**: Cafes, libraries, art galleries, and restaurants with photographic postcard modals, per-action cooldowns, live rotating 2× Hot Spots, **Playdate Bonuses**, and 48 bustling 3D NPCs (including fellow stroller parents and coffee walkers).
- **4★ Angry Baby System & Care Mini-Games**: Interactive 60fps Feeding (`[F]`) and Rhythm Burping (`[B]`) mini-games, Golden Nap bonuses, and meltdown countdowns.
- **Cloudflare Workers Multiplayer**: WebSocket Hibernation API `BrooklynRoom` Durable Object for live player positions, feed broadcasts, Hot Spot alarms, and a persisted top-20 leaderboard.

## Controls

| Key | Action |
| --- | --- |
| `WASD` / Arrows | Steer & drive stroller / carrier |
| `Shift` | Espresso Boost |
| `F` | Feeding mini-game (hold `SPACE` in gold zone) |
| `B` | Burping mini-game (tap `SPACE` on green `PAT NOW!`) |
| `E` | Enter nearby cafe, library, gallery, or restaurant |
| `G` | Open Strollers & Carriers Showroom |
| `L` | Open Brooklyn Leaderboard |
| `Q` | Toggle Look Ahead / Look Down |
| `C` | Cycle Camera (`3RD` / `CHASE` / `MAP`) |
| `V` | Toggle Stylized 3D World / Satellite Ground |
| `1` / `2` / `3` | Fast-travel: Brooklyn Heights / Park Slope / Williamsburg |

## Development & Deployment

```bash
npm install
npm run dev              # Runs local Wrangler Worker (:8787) + Vite (:5173)
npm run typecheck        # Typechecks client, shared, and worker code
npm run build            # Builds production SPA bundle into dist/
npm run deploy           # Builds and deploys Worker + Durable Object + assets
```

To refresh the baked NYC DoITT + PLUTO building bundles in `public/assets/buildings_*.json`:

```bash
node scripts/bake-buildings.mjs
```

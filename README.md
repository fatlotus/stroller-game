# Grand Theft Stroller: Brooklyn

A real-time multiplayer, 3D GTA-style web game set across **Brooklyn Heights**, **Park Slope**, and **Williamsburg**. Roll luxury strollers, carriers, and wagons down real surveyed NYC streets while balancing wake windows, feeding & burping mini-games, social outings, and a 4-star **Angry Baby** system—powered by **Cloudflare Workers + Durable Objects**.

**Live Production:** https://grandtheftstroller.com

## Features

- **Stylized 3D Brooklyn World** (`MapLibre GL` + `Three.js`): Rendered asphalt street grid, raised sidewalks/curbs, painted lane markings, parks, East River water, **6,000 real NYC Street Tree Census trees**, and a toggleable Esri aerial satellite view (`[V]`).
- **Real Elevation, Hill Physics & 3D Terrain**: AWS Terrarium DEM elevation & hillshade, baked `groundElev` per building, HUD elevation readout, and real slope physics that speed you up downhill and make uphill pushes heavier.
- **8,697 Real NYC Buildings** (`NYC DoITT 5zhs-2jue` + `PLUTO 64uk-42ks`): Accurate footprints, heights, floor counts, 8 architectural facade styles (`brownstone`, `limestone`, `federal_brick`, `clapboard`, `prewar_apt`, `industrial`, `civic`, `modern`), ground-floor retail storefronts with awnings vs. residential stoop bases, 5 roof shapes (`flat`, `gabled`, `mansard`, `setback`, `spire`), and a line-of-sight cutaway shader.
- **3D Triple-Cantilever BQE & Brooklyn Heights Promenade**: Modeled waterfront highway decks, retaining walls, and elevated promenade overlooking the East River and Lower Manhattan skyline.
- **3 Iconic East River Suspension Bridges**: Modelled at real WGS84 coordinates with Neo-Gothic granite towers & diagonal stay cables (**Brooklyn Bridge**), blue steel Beaux-Arts towers & animated B/D/N/Q train (**Manhattan Bridge**), and open-lattice silver-steel towers, 12m truss, straight backstays & animated JMZ train (**Williamsburg Bridge**).
- **Solid Wall-Sliding Collision**: Gear-accurate circle-vs-polygon collision against real building footprints plus a building-aware spring-arm camera (`[Q]` Look Ahead / Look Down, `[C]` 3rd-Person / Chase / Map).
- **52 Real-Life Brooklyn Venues & 6 Playable Rides**: Cafes, libraries, art galleries, and restaurants with photographic postcard modals, per-action cooldowns, live rotating **120s per-neighborhood 2× Hot Spots** (with HUD directional arrow), **Playdate Bonuses**, and 48 bustling 3D NPCs (including fellow stroller parents and coffee walkers).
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

To refresh the baked NYC DoITT + PLUTO building bundles (`public/assets/buildings_*.json`) and street tree data (`public/assets/trees_brooklyn.json`):

```bash
node scripts/bake-buildings.mjs
```

## Gameplay Recording, Replay & Audits

- **Privacy-First 30s Tracks** (`src/telemetry/trackRecorder.ts` → `TelemetryStore` SQLite Durable Object): Records compact 10 Hz gameplay segments capped at **30 seconds per track** (`<= 58 KB`), automatically flushing on `visibilitychange`, `pagehide`, and `beforeunload` via `navigator.sendBeacon`. Stores **only `deviceType` (`desktop`/`mobile`)** — never names, player/session IDs, IPs, or user agents.
- **Minimal Track Replay** (`/replay`, `?track=<id>&t=<ms>&autoplay=1&speed=2`, or click *Track Replay* on the splash screen): Lightweight floating viewer over the real 3D Brooklyn world with a device filter, track selector, scrubbable timeline, `1×/2×/4×` speed toggle, and live collision/FPS pill.
- **Periodic Audits with Antigravity Remote Agents** (`.agents/skills/gameplay-audit/SKILL.md`): Use `npm run audit:tracks` (`scripts/scan-tracks.mjs`) to triage recent tracks for stuck hotspots, elevation spikes, JS errors, low FPS, and low-action stretches, then let a scheduled Antigravity `/automation` run visually watch the priority `/replay` links in its browser and propose fixes or improvements.

## CI/CD

GitHub Actions workflows automate validation and production deploys to Cloudflare Workers:

- **CI (`.github/workflows/ci.yml`)**: Runs on every `push` (all branches) and `pull_request`. Installs dependencies with `npm ci`, runs `npm run typecheck`, builds `dist/` with `npm run build`, and verifies bundling via `npx wrangler deploy --dry-run --outdir /tmp/wrangler-dry-run`.
- **Deploy (`.github/workflows/deploy.yml`)**: Runs on pushes to `main` and manual `workflow_dispatch`. Runs `npm ci`, `npm run typecheck`, `npm run build`, guards that `CLOUDFLARE_API_TOKEN` is configured, and deploys via `cloudflare/wrangler-action@v3` to https://grandtheftstroller.com.

### Required Repository Secrets

Configure these under **GitHub repo Settings → Secrets and variables → Actions**:

- `CLOUDFLARE_API_TOKEN` *(required)*: Cloudflare API token with **Edit Cloudflare Workers** permissions.
- `CLOUDFLARE_ACCOUNT_ID` *(optional)*: Needed only if the API token has access to multiple Cloudflare accounts; omitted automatically when unset.

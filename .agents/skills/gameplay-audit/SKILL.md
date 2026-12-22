---
name: gameplay-audit
description: Periodically scan anonymous 30-second Grand Theft Stroller gameplay tracks, play them back visually in the browser to find bugs or glitches, and propose improvements for areas where players seem bored or stuck.
---

# Gameplay Audit (Remote Agent Runbook)

Follow these steps whenever asked to audit recent gameplay sessions for **Grand Theft Stroller: Brooklyn** (`https://grandtheftstroller.com`).

## 1. Triage recent tracks
Run the triage scanner against the live site (adjust `--since-hours` if the user specified a window):

```bash
npm run audit:tracks -- --base-url https://grandtheftstroller.com --since-hours 168
```

If there are zero tracks in the window, report that briefly and stop.

## 2. Select tracks to watch visually
From the triage output, pick up to **5–8 tracks**:
- Highest-priority stuck hotspots (preferring both `desktop` and `mobile` examples when present)
- Any track with `elevation_glitch`, `js_error`, or `low_fps`
- 1–2 early give-up or low-action transit tracks (to judge boredom / onboarding friction)
- 1–2 normal tracks as a baseline

## 3. Watch each track in the browser
Use the `browser` subagent to open each direct replay URL from the triage output:

```
https://grandtheftstroller.com/replay?track=<id>&t=<ms>&autoplay=1&speed=2
```

For each replay, ask the browser subagent to observe what the player saw and check for:
- Geometry clipping, floating/sunken strollers, or sudden ground elevation pops
- Collider snags (especially BQE walls, Promenade railings, custom 3D planters/benches, East River shoreline, and tight brownstone corners)
- Camera occlusion or disorienting camera angles (especially after fast-travel or near tall buildings)
- Unclear sightlines, awkward mobile thumbstick behavior, or empty/dull stretches where players wander aimlessly or exit early
- Any browser console or page errors during playback

## 4. Map confirmed bugs to code
Cross-reference confirmed visual glitches against the codebase:
- Physics, collisions, input, wake loop: `src/game/gameEngine.ts`
- Custom 3D prop hitboxes: `src/game/customColliders.ts`
- Terrain / Promenade elevation blending: `src/game/elevationField.ts`
- BQE & Promenade geometry/walls: `src/map/bqePromenade.ts`
- Camera spring-arm & occlusion: `src/map/brooklynMap.ts`

## 5. Report findings & propose improvements
Produce a concise audit report with:
1. **Session Snapshot**: tracks scanned (desktop vs mobile), stuck count, early exits, and idle drop-offs.
2. **Confirmed Bugs & Glitches**: severity, device type, location/coordinates, replay link, what you observed visually, and the likely code file/line to fix.
3. **Boredom & Flow Ideas**: concrete, area-specific proposals where players seem bored, lost, or quick to quit (e.g., better entrance signage, tighter first-errand placement near spawn, street micro-events in dead stretches, mobile HUD/control tweaks, under-visited venue incentives).
4. **Optional Follow-Up**: if new actionable bugs were confirmed and the user (or automation prompt) asked to track them, open a GitHub issue via `gh issue create --label gameplay-audit`.

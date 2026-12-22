import { distanceMeters } from './brooklynData';
import {
  COLLISION_MASK,
  DRIVE_INPUT_MASK,
  FrameFlags,
  type ElevationSpike,
  type GameplayTrackPayload,
  type StuckCause,
  type StuckRegion,
  type TrackAnomalyFlag,
  type TrackAnalysis,
  type TrackFrame,
} from './telemetry';

function isInteractivePaused(flags: number): boolean {
  return (
    (flags &
      (FrameFlags.STATE_MODAL |
        FrameFlags.STATE_MINIGAME_FEED |
        FrameFlags.STATE_MINIGAME_BURP |
        FrameFlags.STATE_FLYING)) !==
    0
  );
}

function pickDominantCause(counts: {
  building: number;
  bqe: number;
  custom: number;
  water: number;
}): StuckCause {
  let cause: StuckCause = 'stalled';
  let best = 0;
  if (counts.building > best) {
    best = counts.building;
    cause = 'building';
  }
  if (counts.bqe > best) {
    best = counts.bqe;
    cause = 'bqe';
  }
  if (counts.custom > best) {
    best = counts.custom;
    cause = 'custom_asset';
  }
  if (counts.water > best) {
    best = counts.water;
    cause = 'water';
  }
  return cause;
}

function averageFrameDtMs(frames: TrackFrame[], idx: number): number {
  if (frames.length <= 1) return 100;
  if (idx === 0) return Math.max(0, Math.min(500, frames[1][0] - frames[0][0]));
  return Math.max(0, Math.min(500, frames[idx][0] - frames[idx - 1][0]));
}

export function analyzeTrack(payload: GameplayTrackPayload): TrackAnalysis {
  const frames = payload.frames;
  const events = payload.events;
  const frameCount = frames.length;

  let distanceM = 0;
  let maxSpeed = 0;
  let speedSum = 0;
  let fpsSum = 0;
  let fpsCount = 0;
  let minFps = frameCount > 0 ? Infinity : 0;
  let idleMs = 0;
  let trailingIdleMs = 0;
  let wallHitTransitions = 0;

  let startLng = 0;
  let startLat = 0;
  let endLng = 0;
  let endLat = 0;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;

  const elevationSpikes: ElevationSpike[] = [];

  if (frameCount > 0) {
    startLng = frames[0][1];
    startLat = frames[0][2];
    endLng = frames[frameCount - 1][1];
    endLat = frames[frameCount - 1][2];
  }

  let prevInWall = false;
  for (let i = 0; i < frameCount; i++) {
    const f = frames[i];
    const tMs = f[0];
    const lng = f[1];
    const lat = f[2];
    const speed = Math.abs(f[4]);
    const groundY = f[5];
    const flags = f[12];
    const fps = f[16];
    const paused = isInteractivePaused(flags);

    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;

    if (speed > maxSpeed) maxSpeed = speed;
    speedSum += speed;

    if (fps > 0 && Number.isFinite(fps)) {
      fpsSum += fps;
      fpsCount += 1;
      if (fps < minFps) minFps = fps;
    }

    const dtMs = i > 0 ? averageFrameDtMs(frames, i) : 0;
    const hasInput = (flags & DRIVE_INPUT_MASK) !== 0;
    if (!paused && !hasInput) {
      idleMs += dtMs;
      trailingIdleMs += dtMs;
    } else if (hasInput || paused) {
      trailingIdleMs = 0;
    }

    const inWall = (flags & COLLISION_MASK) !== 0;
    if (inWall && !prevInWall) {
      wallHitTransitions += 1;
    }
    prevInWall = inWall;

    if (i > 0) {
      const prev = frames[i - 1];
      const stepM = distanceMeters(prev[1], prev[2], lng, lat);
      const prevFlying = (prev[12] & FrameFlags.STATE_FLYING) !== 0;
      const curFlying = (flags & FrameFlags.STATE_FLYING) !== 0;

      // Ignore fast-travel / respawn teleports (> 80m in a single sample step)
      if (stepM <= 80 && !prevFlying && !curFlying) {
        distanceM += stepM;
      }

      if (stepM < 25 && !prevFlying && !curFlying) {
        const deltaY = groundY - prev[5];
        if (Math.abs(deltaY) > 3.5) {
          elevationSpikes.push({
            tMs,
            lng: +lng.toFixed(6),
            lat: +lat.toFixed(6),
            fromY: +prev[5].toFixed(2),
            toY: +groundY.toFixed(2),
            deltaY: +deltaY.toFixed(2),
            horizM: +stepM.toFixed(2),
          });
        }
      }
    }
  }

  // Sliding 2.0s window stuck detection on frames with active drive input
  const STUCK_WINDOW_MS = 2000;
  const STUCK_MAX_DISP_M = 2.0;
  const STUCK_MAX_AVG_SPEED = 0.6;
  const rawStuck: StuckRegion[] = [];

  if (frameCount >= 3) {
    let winStart = 0;
    let activeStartIdx = -1;
    for (let i = 0; i < frameCount; i++) {
      const f = frames[i];
      const flags = f[12];
      const isDrivingActive = (flags & DRIVE_INPUT_MASK) !== 0 && !isInteractivePaused(flags);

      if (!isDrivingActive) {
        activeStartIdx = -1;
        winStart = i + 1;
        continue;
      }

      if (activeStartIdx < 0) {
        activeStartIdx = i;
        winStart = i;
      }

      while (winStart < i && f[0] - frames[winStart][0] > STUCK_WINDOW_MS) {
        winStart += 1;
      }

      const spanMs = f[0] - frames[winStart][0];
      if (spanMs < STUCK_WINDOW_MS * 0.9) continue;

      let speedAcc = 0;
      let lngAcc = 0;
      let latAcc = 0;
      const counts = { building: 0, bqe: 0, custom: 0, water: 0 };
      let collisionCount = 0;
      const n = i - winStart + 1;
      for (let k = winStart; k <= i; k++) {
        const kf = frames[k];
        speedAcc += Math.abs(kf[4]);
        lngAcc += kf[1];
        latAcc += kf[2];
        const kFlags = kf[12];
        if ((kFlags & COLLISION_MASK) !== 0) collisionCount += 1;
        if ((kFlags & FrameFlags.COL_BUILDING) !== 0) counts.building += 1;
        if ((kFlags & FrameFlags.COL_BQE) !== 0) counts.bqe += 1;
        if ((kFlags & FrameFlags.COL_CUSTOM) !== 0) counts.custom += 1;
        if ((kFlags & FrameFlags.COL_WATER) !== 0) counts.water += 1;
      }
      const avgWinSpeed = speedAcc / n;
      const dispM = distanceMeters(frames[winStart][1], frames[winStart][2], f[1], f[2]);

      if (dispM < STUCK_MAX_DISP_M || avgWinSpeed < STUCK_MAX_AVG_SPEED) {
        const region: StuckRegion = {
          startMs: frames[winStart][0],
          endMs: f[0],
          durationMs: spanMs,
          lng: +(lngAcc / n).toFixed(6),
          lat: +(latAcc / n).toFixed(6),
          cause: pickDominantCause(counts),
          displacementM: +dispM.toFixed(2),
          avgSpeed: +avgWinSpeed.toFixed(2),
          collisionCount,
        };
        const last = rawStuck[rawStuck.length - 1];
        if (last && region.startMs <= last.endMs + 600) {
          last.endMs = Math.max(last.endMs, region.endMs);
          last.durationMs = last.endMs - last.startMs;
          last.collisionCount += region.collisionCount > 0 ? 1 : 0;
          last.displacementM = Math.max(last.displacementM, region.displacementM);
          last.avgSpeed = +Math.min(last.avgSpeed, region.avgSpeed).toFixed(2);
          if (last.cause === 'stalled' && region.cause !== 'stalled') {
            last.cause = region.cause;
            last.lng = region.lng;
            last.lat = region.lat;
          }
        } else {
          rawStuck.push(region);
        }
      }
    }
  }

  let stuckMs = 0;
  for (const r of rawStuck) {
    stuckMs += r.durationMs;
  }

  // Event-derived counters
  let venuesOpened = 0;
  let errandsDone = 0;
  let meltdowns = 0;
  let jsErrors = 0;
  let minigameFailures = 0;
  let wallBumpEvents = 0;

  for (const evt of events) {
    switch (evt.k) {
      case 'venue_open':
        venuesOpened += 1;
        break;
      case 'errand_done':
        errandsDone += 1;
        break;
      case 'meltdown':
        meltdowns += 1;
        break;
      case 'js_error':
        jsErrors += 1;
        break;
      case 'wall_bump':
        wallBumpEvents += 1;
        break;
      case 'burp_done':
      case 'feed_done':
        if (evt.meta?.ok === false) minigameFailures += 1;
        break;
    }
  }

  const wallHits = Math.max(wallHitTransitions, wallBumpEvents);
  const avgSpeed = frameCount > 0 ? speedSum / frameCount : 0;
  const avgFps = fpsCount > 0 ? fpsSum / fpsCount : 0;
  const resolvedMinFps = fpsCount > 0 && Number.isFinite(minFps) ? minFps : 0;
  const stuckSeconds = +(stuckMs / 1000).toFixed(2);
  const idleSeconds = +(idleMs / 1000).toFixed(2);
  const trailingIdleSeconds = +(trailingIdleMs / 1000).toFixed(2);
  const durationMs =
    payload.durationMs > 0
      ? payload.durationMs
      : frameCount > 0
        ? frames[frameCount - 1][0]
        : 0;

  const flags = new Set<TrackAnomalyFlag>();
  let anomalyScore = 0;

  const hasColliderStuck = rawStuck.some((r) => r.cause !== 'stalled');
  const hasStalledInput = rawStuck.some((r) => r.cause === 'stalled');

  if (hasColliderStuck) {
    flags.add('stuck_collider');
    anomalyScore += 35 + Math.min(25, Math.round(stuckSeconds * 2));
  }
  if (hasStalledInput) {
    flags.add('stalled_input');
    anomalyScore += 20 + Math.min(15, Math.round(stuckSeconds));
  }

  const isTabExit = payload.endReason === 'tab_close' || payload.endReason === 'tab_hide';
  if (isTabExit && durationMs < 20_000 && distanceM < 40 && venuesOpened === 0) {
    flags.add('gave_up_early');
    anomalyScore += 18;
  }
  if (isTabExit && trailingIdleSeconds >= 8) {
    flags.add('idle_dropoff');
    anomalyScore += 14;
  }
  if (elevationSpikes.length > 0) {
    flags.add('elevation_glitch');
    anomalyScore += 28 + Math.min(20, elevationSpikes.length * 4);
  }
  if (fpsCount >= 10 && avgFps < 24) {
    flags.add('low_fps');
    anomalyScore += 15 + Math.round(Math.max(0, 24 - avgFps));
  }
  if (jsErrors > 0) {
    flags.add('js_error');
    anomalyScore += 40 + Math.min(20, jsErrors * 5);
  }
  if (wallHits >= 6) {
    flags.add('high_wall_hits');
    anomalyScore += 12 + Math.min(15, wallHits - 5);
  }
  if (minigameFailures >= 2) {
    flags.add('minigame_struggle');
    anomalyScore += 14;
  }
  if (meltdowns > 0) {
    flags.add('meltdown');
    anomalyScore += 10 * meltdowns;
  }

  if (!Number.isFinite(minLng)) {
    minLng = 0;
    maxLng = 0;
    minLat = 0;
    maxLat = 0;
  }

  return {
    frameCount,
    durationMs: Math.round(durationMs),
    distanceM: +distanceM.toFixed(1),
    maxSpeed: +maxSpeed.toFixed(2),
    avgSpeed: +avgSpeed.toFixed(2),
    avgFps: +avgFps.toFixed(1),
    minFps: +resolvedMinFps.toFixed(1),
    stuckSeconds,
    idleSeconds,
    trailingIdleSeconds,
    wallHits,
    venuesOpened,
    errandsDone,
    meltdowns,
    jsErrors,
    minigameFailures,
    startLng: +startLng.toFixed(6),
    startLat: +startLat.toFixed(6),
    endLng: +endLng.toFixed(6),
    endLat: +endLat.toFixed(6),
    minLng: +minLng.toFixed(6),
    maxLng: +maxLng.toFixed(6),
    minLat: +minLat.toFixed(6),
    maxLat: +maxLat.toFixed(6),
    stuckRegions: rawStuck.slice(0, 12),
    elevationSpikes: elevationSpikes.slice(0, 12),
    flags: Array.from(flags),
    anomalyScore: Math.min(100, Math.round(anomalyScore)),
  };
}

#!/usr/bin/env node
/**
 * Gameplay Track Triage Scanner
 *
 * Fetches anonymous 30-second gameplay tracks from the Worker API and outputs a
 * concise Markdown (or JSON) triage summary highlighting stuck hotspots,
 * elevation glitches, JS errors, low-FPS tracks, early give-ups, idle drop-offs,
 * low-action transit tracks, and unvisited venues—complete with direct /replay
 * links for an Antigravity Remote Agent (or human) to watch visually.
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const METERS_PER_DEG_LAT = 111132;
const METERS_PER_DEG_LNG = 84410;

function parseArgs(argv) {
  const args = {
    baseUrl: 'https://grandtheftstroller.com',
    sinceHours: 168,
    maxTracks: 200,
    maxDetails: 40,
    json: false,
    out: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--base-url' && argv[i + 1]) args.baseUrl = argv[++i].replace(/\/$/, '');
    else if (a === '--since-hours' && argv[i + 1]) args.sinceHours = Math.max(1, Number(argv[++i]) || 168);
    else if (a === '--max-tracks' && argv[i + 1]) args.maxTracks = Math.max(1, Math.min(200, Number(argv[++i]) || 200));
    else if (a === '--max-details' && argv[i + 1]) args.maxDetails = Math.max(1, Math.min(80, Number(argv[++i]) || 40));
    else if (a === '--json') args.json = true;
    else if (a === '--out' && argv[i + 1]) args.out = argv[++i];
  }
  return args;
}

function distM(lng1, lat1, lng2, lat2) {
  return Math.hypot((lng2 - lng1) * METERS_PER_DEG_LNG, (lat2 - lat1) * METERS_PER_DEG_LAT);
}

function findNearestVenue(venues, lng, lat) {
  let best = null;
  let bestDist = Infinity;
  for (const v of venues) {
    const d = distM(lng, lat, v.lng, v.lat);
    if (d < bestDist) {
      bestDist = d;
      best = v;
    }
  }
  return best ? { venue: best, distanceM: Math.round(bestDist) } : null;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  return res.json();
}

function clusterStuckRegions(details, venues) {
  const clusters = [];
  const CLUSTER_RADIUS_M = 30;

  for (const detail of details) {
    for (const r of detail.analysis?.stuckRegions ?? []) {
      let match = clusters.find((c) => distM(c.lng, c.lat, r.lng, r.lat) <= CLUSTER_RADIUS_M);
      if (!match) {
        const nearest = findNearestVenue(venues, r.lng, r.lat);
        match = {
          lng: r.lng,
          lat: r.lat,
          neighborhood: detail.neighborhood,
          nearestVenue: nearest?.venue?.name ?? null,
          nearestVenueDistM: nearest?.distanceM ?? null,
          occurrences: 0,
          totalStuckMs: 0,
          desktopCount: 0,
          mobileCount: 0,
          causes: {},
          sampleTrackId: detail.id,
          sampleTimeMs: r.startMs,
        };
        clusters.push(match);
      }
      match.occurrences += 1;
      match.totalStuckMs += r.durationMs;
      if (detail.deviceType === 'mobile') match.mobileCount += 1;
      else match.desktopCount += 1;
      match.causes[r.cause] = (match.causes[r.cause] ?? 0) + 1;
    }
  }

  clusters.sort((a, b) => b.totalStuckMs - a.totalStuckMs);
  return clusters.map((c) => {
    const topCause =
      Object.entries(c.causes).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'stalled';
    return { ...c, topCause };
  });
}

function renderMarkdown(summary) {
  const lines = [];
  lines.push(`# Gameplay Track Triage`);
  lines.push(``);
  lines.push(`- **Generated:** ${summary.generatedAt}`);
  lines.push(`- **Source:** ${summary.baseUrl} (last ${summary.sinceHours}h)`);
  lines.push(`- **Tracks:** ${summary.totalTracks} (${summary.desktopTracks} desktop / ${summary.mobileTracks} mobile)`);
  lines.push(`- **Stuck tracks:** ${summary.stuckTracks} | **Early give-ups:** ${summary.earlyGiveUps} | **Idle drop-offs:** ${summary.idleDropoffs}`);
  lines.push(``);

  lines.push(`## Stuck Hotspots`);
  if (summary.stuckClusters.length === 0) {
    lines.push(`None detected.`);
  } else {
    lines.push(`| Location | Hood | Cause | Count (D/M) | Stuck | Replay |`);
    lines.push(`| --- | --- | --- | --- | --- | --- |`);
    for (const sc of summary.stuckClusters.slice(0, 12)) {
      const loc = sc.nearestVenue
        ? `Near ${sc.nearestVenue} (${sc.nearestVenueDistM}m)`
        : `${sc.lat.toFixed(5)}, ${sc.lng.toFixed(5)}`;
      const link = `${summary.baseUrl}/replay?track=${sc.sampleTrackId}&t=${sc.sampleTimeMs}&autoplay=1&speed=2`;
      lines.push(`| ${loc} | ${sc.neighborhood} | \`${sc.topCause}\` | ${sc.occurrences} (${sc.desktopCount}/${sc.mobileCount}) | ${(sc.totalStuckMs / 1000).toFixed(1)}s | [Play](${link}) |`);
    }
  }
  lines.push(``);

  lines.push(`## Elevation Spikes, JS Errors & Low FPS`);
  lines.push(`- **Elevation spikes (|Δy| > 3.5m):** ${summary.elevationGlitches.length}`);
  for (const g of summary.elevationGlitches.slice(0, 8)) {
    const link = `${summary.baseUrl}/replay?track=${g.trackId}&t=${g.tMs}&autoplay=1&speed=2`;
    lines.push(`  - \`${g.trackId}\` (${g.neighborhood}): ${g.fromY}m → ${g.toY}m (Δ${g.deltaY}m) [Play](${link})`);
  }
  lines.push(`- **JS errors:** ${summary.jsErrors.length}`);
  for (const e of summary.jsErrors.slice(0, 8)) {
    lines.push(`  - \`${e.trackId}\` (${e.deviceType}): \`${e.message}\``);
  }
  lines.push(`- **Low FPS (<24 avg fps):** ${summary.lowFpsTracks.length}`);
  for (const z of summary.lowFpsTracks.slice(0, 8)) {
    lines.push(`  - \`${z.trackId}\` (${z.neighborhood}, ${z.deviceType}): ${z.avgFps} fps`);
  }
  lines.push(``);

  lines.push(`## Potential Boredom / Drop-Off Areas`);
  lines.push(`- **Low-action transit (>90m rolled, 0 venues/errands):** ${summary.deadTransitTracks.length}`);
  for (const dt of summary.deadTransitTracks.slice(0, 6)) {
    const link = `${summary.baseUrl}/replay?track=${dt.trackId}&t=0&autoplay=1&speed=2`;
    lines.push(`  - \`${dt.trackId}\` (${dt.neighborhood}, ${dt.deviceType}, ${dt.distanceM}m) [Play](${link})`);
  }
  lines.push(`- **Unvisited venues (in scanned details):** ${summary.unvisitedVenues.length}/${summary.totalVenues}`);
  if (summary.unvisitedVenues.length > 0) {
    lines.push(`  - Sample: ${summary.unvisitedVenues.slice(0, 12).map((v) => `${v.name} (${v.neighborhood})`).join(', ')}`);
  }
  lines.push(``);

  lines.push(`## Priority Tracks to Watch`);
  for (const t of summary.priorityTracks) {
    const flags = t.flags.length > 0 ? t.flags.join(', ') : 'baseline';
    const link = `${summary.baseUrl}/replay?track=${t.id}&t=${t.seekMs}&autoplay=1&speed=2`;
    lines.push(`- \`${t.id}\` (${t.deviceType}, ${t.neighborhood}, ${(t.durationMs / 1000).toFixed(1)}s, score ${t.anomalyScore}, ${flags}) — [Play](${link})`);
  }
  lines.push(``);
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv);
  const sinceMs = Date.now() - args.sinceHours * 3600_000;

  const [venuesRes, listRes] = await Promise.all([
    fetchJson(`${args.baseUrl}/api/venues`),
    fetchJson(`${args.baseUrl}/api/tracks?sort=anomaly&since=${sinceMs}&limit=${args.maxTracks}`),
  ]);

  const venues = venuesRes.venues ?? [];
  const summaries = listRes.tracks ?? [];

  let desktopTracks = 0;
  let mobileTracks = 0;
  let stuckTracks = 0;
  let earlyGiveUps = 0;
  let idleDropoffs = 0;

  for (const s of summaries) {
    if (s.deviceType === 'mobile') mobileTracks += 1;
    else desktopTracks += 1;
    if (s.stuckSeconds > 0) stuckTracks += 1;
    if ((s.flags ?? []).includes('gave_up_early')) earlyGiveUps += 1;
    if ((s.flags ?? []).includes('idle_dropoff')) idleDropoffs += 1;
  }

  const detailTargets = summaries.slice(0, args.maxDetails);
  const details = [];
  for (const s of detailTargets) {
    try {
      const d = await fetchJson(`${args.baseUrl}/api/tracks/${encodeURIComponent(s.id)}`);
      if (d.track) details.push(d.track);
    } catch (err) {
      console.error(`[audit] Failed to fetch ${s.id}: ${err.message}`);
    }
  }

  const stuckClusters = clusterStuckRegions(details, venues);
  const elevationGlitches = [];
  const jsErrors = [];
  const lowFpsTracks = [];
  const deadTransitTracks = [];
  const visitedVenueIds = new Set();

  for (const d of details) {
    for (const sp of d.analysis?.elevationSpikes ?? []) {
      elevationGlitches.push({ trackId: d.id, neighborhood: d.neighborhood, ...sp });
    }
    for (const evt of d.payload?.events ?? []) {
      if (evt.k === 'js_error') {
        jsErrors.push({
          trackId: d.id,
          deviceType: d.deviceType,
          message: evt.meta?.message ?? 'Unknown error',
        });
      } else if (evt.k === 'venue_open' && evt.meta?.venueId) {
        visitedVenueIds.add(evt.meta.venueId);
      }
    }
    if (d.avgFps > 0 && d.avgFps < 24) {
      lowFpsTracks.push({
        trackId: d.id,
        neighborhood: d.neighborhood,
        deviceType: d.deviceType,
        avgFps: d.avgFps,
      });
    }
    if (d.distanceM >= 90 && d.venuesOpened === 0 && d.errandsDone === 0) {
      deadTransitTracks.push({
        trackId: d.id,
        neighborhood: d.neighborhood,
        deviceType: d.deviceType,
        distanceM: d.distanceM,
      });
    }
  }

  const unvisitedVenues = venues
    .filter((v) => !visitedVenueIds.has(v.id))
    .map((v) => ({ id: v.id, name: v.name, neighborhood: v.neighborhood }));

  // Top 6 anomalous tracks + 2 recent/normal tracks as baseline
  const priority = [];
  const seen = new Set();
  for (const d of details.slice(0, 6)) {
    seen.add(d.id);
    const seekMs = d.analysis?.stuckRegions?.[0]?.startMs ?? d.analysis?.elevationSpikes?.[0]?.tMs ?? 0;
    priority.push({
      id: d.id,
      deviceType: d.deviceType,
      neighborhood: d.neighborhood,
      durationMs: d.durationMs,
      anomalyScore: d.anomalyScore,
      flags: d.flags ?? [],
      seekMs,
    });
  }
  for (const d of [...details].reverse()) {
    if (priority.length >= 8) break;
    if (seen.has(d.id)) continue;
    seen.add(d.id);
    priority.push({
      id: d.id,
      deviceType: d.deviceType,
      neighborhood: d.neighborhood,
      durationMs: d.durationMs,
      anomalyScore: d.anomalyScore,
      flags: d.flags ?? [],
      seekMs: 0,
    });
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    baseUrl: args.baseUrl,
    sinceHours: args.sinceHours,
    totalTracks: summaries.length,
    desktopTracks,
    mobileTracks,
    stuckTracks,
    earlyGiveUps,
    idleDropoffs,
    totalVenues: venues.length,
    stuckClusters,
    elevationGlitches,
    jsErrors,
    lowFpsTracks,
    deadTransitTracks,
    unvisitedVenues,
    priorityTracks: priority,
  };

  const output = args.json ? JSON.stringify(summary, null, 2) : renderMarkdown(summary);
  if (args.out) {
    await fs.mkdir(path.dirname(args.out), { recursive: true });
    await fs.writeFile(args.out, output, 'utf8');
  } else {
    console.log(output);
  }
}

main().catch((err) => {
  console.error('[audit] Fatal error:', err);
  process.exit(1);
});

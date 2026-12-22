import { DurableObject } from 'cloudflare:workers';
import { BROOKLYN_BOUNDS, NEIGHBORHOOD_BY_ID, VENUE_BY_ID } from '../../shared/brooklynData';
import { GEAR_BY_ID } from '../../shared/gear';
import {
  ALLOWED_EVENT_KINDS,
  ALLOWED_EVENT_META_KEYS,
  MAX_TRACK_DURATION_MS,
  TRACK_MAX_EVENTS,
  TRACK_MAX_FRAMES_SERVER,
  TRACK_MAX_PAYLOAD_BYTES,
  type DeviceType,
  type GameplayTrackPayload,
  type StoredTrackDetail,
  type StoredTrackSummary,
  type TrackAnomalyFlag,
  type TrackEndReason,
  type TrackEvent,
  type TrackEventKind,
  type TrackEventMeta,
  type TrackFrame,
} from '../../shared/telemetry';
import { analyzeTrack } from '../../shared/trackAnalysis';
import type { GearId, NeighborhoodId } from '../../shared/types';
import type { Env } from './BrooklynRoom';

const MAX_STORED_TRACKS = 2_000;
const VALID_END_REASONS: ReadonlySet<TrackEndReason> = new Set([
  'segment_full',
  'tab_close',
  'tab_hide',
  'manual',
]);
const VALID_DEVICES: ReadonlySet<DeviceType> = new Set(['desktop', 'mobile']);

function roundTo(n: number, places: number): number {
  const f = Math.pow(10, places);
  return Math.round(n * f) / f;
}

function clampNum(n: unknown, min: number, max: number, fallback = 0): number {
  const v = typeof n === 'number' ? n : Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function stripUrls(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\?[^\s]+/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 140);
}

function sanitizeTrackPayload(raw: unknown): GameplayTrackPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const deviceRaw = obj.deviceType;
  if (typeof deviceRaw !== 'string' || !VALID_DEVICES.has(deviceRaw as DeviceType)) {
    return null;
  }
  const deviceType = deviceRaw as DeviceType;

  const endReasonRaw = obj.endReason;
  const endReason: TrackEndReason =
    typeof endReasonRaw === 'string' && VALID_END_REASONS.has(endReasonRaw as TrackEndReason)
      ? (endReasonRaw as TrackEndReason)
      : 'manual';

  const nbRaw = obj.neighborhood;
  const neighborhood: NeighborhoodId =
    typeof nbRaw === 'string' && nbRaw in NEIGHBORHOOD_BY_ID
      ? (nbRaw as NeighborhoodId)
      : 'brooklyn-heights';

  const gearRaw = obj.gearId;
  const gearId: GearId =
    typeof gearRaw === 'string' && gearRaw in GEAR_BY_ID
      ? (gearRaw as GearId)
      : 'uppababy';

  if (!Array.isArray(obj.frames) || obj.frames.length === 0) return null;

  const minLng = BROOKLYN_BOUNDS.minLng - 0.02;
  const maxLng = BROOKLYN_BOUNDS.maxLng + 0.02;
  const minLat = BROOKLYN_BOUNDS.minLat - 0.02;
  const maxLat = BROOKLYN_BOUNDS.maxLat + 0.02;

  const cleanFrames: TrackFrame[] = [];
  let prevT = 0;
  for (let i = 0; i < obj.frames.length && cleanFrames.length < TRACK_MAX_FRAMES_SERVER; i++) {
    const f = obj.frames[i];
    if (!Array.isArray(f) || f.length < 13) continue;
    const rawT = Number(f[0]);
    if (!Number.isFinite(rawT) || rawT < 0 || rawT > MAX_TRACK_DURATION_MS) continue;
    const tMs = cleanFrames.length === 0 ? Math.round(rawT) : Math.max(prevT, Math.round(rawT));
    prevT = tMs;

    const lng = Number(f[1]);
    const lat = Number(f[2]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (lng < minLng || lng > maxLng || lat < minLat || lat > maxLat) continue;

    cleanFrames.push([
      tMs,
      roundTo(lng, 6),
      roundTo(lat, 6),
      roundTo(clampNum(f[3], -100, 100), 3),
      roundTo(clampNum(f[4], -80, 80), 2),
      roundTo(clampNum(f[5], -50, 200), 2),
      roundTo(clampNum(f[6], -200, 200), 2),
      roundTo(clampNum(f[7], -200, 200), 2),
      roundTo(clampNum(f[8], -720, 720), 1),
      roundTo(clampNum(f[9], 0, 89), 1),
      roundTo(clampNum(f[10], 8, 25, 20), 2),
      Math.max(0, Math.min(255, Math.floor(clampNum(f[11], 0, 255)))),
      Math.max(0, Math.min(0xffff, Math.floor(clampNum(f[12], 0, 0xffff)))),
      Math.round(clampNum(f[13], 0, 40)),
      Math.round(clampNum(f[14], 0, 100)),
      Math.round(clampNum(f[15], 0, 999_999)),
      Math.round(clampNum(f[16], 0, 240)),
    ]);
  }

  if (cleanFrames.length < 2) return null;

  const cleanEvents: TrackEvent[] = [];
  if (Array.isArray(obj.events)) {
    for (let i = 0; i < obj.events.length && cleanEvents.length < TRACK_MAX_EVENTS; i++) {
      const e = obj.events[i];
      if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
      const eo = e as Record<string, unknown>;
      const kind = eo.k;
      if (typeof kind !== 'string' || !ALLOWED_EVENT_KINDS.has(kind as TrackEventKind)) continue;
      const rawT = Number(eo.t);
      if (!Number.isFinite(rawT) || rawT < 0 || rawT > MAX_TRACK_DURATION_MS) continue;

      const cleanEvent: TrackEvent = {
        t: Math.round(rawT),
        k: kind as TrackEventKind,
      };
      if (typeof eo.lng === 'number' && Number.isFinite(eo.lng) && eo.lng >= minLng && eo.lng <= maxLng) {
        cleanEvent.lng = roundTo(eo.lng, 6);
      }
      if (typeof eo.lat === 'number' && Number.isFinite(eo.lat) && eo.lat >= minLat && eo.lat <= maxLat) {
        cleanEvent.lat = roundTo(eo.lat, 6);
      }
      if (eo.meta && typeof eo.meta === 'object' && !Array.isArray(eo.meta)) {
        const mo = eo.meta as Record<string, unknown>;
        const cleanMeta: TrackEventMeta = {};
        let hasMeta = false;
        for (const key of ALLOWED_EVENT_META_KEYS) {
          const val = mo[key];
          if (val === undefined || val === null) continue;
          if (key === 'ok') {
            if (typeof val === 'boolean') {
              cleanMeta.ok = val;
              hasMeta = true;
            }
          } else if (key === 'hits') {
            if (typeof val === 'number' && Number.isFinite(val)) {
              cleanMeta.hits = Math.round(clampNum(val, 0, 50));
              hasMeta = true;
            }
          } else if (key === 'venueId' && typeof val === 'string') {
            const trimmed = val.slice(0, 48);
            if (trimmed in VENUE_BY_ID || /^[a-z0-9_-]{1,48}$/i.test(trimmed)) {
              cleanMeta.venueId = trimmed;
              hasMeta = true;
            }
          } else if (key === 'neighborhood' && typeof val === 'string') {
            if (val in NEIGHBORHOOD_BY_ID) {
              cleanMeta.neighborhood = val as NeighborhoodId;
              hasMeta = true;
            }
          } else if (key === 'gearId' && typeof val === 'string') {
            if (val in GEAR_BY_ID) {
              cleanMeta.gearId = val as GearId;
              hasMeta = true;
            }
          } else if (key === 'message' && typeof val === 'string') {
            cleanMeta.message = stripUrls(val);
            hasMeta = true;
          } else if (typeof val === 'string') {
            const s = stripUrls(val).slice(0, 64);
            if (s) {
              (cleanMeta as Record<string, unknown>)[key] = s;
              hasMeta = true;
            }
          }
        }
        if (hasMeta) cleanEvent.meta = cleanMeta;
      }
      cleanEvents.push(cleanEvent);
    }
  }

  const lastFrameT = cleanFrames[cleanFrames.length - 1][0];
  const durationMs = Math.min(
    MAX_TRACK_DURATION_MS,
    Math.max(lastFrameT, Math.round(clampNum(obj.durationMs, 0, MAX_TRACK_DURATION_MS, lastFrameT))),
  );

  return {
    v: 1,
    deviceType,
    durationMs,
    endReason,
    neighborhood,
    gearId,
    frames: cleanFrames,
    events: cleanEvents,
  };
}

function rowToSummary(row: Record<string, unknown>): StoredTrackSummary {
  let flags: TrackAnomalyFlag[] = [];
  if (typeof row.flags_json === 'string') {
    try {
      const parsed = JSON.parse(row.flags_json);
      if (Array.isArray(parsed)) flags = parsed as TrackAnomalyFlag[];
    } catch {
      flags = [];
    }
  }
  return {
    id: String(row.id),
    createdAt: Number(row.created_at),
    deviceType: row.device_type === 'mobile' ? 'mobile' : 'desktop',
    durationMs: Number(row.duration_ms),
    endReason: (String(row.end_reason) as TrackEndReason) || 'manual',
    neighborhood: (String(row.neighborhood) as NeighborhoodId) || 'brooklyn-heights',
    gearId: (String(row.gear_id) as GearId) || 'uppababy',
    frameCount: Number(row.frame_count),
    distanceM: Number(row.distance_m),
    maxSpeed: Number(row.max_speed),
    avgFps: Number(row.avg_fps),
    stuckSeconds: Number(row.stuck_seconds),
    idleSeconds: Number(row.idle_seconds),
    wallHits: Number(row.wall_hits),
    venuesOpened: Number(row.venues_opened),
    errandsDone: Number(row.errands_done),
    meltdowns: Number(row.meltdowns),
    jsErrors: Number(row.js_errors),
    startLng: Number(row.start_lng),
    startLat: Number(row.start_lat),
    endLng: Number(row.end_lng),
    endLat: Number(row.end_lat),
    minLng: Number(row.min_lng),
    maxLng: Number(row.max_lng),
    minLat: Number(row.min_lat),
    maxLat: Number(row.max_lat),
    anomalyScore: Number(row.anomaly_score),
    flags,
  };
}

export class TelemetryStore extends DurableObject<Env> {
  private schemaReady = false;

  private ensureSchema(): void {
    if (this.schemaReady) return;
    const sql = this.ctx.storage.sql;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS tracks (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        device_type TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        end_reason TEXT NOT NULL,
        neighborhood TEXT NOT NULL,
        gear_id TEXT NOT NULL,
        frame_count INTEGER NOT NULL,
        distance_m REAL NOT NULL,
        max_speed REAL NOT NULL,
        avg_fps REAL NOT NULL,
        stuck_seconds REAL NOT NULL,
        idle_seconds REAL NOT NULL,
        wall_hits INTEGER NOT NULL,
        venues_opened INTEGER NOT NULL,
        errands_done INTEGER NOT NULL,
        meltdowns INTEGER NOT NULL,
        js_errors INTEGER NOT NULL,
        start_lng REAL NOT NULL,
        start_lat REAL NOT NULL,
        end_lng REAL NOT NULL,
        end_lat REAL NOT NULL,
        min_lng REAL NOT NULL,
        max_lng REAL NOT NULL,
        min_lat REAL NOT NULL,
        max_lat REAL NOT NULL,
        anomaly_score INTEGER NOT NULL,
        flags_json TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_tracks_created ON tracks (created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tracks_anomaly ON tracks (anomaly_score DESC, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tracks_device ON tracks (device_type, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_tracks_neighborhood ON tracks (neighborhood, created_at DESC);
    `);
    this.schemaReady = true;
  }

  async fetch(request: Request): Promise<Response> {
    this.ensureSchema();
    const url = new URL(request.url);

    if (url.pathname === '/internal/tracks' && request.method === 'POST') {
      return this.handleIngestTrack(request);
    }

    if (url.pathname === '/internal/tracks' && request.method === 'GET') {
      return this.handleListTracks(url);
    }

    if (url.pathname.startsWith('/internal/tracks/') && request.method === 'GET') {
      const id = decodeURIComponent(url.pathname.slice('/internal/tracks/'.length));
      return this.handleGetTrack(id);
    }

    return Response.json({ error: 'Not found' }, { status: 404 });
  }

  private async handleIngestTrack(request: Request): Promise<Response> {
    const rawBody = await request.text();
    if (rawBody.length === 0) {
      return Response.json({ ok: false, error: 'Empty body' }, { status: 400 });
    }
    if (rawBody.length > TRACK_MAX_PAYLOAD_BYTES + 6_000) {
      return Response.json({ ok: false, error: 'Payload too large (max 64KB)' }, { status: 413 });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return Response.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
    }

    const clean = sanitizeTrackPayload(parsed);
    if (!clean) {
      return Response.json({ ok: false, error: 'Invalid track payload' }, { status: 400 });
    }

    const analysis = analyzeTrack(clean);
    const id = `trk_${crypto.randomUUID().replace(/-/g, '').slice(0, 14)}`;
    // Round timestamp down to whole second to prevent fine-grained timing correlation
    const createdAt = Math.floor(Date.now() / 1000) * 1000;
    const payloadJson = JSON.stringify(clean);
    const flagsJson = JSON.stringify(analysis.flags);

    const sql = this.ctx.storage.sql;
    this.ctx.storage.transactionSync(() => {
      sql.exec(
        `INSERT INTO tracks (
          id, created_at, device_type, duration_ms, end_reason, neighborhood, gear_id,
          frame_count, distance_m, max_speed, avg_fps, stuck_seconds, idle_seconds,
          wall_hits, venues_opened, errands_done, meltdowns, js_errors,
          start_lng, start_lat, end_lng, end_lat, min_lng, max_lng, min_lat, max_lat,
          anomaly_score, flags_json, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        createdAt,
        clean.deviceType,
        analysis.durationMs,
        clean.endReason,
        clean.neighborhood,
        clean.gearId,
        analysis.frameCount,
        analysis.distanceM,
        analysis.maxSpeed,
        analysis.avgFps,
        analysis.stuckSeconds,
        analysis.idleSeconds,
        analysis.wallHits,
        analysis.venuesOpened,
        analysis.errandsDone,
        analysis.meltdowns,
        analysis.jsErrors,
        analysis.startLng,
        analysis.startLat,
        analysis.endLng,
        analysis.endLat,
        analysis.minLng,
        analysis.maxLng,
        analysis.minLat,
        analysis.maxLat,
        analysis.anomalyScore,
        flagsJson,
        payloadJson,
      );

      // Keep the latest MAX_STORED_TRACKS tracks
      const countRow = sql.exec(`SELECT COUNT(*) AS cnt FROM tracks`).one();
      const total = Number(countRow?.cnt ?? 0);
      if (total > MAX_STORED_TRACKS) {
        sql.exec(
          `DELETE FROM tracks WHERE id IN (
            SELECT id FROM tracks ORDER BY created_at ASC LIMIT ?
          )`,
          total - MAX_STORED_TRACKS,
        );
      }
    });

    return Response.json(
      {
        ok: true,
        id,
        durationMs: analysis.durationMs,
        frameCount: analysis.frameCount,
        anomalyScore: analysis.anomalyScore,
        flags: analysis.flags,
      },
      { status: 201 },
    );
  }

  private handleListTracks(url: URL): Response {
    const sql = this.ctx.storage.sql;
    const where: string[] = [];
    const params: Array<string | number> = [];

    const device = url.searchParams.get('device');
    if (device === 'desktop' || device === 'mobile') {
      where.push('device_type = ?');
      params.push(device);
    }

    const neighborhood = url.searchParams.get('neighborhood');
    if (neighborhood && neighborhood in NEIGHBORHOOD_BY_ID) {
      where.push('neighborhood = ?');
      params.push(neighborhood);
    }

    const flag = url.searchParams.get('flag');
    if (flag && /^[a-z_]{2,32}$/.test(flag)) {
      where.push('flags_json LIKE ?');
      params.push(`%"${flag}"%`);
    }

    const minAnomalyRaw = url.searchParams.get('minAnomaly');
    if (minAnomalyRaw !== null && minAnomalyRaw !== '') {
      where.push('anomaly_score >= ?');
      params.push(clampNum(minAnomalyRaw, 0, 100, 0));
    }

    const sinceRaw = url.searchParams.get('since');
    if (sinceRaw !== null && sinceRaw !== '') {
      const since = Number(sinceRaw);
      if (Number.isFinite(since) && since > 0) {
        where.push('created_at >= ?');
        params.push(Math.floor(since));
      }
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const sortParam = url.searchParams.get('sort') || 'recent';
    const orderSql =
      sortParam === 'anomaly'
        ? 'ORDER BY anomaly_score DESC, created_at DESC'
        : sortParam === 'stuck'
          ? 'ORDER BY stuck_seconds DESC, created_at DESC'
          : 'ORDER BY created_at DESC';

    const limit = Math.round(clampNum(url.searchParams.get('limit'), 1, 200, 50));
    const offset = Math.round(clampNum(url.searchParams.get('offset'), 0, 100_000, 0));

    const countRow = sql
      .exec(`SELECT COUNT(*) AS cnt FROM tracks ${whereSql}`, ...params)
      .one();
    const total = Number(countRow?.cnt ?? 0);

    const rows = sql
      .exec(
        `SELECT
          id, created_at, device_type, duration_ms, end_reason, neighborhood, gear_id,
          frame_count, distance_m, max_speed, avg_fps, stuck_seconds, idle_seconds,
          wall_hits, venues_opened, errands_done, meltdowns, js_errors,
          start_lng, start_lat, end_lng, end_lat, min_lng, max_lng, min_lat, max_lat,
          anomaly_score, flags_json
        FROM tracks ${whereSql} ${orderSql} LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      )
      .toArray();

    return Response.json({
      tracks: rows.map((r) => rowToSummary(r as Record<string, unknown>)),
      total,
      limit,
      offset,
    });
  }

  private handleGetTrack(id: string): Response {
    if (!id || !/^trk_[a-z0-9]{6,32}$/i.test(id)) {
      return Response.json({ error: 'Invalid track ID' }, { status: 400 });
    }
    const sql = this.ctx.storage.sql;
    const rows = sql
      .exec(`SELECT * FROM tracks WHERE id = ? LIMIT 1`, id)
      .toArray();
    if (rows.length === 0) {
      return Response.json({ error: 'Track not found' }, { status: 404 });
    }
    const row = rows[0] as Record<string, unknown>;
    const summary = rowToSummary(row);
    const payload = JSON.parse(String(row.payload_json)) as GameplayTrackPayload;
    const analysis = analyzeTrack(payload);
    const detail: StoredTrackDetail = {
      ...summary,
      payload,
      analysis,
    };
    return Response.json({ track: detail });
  }
}

import { NEIGHBORHOODS, VENUES } from '../../shared/brooklynData';
import type {
  BuildingRecord,
  BuildingStyle,
  LeaderboardEntry,
  RoofShape,
} from '../../shared/types';
import { BrooklynRoom, type Env } from './BrooklynRoom';
import { TelemetryStore } from './TelemetryStore';

export { BrooklynRoom, TelemetryStore };

const BUILDING_CACHE_MAX = 40;
const buildingCache = new Map<string, BuildingRecord[]>();

function round6(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

const EXCLUDED_BINS = new Set<string>(['3426897']);

const LANDMARK_OVERRIDES: Record<string, { style: BuildingStyle; roofShape: RoofShape }> = {
  '3398150': { style: 'glass_tower', roofShape: 'flat' },
  '3397447': { style: 'glass_tower', roofShape: 'flat' },
  '3391008': { style: 'glass_tower', roofShape: 'flat' },
  '3413765': { style: 'glass_tower', roofShape: 'flat' },
  '3062358': { style: 'concrete_loft', roofShape: 'flat' },
  '3059506': { style: 'concrete_loft', roofShape: 'flat' },
  '3062888': { style: 'concrete_loft', roofShape: 'flat' },
  '3418297': { style: 'glass_tower', roofShape: 'flat' },
  '3425676': { style: 'glass_tower', roofShape: 'flat' },
  '3396741': { style: 'loft_brick', roofShape: 'flat' },
  '3425680': { style: 'glass_tower', roofShape: 'flat' },
  '3429925': { style: 'white_precast', roofShape: 'flat' },
  '3387992': { style: 'loft_brick', roofShape: 'flat' },
  '3387990': { style: 'loft_brick', roofShape: 'flat' },
  '3387991': { style: 'loft_brick', roofShape: 'flat' },
  '3335796': { style: 'industrial', roofShape: 'flat' },
  '3425049': { style: 'white_precast', roofShape: 'flat' },
  '3425050': { style: 'white_precast', roofShape: 'flat' },
  '3425051': { style: 'glass_tower', roofShape: 'flat' },
  '3424711': { style: 'loft_brick', roofShape: 'flat' },
};

function classifyBuildingRecord(
  bin: string,
  year: number,
  heightMeters: number,
  lat: number,
  lng: number,
): { floors: number; style: BuildingStyle; roofShape: RoofShape; storefront: boolean } {
  const hash = hashString(bin);
  const bucket = hash % 100;
  const floors = Math.max(1, Math.min(60, Math.round(heightMeters / 3.4)));
  const isWbWaterfront = lat >= 40.706 && lat <= 40.726 && Number.isFinite(lng) && lng <= -73.957;

  const override = LANDMARK_OVERRIDES[bin];
  let style: BuildingStyle;
  let roofShape: RoofShape;

  if (override) {
    style = override.style;
    roofShape = override.roofShape;
  } else {
    if (isWbWaterfront && year > 0 && year <= 1945 && heightMeters >= 16) {
      style = bucket < 52 ? 'concrete_loft' : 'industrial';
    } else if (year > 0 && year <= 1945 && heightMeters >= 32) {
      style = lat >= 40.706 ? (bucket < 55 ? 'concrete_loft' : 'industrial') : 'prewar_apt';
    } else if (isWbWaterfront && (year >= 2000 || (year === 0 && heightMeters >= 20) || heightMeters >= 32)) {
      if (heightMeters >= 34) {
        style = bucket < 55 ? 'glass_tower' : bucket < 80 ? 'white_precast' : 'modern';
      } else if (heightMeters >= 13) {
        style = bucket < 45 ? 'loft_brick' : bucket < 75 ? 'modern' : 'white_precast';
      } else {
        style = bucket < 55 ? 'loft_brick' : 'modern';
      }
    } else if (year >= 1998 || heightMeters >= 32) {
      style = 'modern';
    } else if (lat >= 40.706 && year <= 1965 && heightMeters >= 12) {
      style = isWbWaterfront && bucket < 35 ? 'concrete_loft' : bucket < 72 ? 'industrial' : bucket < 88 ? 'prewar_apt' : 'federal_brick';
    } else if (floors <= 2.5 && heightMeters < 10.5) {
      style = 'clapboard';
    } else if (heightMeters >= 16 && floors >= 5) {
      style = bucket < 68 ? 'prewar_apt' : bucket < 86 ? 'civic' : 'modern';
    } else if (lat >= 40.706) {
      style =
        bucket < 30
          ? 'federal_brick'
          : bucket < 55
            ? 'industrial'
            : bucket < 75
              ? 'prewar_apt'
              : bucket < 88
                ? 'clapboard'
                : 'brownstone';
    } else if (year > 0 && year <= 1905) {
      style =
        bucket < 50
          ? 'brownstone'
          : bucket < 74
            ? 'limestone'
            : bucket < 92
              ? 'federal_brick'
              : 'clapboard';
    } else {
      style =
        bucket < 38
          ? 'brownstone'
          : bucket < 66
            ? 'federal_brick'
            : bucket < 82
              ? 'limestone'
              : bucket < 93
                ? 'prewar_apt'
                : 'clapboard';
    }

    const isFlatModernOrIndustrial =
      style === 'modern' ||
      style === 'glass_tower' ||
      style === 'white_precast' ||
      style === 'loft_brick' ||
      style === 'industrial' ||
      style === 'concrete_loft';

    if (style === 'civic' && hash % 4 === 0) {
      roofShape = 'spire';
    } else if (isFlatModernOrIndustrial) {
      roofShape = 'flat';
    } else if (
      (style === 'prewar_apt' || style === 'civic' || style === 'limestone' || style === 'brownstone') &&
      (year === 0 || year <= 1960) &&
      heightMeters >= 22 &&
      floors >= 6
    ) {
      roofShape = 'setback';
    } else if (style === 'clapboard' && heightMeters < 11.5) {
      roofShape = 'gabled';
    } else if (
      (style === 'brownstone' || style === 'limestone') &&
      year > 0 &&
      year <= 1885 &&
      hash % 3 === 0
    ) {
      roofShape = 'mansard';
    } else {
      roofShape = 'flat';
    }
  }

  // Deterministic ground-floor retail heuristic when PLUTO isn't joined live
  const storefront =
    style === 'modern' ||
    style === 'glass_tower' ||
    style === 'white_precast' ||
    style === 'loft_brick' ||
    style === 'industrial' ||
    style === 'concrete_loft' ||
    (style === 'prewar_apt' && hash % 3 === 0) ||
    (lat >= 40.706 && hash % 2 === 0) ||
    hash % 5 === 0;

  return { floors, style, roofShape, storefront };
}

interface RawNycFeature {
  type: 'Feature';
  properties?: {
    bin?: string | null;
    name?: string | null;
    height_roof?: string | number | null;
    ground_elevation?: string | number | null;
    construction_year?: string | number | null;
  };
  geometry?: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][] | number[][][][];
  } | null;
}

async function fetchNycBuildings(
  minLng: number,
  minLat: number,
  maxLng: number,
  maxLat: number,
): Promise<BuildingRecord[]> {
  const key = `${minLng.toFixed(4)},${minLat.toFixed(4)},${maxLng.toFixed(4)},${maxLat.toFixed(4)}`;
  const cached = buildingCache.get(key);
  if (cached) {
    // Refresh LRU position
    buildingCache.delete(key);
    buildingCache.set(key, cached);
    return cached;
  }

  const where = `within_box(the_geom, ${maxLat.toFixed(5)}, ${minLng.toFixed(5)}, ${minLat.toFixed(5)}, ${maxLng.toFixed(5)})`;
  const upstreamUrl = new URL('https://data.cityofnewyork.us/resource/5zhs-2jue.geojson');
  upstreamUrl.searchParams.set(
    '$select',
    'the_geom,height_roof,ground_elevation,construction_year,name,bin',
  );
  upstreamUrl.searchParams.set('$limit', '1000');
  upstreamUrl.searchParams.set('$where', where);

  const res = await fetch(upstreamUrl.toString(), {
    headers: { Accept: 'application/geo+json, application/json' },
  });
  if (!res.ok) {
    throw new Error(`NYC Open Data returned ${res.status}`);
  }

  const geojson = (await res.json()) as { features?: RawNycFeature[] };
  const features = geojson.features ?? [];
  const buildings: BuildingRecord[] = [];

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    if (!f.geometry) continue;

    const props = f.properties ?? {};
    const rawFeet = Number(props.height_roof);
    const height = Number.isFinite(rawFeet) && rawFeet > 0
      ? Math.max(4, Math.min(180, +(rawFeet * 0.3048).toFixed(2)))
      : 12;
    const rawElev = Number(props.ground_elevation);
    const groundElev = Number.isFinite(rawElev) && rawElev > 0
      ? Math.max(0, Math.min(80, +(rawElev * 0.3048).toFixed(2)))
      : undefined;
    const rawYear = parseInt(String(props.construction_year ?? ''), 10);
    const year = Number.isFinite(rawYear) && rawYear > 1700 ? rawYear : 0;
    const baseId = props.bin ? String(props.bin) : `b-${key}-${i}`;
    if (EXCLUDED_BINS.has(baseId)) continue;

    const polygons: number[][][][] =
      f.geometry.type === 'MultiPolygon'
        ? (f.geometry.coordinates as number[][][][])
        : [f.geometry.coordinates as number[][][]];

    for (let pIdx = 0; pIdx < polygons.length; pIdx++) {
      const poly = polygons[pIdx];
      if (!poly || !poly[0] || poly[0].length < 4) continue;

      const rings = poly.map((ring) =>
        ring.map((pt) => [round6(pt[0]), round6(pt[1])]),
      );
      const id = polygons.length > 1 ? `${baseId}-${pIdx}` : baseId;
      if (EXCLUDED_BINS.has(id)) continue;
      const sampleLng = rings[0][0][0];
      const sampleLat = rings[0][0][1];
      const { floors, style, roofShape, storefront } = classifyBuildingRecord(
        id,
        year,
        height,
        sampleLat,
        sampleLng,
      );
      buildings.push({
        id,
        height,
        ...(groundElev !== undefined ? { groundElev } : {}),
        year,
        floors,
        style,
        roofShape,
        storefront,
        name: props.name ? String(props.name) : null,
        rings,
      });
    }
  }

  buildingCache.set(key, buildings);
  if (buildingCache.size > BUILDING_CACHE_MAX) {
    const oldest = buildingCache.keys().next().value;
    if (oldest !== undefined) buildingCache.delete(oldest);
  }

  return buildings;
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function getRoomStub(env: Env, roomName: string) {
  const cleanRoom = roomName.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'brooklyn-main';
  const id = env.BROOKLYN_ROOM.idFromName(cleanRoom);
  return env.BROOKLYN_ROOM.get(id);
}

function getTelemetryStub(env: Env) {
  const id = env.TELEMETRY_STORE.idFromName('global');
  return env.TELEMETRY_STORE.get(id);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return withCors(new Response(null, { status: 204 }));
    }

    const roomName = url.searchParams.get('room') || 'brooklyn-main';

    // Real-time WebSocket upgrade -> BrooklynRoom Durable Object
    if (url.pathname === '/api/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket upgrade', { status: 426 });
      }
      const stub = getRoomStub(env, roomName);
      return stub.fetch(request);
    }

    if (url.pathname === '/api/health') {
      const stub = getRoomStub(env, roomName);
      const statsRes = await stub.fetch('https://room/internal/stats');
      const stats = (await statsRes.json()) as {
        playersOnline: number;
        hotSpotVenueId: string;
        hotSpotExpiresAt: number;
      };
      return withCors(
        Response.json({
          ok: true,
          worker: 'cloudflare-workers-do',
          room: roomName,
          ...stats,
        }),
      );
    }

    if (url.pathname === '/api/venues') {
      return withCors(
        Response.json({
          neighborhoods: NEIGHBORHOODS,
          venues: VENUES,
        }),
      );
    }

    if (url.pathname === '/api/buildings' && request.method === 'GET') {
      const minLng = Number(url.searchParams.get('minLng'));
      const minLat = Number(url.searchParams.get('minLat'));
      const maxLng = Number(url.searchParams.get('maxLng'));
      const maxLat = Number(url.searchParams.get('maxLat'));

      if (
        !Number.isFinite(minLng) ||
        !Number.isFinite(minLat) ||
        !Number.isFinite(maxLng) ||
        !Number.isFinite(maxLat) ||
        maxLng <= minLng ||
        maxLat <= minLat
      ) {
        return withCors(
          Response.json({ error: 'Invalid bounding box parameters' }, { status: 400 }),
        );
      }

      // Clamp span to max 0.008 deg to keep NYC Open Data queries snappy
      const midLng = (minLng + maxLng) / 2;
      const midLat = (minLat + maxLat) / 2;
      const halfLng = Math.min(0.004, (maxLng - minLng) / 2);
      const halfLat = Math.min(0.004, (maxLat - minLat) / 2);

      try {
        const buildings = await fetchNycBuildings(
          midLng - halfLng,
          midLat - halfLat,
          midLng + halfLng,
          midLat + halfLat,
        );
        const res = Response.json({ buildings });
        res.headers.set('Cache-Control', 'public, max-age=86400');
        return withCors(res);
      } catch (err) {
        return withCors(
          Response.json(
            {
              error: 'Upstream buildings fetch failed',
              detail: err instanceof Error ? err.message : String(err),
              buildings: [],
            },
            { status: 502 },
          ),
        );
      }
    }

    if (url.pathname === '/api/leaderboard' && request.method === 'GET') {
      const stub = getRoomStub(env, roomName);
      const res = await stub.fetch('https://room/internal/leaderboard');
      return withCors(res);
    }

    if (url.pathname === '/api/score' && request.method === 'POST') {
      let body: Partial<LeaderboardEntry>;
      try {
        body = (await request.json()) as Partial<LeaderboardEntry>;
      } catch {
        return withCors(Response.json({ ok: false, error: 'Invalid JSON' }, { status: 400 }));
      }
      if (!body.name || typeof body.score !== 'number') {
        return withCors(
          Response.json({ ok: false, error: 'Missing name or score' }, { status: 400 }),
        );
      }
      const stub = getRoomStub(env, roomName);
      const res = await stub.fetch('https://room/internal/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return withCors(res);
    }

    // Anonymous 30s gameplay track ingestion & listing
    if (url.pathname === '/api/tracks' && request.method === 'POST') {
      const contentType = (request.headers.get('Content-Type') || '').toLowerCase();
      if (
        contentType &&
        !contentType.includes('application/json') &&
        !contentType.includes('text/plain')
      ) {
        return withCors(
          Response.json({ ok: false, error: 'Unsupported Content-Type' }, { status: 415 }),
        );
      }
      const bodyText = await request.text();
      const stub = getTelemetryStub(env);
      const res = await stub.fetch('https://telemetry/internal/tracks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyText,
      });
      return withCors(res);
    }

    if (url.pathname === '/api/tracks' && request.method === 'GET') {
      const stub = getTelemetryStub(env);
      const res = await stub.fetch(`https://telemetry/internal/tracks${url.search}`);
      return withCors(res);
    }

    if (url.pathname.startsWith('/api/tracks/') && request.method === 'GET') {
      const id = url.pathname.slice('/api/tracks/'.length);
      const stub = getTelemetryStub(env);
      const res = await stub.fetch(
        `https://telemetry/internal/tracks/${encodeURIComponent(id)}`,
      );
      return withCors(res);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response('Grand Theft Stroller API ready', { status: 200 });
  },
} satisfies ExportedHandler<Env>;

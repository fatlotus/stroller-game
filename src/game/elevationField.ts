import type maplibregl from 'maplibre-gl';
import { METERS_PER_DEG_LAT, METERS_PER_DEG_LNG } from '../../shared/brooklynData';
import { WATERFRONT_PIER_ZONES } from '../map/brooklynWaterfront';

export const TERRAIN_EXAGGERATION = 1.4;

export const PROMENADE_DECK_Y = 24.5;
const PROMENADE_FULL_RADIUS_M = 7.0;
const PROMENADE_OUTER_RADIUS_M = 13.0;
const PROMENADE_MIN_TERRAIN_Y = 12.0;
const SLOPE_HALF_SPAN_M = 3.5;
const SLOPE_SPAN_M = SLOPE_HALF_SPAN_M * 2.0;
const MAX_PITCH_RAD = 0.28;

function pointInLngLatPolygon(
  lng: number,
  lat: number,
  poly: ReadonlyArray<readonly [number, number]>,
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

// Brooklyn Heights Promenade centerline (WGS84 [lng, lat])
const PROMENADE_CENTERLINE: ReadonlyArray<readonly [number, number]> = [
  [-73.9971, 40.6929],
  [-73.9967, 40.6946],
  [-73.9962, 40.6964],
  [-73.9958, 40.6980],
  [-73.9954, 40.6994],
];

const REF_LNG = PROMENADE_CENTERLINE[0][0];
const REF_LAT = PROMENADE_CENTERLINE[0][1];

const PROMENADE_LOCAL_SEGMENTS: ReadonlyArray<{
  ax: number;
  ay: number;
  bx: number;
  by: number;
  lenSq: number;
}> = (() => {
  const pts = PROMENADE_CENTERLINE.map(([lng, lat]) => ({
    x: (lng - REF_LNG) * METERS_PER_DEG_LNG,
    y: (lat - REF_LAT) * METERS_PER_DEG_LAT,
  }));
  const segs: Array<{ ax: number; ay: number; bx: number; by: number; lenSq: number }> = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    segs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, lenSq: dx * dx + dy * dy });
  }
  return segs;
})();

function distanceToPromenadeMeters(lng: number, lat: number): number {
  const px = (lng - REF_LNG) * METERS_PER_DEG_LNG;
  const py = (lat - REF_LAT) * METERS_PER_DEG_LAT;
  let minDistSq = Infinity;

  for (let i = 0; i < PROMENADE_LOCAL_SEGMENTS.length; i++) {
    const s = PROMENADE_LOCAL_SEGMENTS[i];
    const dx = s.bx - s.ax;
    const dy = s.by - s.ay;
    let t = 0;
    if (s.lenSq > 1e-9) {
      t = ((px - s.ax) * dx + (py - s.ay) * dy) / s.lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const cx = s.ax + dx * t;
    const cy = s.ay + dy * t;
    const dSq = (px - cx) * (px - cx) + (py - cy) * (py - cy);
    if (dSq < minDistSq) minDistSq = dSq;
  }

  return Math.sqrt(minDistSq);
}

export class ElevationField {
  private static readonly CACHE_MAX = 32768;
  private map: maplibregl.Map | null = null;
  private fallbackLookup: ((lng: number, lat: number) => number | null) | null = null;
  private elevCache = new Map<number, number>();
  private fallbackCache = new Map<number, number>();

  public attachMap(map: maplibregl.Map): void {
    this.map = map;
  }

  public setFallbackLookup(fn: (lng: number, lat: number) => number | null): void {
    this.fallbackLookup = fn;
    this.fallbackCache.clear();
  }

  public clearCache(): void {
    this.elevCache.clear();
    this.fallbackCache.clear();
  }

  public getTerrainY(lng: number, lat: number): number {
    const klng = Math.round(lng * 60000);
    const klat = Math.round(lat * 60000);
    const key = (klng + 10800000) * 16777216 + (klat + 5400000);

    const cached = this.elevCache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    if (this.map) {
      try {
        const val = this.map.queryTerrainElevation([lng, lat]);
        if (val !== null && Number.isFinite(val)) {
          const elev = Math.max(0, val);
          if (this.elevCache.size >= ElevationField.CACHE_MAX) {
            this.elevCache.clear();
          }
          this.elevCache.set(key, elev);
          return elev;
        }
      } catch {
        // Terrain source may not be ready yet; fall back to lookup.
      }
    }

    const fbCached = this.fallbackCache.get(key);
    if (fbCached !== undefined) {
      return fbCached;
    }

    if (this.fallbackLookup) {
      const val = this.fallbackLookup(lng, lat);
      if (val !== null && Number.isFinite(val)) {
        const elev = Math.max(0, val * TERRAIN_EXAGGERATION);
        if (this.fallbackCache.size >= ElevationField.CACHE_MAX) {
          this.fallbackCache.clear();
        }
        this.fallbackCache.set(key, elev);
        return elev;
      }
    }

    if (this.fallbackCache.size >= ElevationField.CACHE_MAX) {
      this.fallbackCache.clear();
    }
    this.fallbackCache.set(key, 0);
    return 0;
  }

  public getPierDeckY(lng: number, lat: number): number | null {
    for (let i = 0; i < WATERFRONT_PIER_ZONES.length; i++) {
      const zone = WATERFRONT_PIER_ZONES[i];
      if (pointInLngLatPolygon(lng, lat, zone.polygon)) {
        return zone.deckY;
      }
    }
    return null;
  }

  public isOnPromenadeDeck(lng: number, lat: number): boolean {
    return distanceToPromenadeMeters(lng, lat) < PROMENADE_OUTER_RADIUS_M;
  }

  public getPlayerGroundY(lng: number, lat: number): number {
    const terrainY = this.getTerrainY(lng, lat);
    const pierY = this.getPierDeckY(lng, lat);
    const baseSurfaceY = pierY !== null ? Math.max(terrainY, pierY) : terrainY;
    if (terrainY <= PROMENADE_MIN_TERRAIN_Y) {
      return baseSurfaceY;
    }

    const dist = distanceToPromenadeMeters(lng, lat);
    if (dist >= PROMENADE_OUTER_RADIUS_M) {
      return baseSurfaceY;
    }
    if (dist <= PROMENADE_FULL_RADIUS_M) {
      return PROMENADE_DECK_Y;
    }

    const u =
      (PROMENADE_OUTER_RADIUS_M - dist) /
      (PROMENADE_OUTER_RADIUS_M - PROMENADE_FULL_RADIUS_M);
    const weight = u * u * (3 - 2 * u);
    return baseSurfaceY + (PROMENADE_DECK_Y - baseSurfaceY) * weight;
  }

  public getForwardSlope(
    lng: number,
    lat: number,
    headingRad: number,
  ): { pitchRad: number; grade: number } {
    const dLng = (Math.sin(headingRad) * SLOPE_HALF_SPAN_M) / METERS_PER_DEG_LNG;
    const dLat = (Math.cos(headingRad) * SLOPE_HALF_SPAN_M) / METERS_PER_DEG_LAT;

    const yAhead = this.getPlayerGroundY(lng + dLng, lat + dLat);
    const yBehind = this.getPlayerGroundY(lng - dLng, lat - dLat);
    const dy = yAhead - yBehind;
    const grade = dy / SLOPE_SPAN_M;
    const pitchRad = Math.max(-MAX_PITCH_RAD, Math.min(MAX_PITCH_RAD, Math.atan2(dy, SLOPE_SPAN_M)));

    return { pitchRad, grade };
  }
}

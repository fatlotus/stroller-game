import type maplibregl from 'maplibre-gl';
import { METERS_PER_DEG_LAT, METERS_PER_DEG_LNG } from '../../shared/brooklynData';
import {
  PROMENADE_DECK_Y,
  STAIR_BOTTOM_U,
  STAIR_TOP_U,
  findPromenadeStair,
  getPromenadeLateralOffset,
  isInsidePromenadeEntrance,
} from '../map/bqePromenade';
import { WATERFRONT_PIER_ZONES } from '../map/brooklynWaterfront';

export { PROMENADE_DECK_Y };
export const TERRAIN_EXAGGERATION = 1.0;

const PROMENADE_FULL_RADIUS_M = 10.0;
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
    // Quantize to ~7-9m cells to minimize expensive MapLibre queryTerrainElevation() calls
    const klng = Math.round(lng * 12000);
    const klat = Math.round(lat * 12000);
    const key = (klng + 2160000) * 4194304 + (klat + 1080000);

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
    const proj = getPromenadeLateralOffset(lng, lat);
    return proj.inSpan && proj.u >= -8.0 && proj.u <= 4.2;
  }

  public getPromenadeStairName(lng: number, lat: number, canClimbStairs: boolean): string | null {
    if (!canClimbStairs) return null;
    const proj = getPromenadeLateralOffset(lng, lat);
    if (!proj.inSpan || proj.u < 3.6 || proj.u > STAIR_BOTTOM_U + 0.5) return null;
    const st = findPromenadeStair(proj.s, 0.45);
    return st ? st.name : null;
  }

  public getPlayerGroundY(lng: number, lat: number, canClimbStairs = false): number {
    const terrainY = this.getTerrainY(lng, lat);
    const pierY = this.getPierDeckY(lng, lat);
    const baseSurfaceY = pierY !== null ? Math.max(terrainY, pierY) : terrainY;

    const proj = getPromenadeLateralOffset(lng, lat);
    if (!proj.inSpan) {
      return baseSurfaceY;
    }

    const deckY = Math.max(PROMENADE_DECK_Y, terrainY);

    // Harness-accessible Bluff Staircases linking Promenade (u = 3.5..STAIR_TOP_U) to Furman St (STAIR_BOTTOM_U)
    if (canClimbStairs && proj.u >= 3.2 && proj.u <= STAIR_BOTTOM_U + 1.2) {
      const st = findPromenadeStair(proj.s, 0.45);
      if (st) {
        if (proj.u <= STAIR_TOP_U) {
          return deckY;
        }
        const stairBaseY = Math.max(1.6, baseSurfaceY);
        if (proj.u >= STAIR_BOTTOM_U) {
          const blend = Math.max(0, Math.min(1, (proj.u - STAIR_BOTTOM_U) / 1.2));
          return stairBaseY + (baseSurfaceY - stairBaseY) * blend;
        }
        const t = (proj.u - STAIR_TOP_U) / (STAIR_BOTTOM_U - STAIR_TOP_U);
        return deckY - t * (deckY - stairBaseY);
      }
    }

    if (proj.u > 4.5) {
      return baseSurfaceY;
    }

    // Main Promenade esplanade & immediate east border (u in [-10m, +4.5m])
    if (proj.u >= -PROMENADE_FULL_RADIUS_M) {
      return deckY;
    }

    // All 8 Brooklyn Heights street entrance bridge aprons (u in [-32m, -10m])
    // Hold flush with the 3D paved entrance bridge from u = -32m to -10m,
    // and smoothly blend into the Brooklyn Heights street from u = -40m to -32m.
    if (isInsidePromenadeEntrance(proj.s, 4.5)) {
      if (proj.u >= -32.0) {
        return deckY;
      }
      if (proj.u >= -40.0) {
        const t = (proj.u + 40.0) / 8.0;
        const weight = t * t * (3 - 2 * t);
        return baseSurfaceY + (deckY - baseSurfaceY) * weight;
      }
      return baseSurfaceY;
    }

    // Between entrances (behind east landscaped terrace): smooth ramp from u = -22m to -10m
    if (proj.u >= -22.0) {
      const t = (proj.u + 22.0) / (22.0 - PROMENADE_FULL_RADIUS_M);
      const weight = t * t * (3 - 2 * t);
      return baseSurfaceY + (deckY - baseSurfaceY) * weight;
    }

    return baseSurfaceY;
  }

  public getForwardSlope(
    lng: number,
    lat: number,
    headingRad: number,
    canClimbStairs = false,
  ): { pitchRad: number; grade: number } {
    const dLng = (Math.sin(headingRad) * SLOPE_HALF_SPAN_M) / METERS_PER_DEG_LNG;
    const dLat = (Math.cos(headingRad) * SLOPE_HALF_SPAN_M) / METERS_PER_DEG_LAT;

    const yAhead = this.getPlayerGroundY(lng + dLng, lat + dLat, canClimbStairs);
    const yBehind = this.getPlayerGroundY(lng - dLng, lat - dLat, canClimbStairs);
    const dy = yAhead - yBehind;
    const grade = dy / SLOPE_SPAN_M;
    const pitchRad = Math.max(-MAX_PITCH_RAD, Math.min(MAX_PITCH_RAD, Math.atan2(dy, SLOPE_SPAN_M)));

    return { pitchRad, grade };
  }
}

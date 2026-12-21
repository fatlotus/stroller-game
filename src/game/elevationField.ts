import type maplibregl from 'maplibre-gl';
import { METERS_PER_DEG_LAT, METERS_PER_DEG_LNG } from '../../shared/brooklynData';
import { getPromenadeLateralOffset } from '../map/bqePromenade';
import { WATERFRONT_PIER_ZONES } from '../map/brooklynWaterfront';

export const TERRAIN_EXAGGERATION = 1.0;

export const PROMENADE_DECK_Y = 24.5;
const PROMENADE_FULL_RADIUS_M = 7.0;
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

  public getPlayerGroundY(lng: number, lat: number): number {
    const terrainY = this.getTerrainY(lng, lat);
    const pierY = this.getPierDeckY(lng, lat);
    const baseSurfaceY = pierY !== null ? Math.max(terrainY, pierY) : terrainY;

    const proj = getPromenadeLateralOffset(lng, lat);
    if (!proj.inSpan || proj.u > 4.5 || proj.u < -15.0) {
      return baseSurfaceY;
    }

    const deckY = Math.max(PROMENADE_DECK_Y, terrainY + 0.5);
    if (proj.u >= -PROMENADE_FULL_RADIUS_M) {
      return deckY;
    }

    const dist = -proj.u;
    const rampOuter = 15.0;
    const t = Math.max(
      0,
      Math.min(1, (rampOuter - dist) / (rampOuter - PROMENADE_FULL_RADIUS_M)),
    );
    const weight = t * t * (3 - 2 * t);
    return baseSurfaceY + (deckY - baseSurfaceY) * weight;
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

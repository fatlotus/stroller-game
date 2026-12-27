import maplibregl from 'maplibre-gl';
import type { BuildingRecord, BuildingStyle, RoofShape } from '../../shared/types';
import { NON_SOLID_CANOPY_BINS } from '../map/brooklynWaterfront';

export const BROOKLYN_ORIGIN = {
  lng: -73.9785,
  lat: 40.695,
};

// Precompute Mercator origin & exact meter scale at Brooklyn latitude
const ORIGIN_MERC = maplibregl.MercatorCoordinate.fromLngLat(
  [BROOKLYN_ORIGIN.lng, BROOKLYN_ORIGIN.lat],
  0,
);
export const ORIGIN_METER_SCALE = ORIGIN_MERC.meterInMercatorCoordinateUnits();

/**
 * Convert geographic (lng, lat) into local Brooklyn meters (x = East, z = South)
 * aligned with Three.js right-handed space after the MapLibre CustomLayer +90deg X rotation.
 */
export function lngLatToLocal(lng: number, lat: number): { x: number; z: number } {
  const mx = (180 + lng) / 360;
  const my =
    (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
  return {
    x: (mx - ORIGIN_MERC.x) / ORIGIN_METER_SCALE,
    z: (my - ORIGIN_MERC.y) / ORIGIN_METER_SCALE,
  };
}

/**
 * Zero-allocation variant of lngLatToLocal for hot per-frame loops (NPCs, crowd, culling).
 */
export function lngLatToLocalInto(lng: number, lat: number, out: Point2D): Point2D {
  const mx = (180 + lng) / 360;
  const my =
    (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
  out.x = (mx - ORIGIN_MERC.x) / ORIGIN_METER_SCALE;
  out.z = (my - ORIGIN_MERC.y) / ORIGIN_METER_SCALE;
  return out;
}

export function localToLngLat(x: number, z: number): { lng: number; lat: number } {
  const mx = ORIGIN_MERC.x + x * ORIGIN_METER_SCALE;
  const my = ORIGIN_MERC.y + z * ORIGIN_METER_SCALE;
  const lng = mx * 360 - 180;
  const lat = (360 / Math.PI) * Math.atan(Math.exp(((180 - my * 360) * Math.PI) / 180)) - 90;
  return { lng, lat };
}

export interface Point2D {
  x: number;
  z: number;
}

export interface StoredBuilding {
  id: string;
  height: number;
  groundElev?: number;
  year: number;
  floors: number;
  style: BuildingStyle;
  roofShape: RoofShape;
  storefront: boolean;
  name: string | null;
  tileKey: string;
  outerMeters: Point2D[];
  holesMeters: Point2D[][];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centroidX: number;
  centroidZ: number;
  lastQueryStamp?: number;
}

export interface CollisionResult {
  lng: number;
  lat: number;
  collided: boolean;
  normalX: number;
  normalZ: number;
}

const TILE_DEG = 0.0036;
const MAX_CONCURRENT = 2;
const EXCLUDED_BUILDING_IDS = new Set<string>(['3426897']);

const CORRIDOR_AXES: ReadonlyArray<readonly [number, number]> = Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 8;
  return [Math.cos(a), Math.sin(a)] as const;
});

function signedArea(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum * 0.5;
}

function stripClosingPoint(ring: number[][]): number[][] {
  if (ring.length > 2) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (Math.abs(first[0] - last[0]) < 1e-8 && Math.abs(first[1] - last[1]) < 1e-8) {
      return ring.slice(0, -1);
    }
  }
  return ring;
}

function pointInPolygon(px: number, pz: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const zi = poly[i].z;
    const xj = poly[j].x;
    const zj = poly[j].z;
    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function closestPointOnSegment(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { x: number; z: number; distSq: number } {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-10) {
    const ex = px - ax;
    const ez = pz - az;
    return { x: ax, z: az, distSq: ex * ex + ez * ez };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
  const cx = ax + t * dx;
  const cz = az + t * dz;
  const ex = px - cx;
  const ez = pz - cz;
  return { x: cx, z: cz, distSq: ex * ex + ez * ez };
}

export class BuildingStore {
  private static readonly GRID_CELL_SIZE = 100;
  private buildings = new Map<string, StoredBuilding>();
  private spatialGrid = new Map<number, StoredBuilding[]>();
  private queryStamp = 0;
  public revision = 0;
  private lastEnsureCx = NaN;
  private lastEnsureCy = NaN;
  private tileBuildings = new Map<string, StoredBuilding[]>();
  private loadedTiles = new Set<string>();
  private loadedZones = new Set<string>();
  private pendingQueue: string[] = [];
  private inFlight = 0;
  private onTilesUpdated: (tileKey: string, buildings: StoredBuilding[]) => void;

  constructor(onTilesUpdated: (tileKey: string, buildings: StoredBuilding[]) => void) {
    this.onTilesUpdated = onTilesUpdated;
  }

  private cellKey(gx: number, gz: number): number {
    return ((gx + 32768) << 16) | ((gz + 32768) & 0xffff);
  }

  private forEachBuildingInBounds(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    cb: (b: StoredBuilding) => boolean | void,
  ): void {
    const cellSize = BuildingStore.GRID_CELL_SIZE;
    const minGx = Math.floor(minX / cellSize);
    const maxGx = Math.floor(maxX / cellSize);
    const minGz = Math.floor(minZ / cellSize);
    const maxGz = Math.floor(maxZ / cellSize);
    const stamp = ++this.queryStamp;

    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const bucket = this.spatialGrid.get(this.cellKey(gx, gz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (b.lastQueryStamp === stamp) continue;
          b.lastQueryStamp = stamp;
          if (cb(b) === true) return;
        }
      }
    }
  }

  public getTileKey(lng: number, lat: number): string {
    const tx = Math.floor(lng / TILE_DEG);
    const ty = Math.floor(lat / TILE_DEG);
    return `${tx}:${ty}`;
  }

  public getAllLoadedTiles(): Map<string, StoredBuilding[]> {
    return this.tileBuildings;
  }

  public isPointInsideLoadedArea(lng: number, lat: number): boolean {
    return this.loadedTiles.has(this.getTileKey(lng, lat));
  }

  public async loadStaticZone(
    neighborhoodId: 'brooklyn-heights' | 'park-slope' | 'williamsburg' | 'fort-greene',
  ): Promise<void> {
    if (this.loadedZones.has(neighborhoodId)) return;
    this.loadedZones.add(neighborhoodId);

    const fileMap = {
      'brooklyn-heights': '/assets/buildings_bh.json',
      'park-slope': '/assets/buildings_ps.json',
      williamsburg: '/assets/buildings_wb.json',
      'fort-greene': '/assets/buildings_fg.json',
    } as const;
    const url = fileMap[neighborhoodId];
    const zoneKey = `zone:${neighborhoodId}`;

    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const data = (await res.json()) as { buildings?: BuildingRecord[] };
      const records = data.buildings ?? [];
      this.ingestRecords(zoneKey, records);
    } catch {
      this.loadedZones.delete(neighborhoodId);
    }
  }

  private ingestRecords(tileKey: string, records: BuildingRecord[]): void {
    const created: StoredBuilding[] = [];

    for (const rec of records) {
      if (EXCLUDED_BUILDING_IDS.has(rec.id)) continue;
      if (this.buildings.has(rec.id)) continue;
      if (NON_SOLID_CANOPY_BINS.has(rec.id)) continue;
      if (rec.id === '3347227') continue; // Soldiers' and Sailors' Arch: open central triumphal passage
      if (!rec.rings || rec.rings.length === 0) continue;

      const rawOuter = stripClosingPoint(rec.rings[0]);
      if (rawOuter.length < 3) continue;

      let outerMeters = rawOuter.map(([lng, lat]) => lngLatToLocal(lng, lat));
      if (signedArea(outerMeters) < 0) {
        outerMeters = outerMeters.reverse();
      }

      const holesMeters = rec.rings
        .slice(1)
        .map((h) => {
          const clean = stripClosingPoint(h).map(([lng, lat]) => lngLatToLocal(lng, lat));
          return signedArea(clean) > 0 ? clean.reverse() : clean;
        })
        .filter((h) => h.length >= 3);

      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      let sumX = 0;
      let sumZ = 0;
      for (const p of outerMeters) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
        sumX += p.x;
        sumZ += p.z;
      }

      const stored: StoredBuilding = {
        id: rec.id,
        height: rec.height,
        groundElev:
          typeof rec.groundElev === 'number' && Number.isFinite(rec.groundElev)
            ? rec.groundElev
            : undefined,
        year: rec.year,
        floors: rec.floors ?? Math.max(1, Math.round(rec.height / 3.4)),
        style: rec.style,
        roofShape: rec.roofShape ?? 'flat',
        storefront: rec.storefront ?? false,
        name: rec.name,
        tileKey,
        outerMeters,
        holesMeters,
        minX,
        maxX,
        minZ,
        maxZ,
        centroidX: sumX / outerMeters.length,
        centroidZ: sumZ / outerMeters.length,
      };
      this.buildings.set(stored.id, stored);
      const cellSize = BuildingStore.GRID_CELL_SIZE;
      const minGx = Math.floor(minX / cellSize);
      const maxGx = Math.floor(maxX / cellSize);
      const minGz = Math.floor(minZ / cellSize);
      const maxGz = Math.floor(maxZ / cellSize);
      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gz = minGz; gz <= maxGz; gz++) {
          const key = this.cellKey(gx, gz);
          let bucket = this.spatialGrid.get(key);
          if (!bucket) {
            bucket = [];
            this.spatialGrid.set(key, bucket);
          }
          bucket.push(stored);
        }
      }
      created.push(stored);
    }

    if (created.length > 0) {
      this.revision++;
      this.tileBuildings.set(tileKey, created);
      this.onTilesUpdated(tileKey, created);
    }
  }

  public ensureLoadedAround(lng: number, lat: number): void {
    const cx = Math.floor(lng / TILE_DEG);
    const cy = Math.floor(lat / TILE_DEG);
    if (cx === this.lastEnsureCx && cy === this.lastEnsureCy) return;
    this.lastEnsureCx = cx;
    this.lastEnsureCy = cy;

    // Prioritize center tile first, then surrounding 3x3 ring
    const offsets: Array<[number, number]> = [[0, 0]];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        offsets.push([dx, dy]);
      }
    }

    for (const [dx, dy] of offsets) {
      const key = `${cx + dx}:${cy + dy}`;
      if (this.loadedTiles.has(key) || this.pendingQueue.includes(key)) continue;
      this.loadedTiles.add(key);
      this.pendingQueue.push(key);
    }

    this.pumpQueue();
  }

  private pumpQueue(): void {
    while (this.inFlight < MAX_CONCURRENT && this.pendingQueue.length > 0) {
      const key = this.pendingQueue.shift()!;
      this.inFlight++;
      this.fetchTile(key).finally(() => {
        this.inFlight--;
        this.pumpQueue();
      });
    }
  }

  private async fetchTile(tileKey: string): Promise<void> {
    const [txStr, tyStr] = tileKey.split(':');
    const tx = parseInt(txStr, 10);
    const ty = parseInt(tyStr, 10);
    const minLng = tx * TILE_DEG;
    const minLat = ty * TILE_DEG;
    const maxLng = minLng + TILE_DEG;
    const maxLat = minLat + TILE_DEG;

    try {
      const params = new URLSearchParams({
        minLng: minLng.toFixed(5),
        minLat: minLat.toFixed(5),
        maxLng: maxLng.toFixed(5),
        maxLat: maxLat.toFixed(5),
      });
      const res = await fetch(`/api/buildings?${params.toString()}`);
      if (!res.ok) {
        return; // Keep tile marked so static zones stay quiet without retry spam
      }
      const data = (await res.json()) as { buildings?: BuildingRecord[] };
      this.ingestRecords(tileKey, data.buildings ?? []);
    } catch {
      // Static neighborhood bundle remains active
    }
  }

  private findContainingHole(px: number, pz: number, b: StoredBuilding): Point2D[] | null {
    for (let h = 0; h < b.holesMeters.length; h++) {
      const hole = b.holesMeters[h];
      if (pointInPolygon(px, pz, hole)) {
        return hole;
      }
    }
    return null;
  }

  /**
   * Solid circle-vs-polygon collision resolution with wall sliding normals.
   */
  public resolveCollision(lng: number, lat: number, radiusMeters: number): CollisionResult {
    let { x: px, z: pz } = lngLatToLocal(lng, lat);
    let collided = false;
    let outNx = 0;
    let outNz = 0;

    for (let pass = 0; pass < 3; pass++) {
      let moved = false;

      this.forEachBuildingInBounds(
        px - radiusMeters,
        px + radiusMeters,
        pz - radiusMeters,
        pz + radiusMeters,
        (b) => {
          if (
            px + radiusMeters < b.minX ||
            px - radiusMeters > b.maxX ||
            pz + radiusMeters < b.minZ ||
            pz - radiusMeters > b.maxZ
          ) {
            return;
          }

          const poly = b.outerMeters;
          const insideOuter = pointInPolygon(px, pz, poly);

          if (insideOuter) {
            const containingHole = this.findContainingHole(px, pz, b);
            if (containingHole) {
              // Inside an open courtyard hole: collide only against the hole's inner walls
              let holeMinDistSq = Infinity;
              let hClosestX = px;
              let hClosestZ = pz;
              for (let i = 0; i < containingHole.length; i++) {
                const a = containingHole[i];
                const c = containingHole[(i + 1) % containingHole.length];
                const cp = closestPointOnSegment(px, pz, a.x, a.z, c.x, c.z);
                if (cp.distSq < holeMinDistSq) {
                  holeMinDistSq = cp.distSq;
                  hClosestX = cp.x;
                  hClosestZ = cp.z;
                }
              }
              if (holeMinDistSq < radiusMeters * radiusMeters) {
                const dist = Math.sqrt(holeMinDistSq);
                let nx = 0;
                let nz = -1;
                if (dist > 1e-5) {
                  nx = (px - hClosestX) / dist;
                  nz = (pz - hClosestZ) / dist;
                }
                const push = radiusMeters - dist + 0.03;
                px += nx * push;
                pz += nz * push;
                outNx = nx;
                outNz = nz;
                collided = true;
                moved = true;
              }
              return;
            }
          }

          let minDistSq = Infinity;
          let closestX = px;
          let closestZ = pz;

          for (let i = 0; i < poly.length; i++) {
            const a = poly[i];
            const c = poly[(i + 1) % poly.length];
            const cp = closestPointOnSegment(px, pz, a.x, a.z, c.x, c.z);
            if (cp.distSq < minDistSq) {
              minDistSq = cp.distSq;
              closestX = cp.x;
              closestZ = cp.z;
            }
          }

          if (insideOuter) {
            // Push outward past the nearest edge
            let dx = closestX - px;
            let dz = closestZ - pz;
            let len = Math.hypot(dx, dz);
            if (len < 1e-5) {
              dx = px - b.centroidX;
              dz = pz - b.centroidZ;
              len = Math.hypot(dx, dz) || 1;
            }
            const nx = dx / len;
            const nz = dz / len;
            px = closestX + nx * (radiusMeters + 0.2);
            pz = closestZ + nz * (radiusMeters + 0.2);
            outNx = nx;
            outNz = nz;
            collided = true;
            moved = true;
          } else if (minDistSq < radiusMeters * radiusMeters) {
            const dist = Math.sqrt(minDistSq);
            let nx = 0;
            let nz = -1;
            if (dist > 1e-5) {
              nx = (px - closestX) / dist;
              nz = (pz - closestZ) / dist;
            } else {
              const dx = px - b.centroidX;
              const dz = pz - b.centroidZ;
              const len = Math.hypot(dx, dz) || 1;
              nx = dx / len;
              nz = dz / len;
            }
            const push = radiusMeters - dist + 0.03;
            px += nx * push;
            pz += nz * push;
            outNx = nx;
            outNz = nz;
            collided = true;
            moved = true;
          }
        },
      );

      if (!moved) break;
    }

    if (!collided) {
      return { lng, lat, collided: false, normalX: 0, normalZ: 0 };
    }
    const ll = localToLngLat(px, pz);
    return {
      lng: ll.lng,
      lat: ll.lat,
      collided: true,
      normalX: outNx,
      normalZ: outNz,
    };
  }

  public isInsideAnyBuilding(lng: number, lat: number, marginMeters = 0.5): boolean {
    const { x: px, z: pz } = lngLatToLocal(lng, lat);
    let inside = false;
    this.forEachBuildingInBounds(
      px - marginMeters,
      px + marginMeters,
      pz - marginMeters,
      pz + marginMeters,
      (b) => {
        if (
          px + marginMeters < b.minX ||
          px - marginMeters > b.maxX ||
          pz + marginMeters < b.minZ ||
          pz - marginMeters > b.maxZ
        ) {
          return;
        }
        if (pointInPolygon(px, pz, b.outerMeters) && !this.findContainingHole(px, pz, b)) {
          inside = true;
          return true;
        }
      },
    );
    return inside;
  }

  private getClearanceLocal(px: number, pz: number, maxCheckMeters: number): number {
    let bestSq = maxCheckMeters * maxCheckMeters;
    let inside = false;

    this.forEachBuildingInBounds(
      px - maxCheckMeters,
      px + maxCheckMeters,
      pz - maxCheckMeters,
      pz + maxCheckMeters,
      (b) => {
        if (
          px + maxCheckMeters < b.minX ||
          px - maxCheckMeters > b.maxX ||
          pz + maxCheckMeters < b.minZ ||
          pz - maxCheckMeters > b.maxZ
        ) {
          return;
        }
        if (
          px >= b.minX &&
          px <= b.maxX &&
          pz >= b.minZ &&
          pz <= b.maxZ &&
          pointInPolygon(px, pz, b.outerMeters)
        ) {
          const containingHole = this.findContainingHole(px, pz, b);
          if (!containingHole) {
            inside = true;
            return true;
          }
          for (let i = 0; i < containingHole.length; i++) {
            const a = containingHole[i];
            const c = containingHole[(i + 1) % containingHole.length];
            const cp = closestPointOnSegment(px, pz, a.x, a.z, c.x, c.z);
            if (cp.distSq < bestSq) bestSq = cp.distSq;
          }
          return;
        }
        const dxB = px < b.minX ? b.minX - px : px > b.maxX ? px - b.maxX : 0;
        const dzB = pz < b.minZ ? b.minZ - pz : pz > b.maxZ ? pz - b.maxZ : 0;
        if (dxB * dxB + dzB * dzB >= bestSq) return;

        const poly = b.outerMeters;
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i];
          const c = poly[(i + 1) % poly.length];
          const cp = closestPointOnSegment(px, pz, a.x, a.z, c.x, c.z);
          if (cp.distSq < bestSq) bestSq = cp.distSq;
        }
      },
    );

    return inside ? -1 : Math.sqrt(bestSq);
  }

  private raycastLocal(
    px: number,
    pz: number,
    dx: number,
    dz: number,
    maxDistMeters: number,
  ): number {
    const dirLen = Math.hypot(dx, dz);
    if (dirLen < 1e-8 || maxDistMeters <= 0) return maxDistMeters;
    const ndx = dx / dirLen;
    const ndz = dz / dirLen;

    const endX = px + ndx * maxDistMeters;
    const endZ = pz + ndz * maxDistMeters;
    const minX = Math.min(px, endX) - 4;
    const maxX = Math.max(px, endX) + 4;
    const minZ = Math.min(pz, endZ) - 4;
    const maxZ = Math.max(pz, endZ) + 4;
    let nearest = maxDistMeters;

    this.forEachBuildingInBounds(minX, maxX, minZ, maxZ, (b) => {
      if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) {
        return;
      }

      const poly = b.outerMeters;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i];
        const c = poly[(i + 1) % poly.length];
        const sx = c.x - a.x;
        const sz = c.z - a.z;
        const denom = ndx * sz - ndz * sx;
        if (Math.abs(denom) < 1e-8) continue;

        const rx = a.x - px;
        const rz = a.z - pz;
        const t = (rx * sz - rz * sx) / denom;
        if (t < 0 || t >= nearest) continue;

        const u = (rx * ndz - rz * ndx) / denom;
        if (u >= 0 && u <= 1) {
          nearest = t;
        }
      }
    });

    return nearest;
  }

  private hasBuildingsNearLocal(px: number, pz: number, radiusMeters: number): boolean {
    let found = false;
    this.forEachBuildingInBounds(
      px - radiusMeters,
      px + radiusMeters,
      pz - radiusMeters,
      pz + radiusMeters,
      (b) => {
        if (
          b.maxX < px - radiusMeters ||
          b.minX > px + radiusMeters ||
          b.maxZ < pz - radiusMeters ||
          b.minZ > pz + radiusMeters
        ) {
          return;
        }
        found = true;
        return true;
      },
    );
    return found;
  }

  private sweptReachLocal(
    px: number,
    pz: number,
    dx: number,
    dz: number,
    minClearance: number,
    maxDist = 64,
    step = 4,
  ): number {
    let dist = 0;
    for (let t = step; t <= maxDist; t += step) {
      if (this.getClearanceLocal(px + dx * t, pz + dz * t, minClearance + 0.05) < minClearance) {
        break;
      }
      dist = t;
    }
    return dist;
  }

  private measureSweptCorridor(
    px: number,
    pz: number,
    radiusMeters: number,
  ): {
    bestSpan: number;
    bestSingle: number;
    bestAxisDx: number;
    bestAxisDz: number;
    bestFwdReach: number;
    bestBackReach: number;
  } {
    const minClr = Math.max(radiusMeters, 1.8);
    let bestSpan = 0;
    let bestSingle = 0;
    let bestAxisDx = 0;
    let bestAxisDz = -1;
    let bestFwdReach = 0;
    let bestBackReach = 0;

    for (const [dx, dz] of CORRIDOR_AXES) {
      const f = this.sweptReachLocal(px, pz, dx, dz, minClr, 64, 4);
      const b = this.sweptReachLocal(px, pz, -dx, -dz, minClr, 64, 4);
      const span = f + b;
      const single = Math.max(f, b);
      if (single > bestSingle) bestSingle = single;
      if (
        span > bestSpan ||
        (span === bestSpan && single > Math.max(bestFwdReach, bestBackReach))
      ) {
        bestSpan = span;
        bestAxisDx = dx;
        bestAxisDz = dz;
        bestFwdReach = f;
        bestBackReach = b;
      }
    }

    return {
      bestSpan,
      bestSingle,
      bestAxisDx,
      bestAxisDz,
      bestFwdReach,
      bestBackReach,
    };
  }

  public getClearanceMeters(lng: number, lat: number, maxCheckMeters = 20): number {
    const { x, z } = lngLatToLocal(lng, lat);
    return this.getClearanceLocal(x, z, maxCheckMeters);
  }

  public findSafeStreetPoint(
    lng: number,
    lat: number,
    radiusMeters = 2.4,
  ): { lng: number; lat: number } {
    const { x: x0, z: z0 } = lngLatToLocal(lng, lat);
    if (this.getClearanceLocal(x0, z0, radiusMeters + 0.05) >= radiusMeters) {
      return { lng, lat };
    }

    const res = this.resolveCollision(lng, lat, radiusMeters);
    const { x: rx, z: rz } = lngLatToLocal(res.lng, res.lat);
    if (this.getClearanceLocal(rx, rz, radiusMeters + 0.05) >= radiusMeters) {
      return { lng: res.lng, lat: res.lat };
    }

    // Fallback spiral ring search to escape party-wall ping-pong and dense blocks
    const desiredClr = radiusMeters + 3.0;
    const minClr = radiusMeters + 0.35;
    const rings = [4, 8, 12, 16, 22, 28, 36, 46, 60, 75, 90];
    let best: { px: number; pz: number; dist: number; score: number } | null = null;

    for (const ringR of rings) {
      const steps = ringR <= 16 ? 16 : 24;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const cx = x0 + Math.cos(ang) * ringR;
        const cz = z0 + Math.sin(ang) * ringR;
        const clr = this.getClearanceLocal(cx, cz, desiredClr);
        if (clr < minClr) continue;
        const score = Math.min(clr, desiredClr) * 10 - ringR * 2.5;
        if (!best || score > best.score) {
          best = { px: cx, pz: cz, dist: ringR, score };
        }
      }
      if (best && ringR >= best.dist + 4) break;
    }

    if (best) {
      return localToLngLat(best.px, best.pz);
    }
    return { lng: res.lng, lat: res.lat };
  }

  public findOpenStreetSpawn(
    lng: number,
    lat: number,
    radiusMeters = 2.4,
  ): { lng: number; lat: number; heading: number | null } {
    const { x: x0, z: z0 } = lngLatToLocal(lng, lat);
    if (!this.hasBuildingsNearLocal(x0, z0, 90)) {
      return { lng, lat, heading: null };
    }

    const desiredClr = Math.max(radiusMeters + 4.0, 6.0);
    const minClr = radiusMeters + 0.4;
    const rings = [0, 6, 10, 14, 18, 22, 27, 33, 40, 48, 58, 70, 85];
    let best: {
      px: number;
      pz: number;
      dist: number;
      score: number;
      heading: number;
      isStreet: boolean;
    } | null = null;

    for (const ringR of rings) {
      const steps = ringR === 0 ? 1 : ringR <= 14 ? 16 : 24;
      for (let i = 0; i < steps; i++) {
        const ang = (i / steps) * Math.PI * 2;
        const cx = x0 + Math.cos(ang) * ringR;
        const cz = z0 + Math.sin(ang) * ringR;
        const clr = this.getClearanceLocal(cx, cz, desiredClr);
        if (clr < minClr) continue;

        const corr = this.measureSweptCorridor(cx, cz, radiusMeters);
        // Perpendicular corridor width and enclosure checks to reject brownstone rear backyards
        const perpDx = -corr.bestAxisDz;
        const perpDz = corr.bestAxisDx;
        const perpPos = this.raycastLocal(cx, cz, perpDx, perpDz, 30);
        const perpNeg = this.raycastLocal(cx, cz, -perpDx, -perpDz, 30);
        const corridorWidth = perpPos + perpNeg;
        const perpEnclosed = perpPos < 25 && perpNeg < 25;

        const perpMinClr = Math.max(radiusMeters, 1.8);
        const perpSweptMax = Math.max(
          this.sweptReachLocal(cx, cz, perpDx, perpDz, perpMinClr, 36, 4),
          this.sweptReachLocal(cx, cz, -perpDx, -perpDz, perpMinClr, 36, 4),
        );
        const axisPos = this.raycastLocal(cx, cz, corr.bestAxisDx, corr.bestAxisDz, 140);
        const axisNeg = this.raycastLocal(cx, cz, -corr.bestAxisDx, -corr.bestAxisDz, 140);
        const axisExitsBlock = axisPos >= 130 || axisNeg >= 130;

        // Real street / intersection: open in 2 roughly perpendicular directions,
        // OR wide street corridor (>= 9m) that is not walled-in on all sides like a backyard.
        const openTwoDirections =
          (corr.bestSingle >= 36 || corr.bestSpan >= 64) &&
          (perpSweptMax >= 20 || !perpEnclosed);
        const openWideStreet =
          (corr.bestSingle >= 52 || corr.bestSpan >= 84) &&
          corridorWidth >= 9.0 &&
          (!perpEnclosed || axisExitsBlock);

        const isStreet =
          (openTwoDirections || openWideStreet) &&
          clr >= Math.min(desiredClr, radiusMeters + 2.0);
        const score =
          (isStreet ? 2000 : 0) +
          (openTwoDirections ? 700 : 0) +
          (axisExitsBlock ? 500 : 0) +
          Math.min(corridorWidth, 26) * 14.0 +
          Math.min(corr.bestSingle, 64) * 5.0 +
          Math.min(corr.bestSpan, 128) * 2.0 +
          Math.min(clr, desiredClr) * 20.0 -
          Math.abs(ringR - 10) * 4.5;

        if (!best || score > best.score) {
          let sign = corr.bestFwdReach >= corr.bestBackReach ? 1 : -1;
          if (ringR >= 4 && corr.bestFwdReach >= 24 && corr.bestBackReach >= 24) {
            const dot = (x0 - cx) * corr.bestAxisDx + (z0 - cz) * corr.bestAxisDz;
            if (Math.abs(dot) > 1e-4) {
              sign = dot > 0 ? 1 : -1;
            }
          }
          const dirX = corr.bestAxisDx * sign;
          const dirZ = corr.bestAxisDz * sign;
          const heading = Math.atan2(dirX, -dirZ);
          best = { px: cx, pz: cz, dist: ringR, score, heading, isStreet };
        }
      }
      if (best && best.isStreet && ringR >= Math.max(18, best.dist + 6)) break;
    }

    if (best) {
      const ll = localToLngLat(best.px, best.pz);
      return { lng: ll.lng, lat: ll.lat, heading: best.heading };
    }

    const safe = this.findSafeStreetPoint(lng, lat, radiusMeters);
    return { lng: safe.lng, lat: safe.lat, heading: null };
  }

  public getNearbyBuildings(
    lng: number,
    lat: number,
    maxDistMeters: number,
  ): StoredBuilding[] {
    const { x: px, z: pz } = lngLatToLocal(lng, lat);
    const out: StoredBuilding[] = [];
    this.forEachBuildingInBounds(
      px - maxDistMeters,
      px + maxDistMeters,
      pz - maxDistMeters,
      pz + maxDistMeters,
      (b) => {
        if (
          b.maxX < px - maxDistMeters ||
          b.minX > px + maxDistMeters ||
          b.maxZ < pz - maxDistMeters ||
          b.minZ > pz + maxDistMeters
        ) {
          return;
        }
        out.push(b);
      },
    );
    return out;
  }

  /**
   * Returns the surveyed ground elevation (meters) of the nearest loaded
   * building within 90m (by AABB distance, with centroid tiebreak), or null.
   */
  public getFallbackGroundElev(lng: number, lat: number): number | null {
    const { x: px, z: pz } = lngLatToLocal(lng, lat);
    const maxDist = 90;
    const maxDistSq = maxDist * maxDist;
    let bestDistSq = maxDistSq;
    let bestCentroidDistSq = Infinity;
    let bestElev: number | null = null;

    this.forEachBuildingInBounds(
      px - maxDist,
      px + maxDist,
      pz - maxDist,
      pz + maxDist,
      (b) => {
        if (b.groundElev === undefined) return;
        if (
          b.maxX < px - maxDist ||
          b.minX > px + maxDist ||
          b.maxZ < pz - maxDist ||
          b.minZ > pz + maxDist
        ) {
          return;
        }
        const cx = Math.max(b.minX, Math.min(px, b.maxX));
        const cz = Math.max(b.minZ, Math.min(pz, b.maxZ));
        const dx = px - cx;
        const dz = pz - cz;
        const distSq = dx * dx + dz * dz;
        if (distSq > maxDistSq) return;

        if (distSq < bestDistSq || bestElev === null) {
          bestDistSq = distSq;
          const cdx = px - b.centroidX;
          const cdz = pz - b.centroidZ;
          bestCentroidDistSq = cdx * cdx + cdz * cdz;
          bestElev = b.groundElev;
        } else if (distSq === bestDistSq) {
          const cdx = px - b.centroidX;
          const cdz = pz - b.centroidZ;
          const cDistSq = cdx * cdx + cdz * cdz;
          if (cDistSq < bestCentroidDistSq) {
            bestCentroidDistSq = cDistSq;
            bestElev = b.groundElev;
          }
        }
      },
    );

    return bestElev;
  }

  /**
   * Cast a 2D ray from (lng, lat) along local direction (dirXEast, dirZSouth)
   * against outer building edges within maxDistMeters.
   * Returns nearest hit distance in [0, maxDistMeters], or maxDistMeters if unobstructed.
   */
  public raycastBack(
    lng: number,
    lat: number,
    dirXEast: number,
    dirZSouth: number,
    maxDistMeters: number,
  ): number {
    const { x: px, z: pz } = lngLatToLocal(lng, lat);
    return this.raycastLocal(px, pz, dirXEast, dirZSouth, maxDistMeters);
  }
}

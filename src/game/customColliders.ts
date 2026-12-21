import { lngLatToLocal, localToLngLat } from './buildingStore';

export interface CustomCollisionResult {
  lng: number;
  lat: number;
  collided: boolean;
  normalX: number;
  normalZ: number;
  label: string;
}

interface ColliderObb {
  kind: 'obb';
  source: string;
  label: string;
  cx: number;
  cz: number;
  halfU: number;
  halfV: number;
  nx: number;
  nz: number;
  tx: number;
  tz: number;
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  lastStamp: number;
}

interface ColliderCircle {
  kind: 'circle';
  source: string;
  label: string;
  cx: number;
  cz: number;
  r: number;
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  lastStamp: number;
}

type CustomCollider = ColliderObb | ColliderCircle;

const CELL_SIZE = 64;
const DEFAULT_MIN_Y = -50;
const DEFAULT_MAX_Y = 200;

class CustomColliderRegistry {
  private colliders: CustomCollider[] = [];
  private registeredSources = new Set<string>();
  private grid = new Map<number, CustomCollider[]>();
  private queryStamp = 0;

  private cellKey(gx: number, gz: number): number {
    return ((gx + 32768) << 16) | ((gz + 32768) & 0xffff);
  }

  public hasSource(source: string): boolean {
    return this.registeredSources.has(source);
  }

  public beginSource(source: string): boolean {
    if (this.registeredSources.has(source)) return false;
    this.registeredSources.add(source);
    return true;
  }

  private insert(c: CustomCollider): void {
    this.colliders.push(c);
    const minGx = Math.floor(c.minX / CELL_SIZE);
    const maxGx = Math.floor(c.maxX / CELL_SIZE);
    const minGz = Math.floor(c.minZ / CELL_SIZE);
    const maxGz = Math.floor(c.maxZ / CELL_SIZE);
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const key = this.cellKey(gx, gz);
        let bucket = this.grid.get(key);
        if (!bucket) {
          bucket = [];
          this.grid.set(key, bucket);
        }
        bucket.push(c);
      }
    }
  }

  public addObb(
    source: string,
    cx: number,
    cz: number,
    halfU: number,
    halfV: number,
    nx: number,
    nz: number,
    tx: number,
    tz: number,
    label: string,
    minY = DEFAULT_MIN_Y,
    maxY = DEFAULT_MAX_Y,
  ): void {
    if (halfU <= 0 || halfV <= 0) return;
    const extX = Math.abs(nx) * halfU + Math.abs(tx) * halfV;
    const extZ = Math.abs(nz) * halfU + Math.abs(tz) * halfV;
    this.insert({
      kind: 'obb',
      source,
      label,
      cx,
      cz,
      halfU,
      halfV,
      nx,
      nz,
      tx,
      tz,
      minY,
      maxY,
      minX: cx - extX,
      maxX: cx + extX,
      minZ: cz - extZ,
      maxZ: cz + extZ,
      lastStamp: 0,
    });
  }

  public addAlignedBox(
    source: string,
    originX: number,
    originZ: number,
    tx: number,
    tz: number,
    nx: number,
    nz: number,
    uMin: number,
    uMax: number,
    vMin: number,
    vMax: number,
    label: string,
    minY = DEFAULT_MIN_Y,
    maxY = DEFAULT_MAX_Y,
  ): void {
    const midU = (uMin + uMax) * 0.5;
    const midV = (vMin + vMax) * 0.5;
    const halfU = Math.abs(uMax - uMin) * 0.5;
    const halfV = Math.abs(vMax - vMin) * 0.5;
    const cx = originX + nx * midU + tx * midV;
    const cz = originZ + nz * midU + tz * midV;
    this.addObb(source, cx, cz, halfU, halfV, nx, nz, tx, tz, label, minY, maxY);
  }

  public addBox(
    source: string,
    cx: number,
    cz: number,
    w: number,
    d: number,
    rotY: number,
    label: string,
    minY = DEFAULT_MIN_Y,
    maxY = DEFAULT_MAX_Y,
  ): void {
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);
    // Local +X -> (cos, -sin), Local +Z -> (sin, cos)
    this.addObb(source, cx, cz, w * 0.5, d * 0.5, cos, -sin, sin, cos, label, minY, maxY);
  }

  public addCircle(
    source: string,
    cx: number,
    cz: number,
    r: number,
    label: string,
    minY = DEFAULT_MIN_Y,
    maxY = DEFAULT_MAX_Y,
  ): void {
    if (r <= 0) return;
    this.insert({
      kind: 'circle',
      source,
      label,
      cx,
      cz,
      r,
      minY,
      maxY,
      minX: cx - r,
      maxX: cx + r,
      minZ: cz - r,
      maxZ: cz + r,
      lastStamp: 0,
    });
  }

  public addLngLatCircle(
    source: string,
    lng: number,
    lat: number,
    r: number,
    label: string,
    minY = DEFAULT_MIN_Y,
    maxY = DEFAULT_MAX_Y,
  ): void {
    const pt = lngLatToLocal(lng, lat);
    this.addCircle(source, pt.x, pt.z, r, label, minY, maxY);
  }

  public addLngLatBox(
    source: string,
    lng: number,
    lat: number,
    w: number,
    d: number,
    rotY: number,
    label: string,
    minY = DEFAULT_MIN_Y,
    maxY = DEFAULT_MAX_Y,
  ): void {
    const pt = lngLatToLocal(lng, lat);
    this.addBox(source, pt.x, pt.z, w, d, rotY, label, minY, maxY);
  }

  public resolve(
    lng: number,
    lat: number,
    radius: number,
    groundY: number,
  ): CustomCollisionResult {
    if (this.colliders.length === 0) {
      return { lng, lat, collided: false, normalX: 0, normalZ: 0, label: '' };
    }

    const pt = lngLatToLocal(lng, lat);
    let px = pt.x;
    let pz = pt.z;
    let collided = false;
    let normalX = 0;
    let normalZ = 0;
    let hitLabel = '';

    // Two-pass resolution cleanly handles corners between adjacent planters/benches/walls
    for (let iter = 0; iter < 2; iter++) {
      const minGx = Math.floor((px - radius) / CELL_SIZE);
      const maxGx = Math.floor((px + radius) / CELL_SIZE);
      const minGz = Math.floor((pz - radius) / CELL_SIZE);
      const maxGz = Math.floor((pz + radius) / CELL_SIZE);
      const stamp = ++this.queryStamp;
      let iterHit = false;

      for (let gx = minGx; gx <= maxGx; gx++) {
        for (let gz = minGz; gz <= maxGz; gz++) {
          const bucket = this.grid.get(this.cellKey(gx, gz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const c = bucket[i];
            if (c.lastStamp === stamp) continue;
            c.lastStamp = stamp;

            // Vertical band check (player height ~1.8m)
            if (groundY + 1.8 < c.minY || groundY > c.maxY) continue;
            // Broad-phase AABB check
            if (
              px + radius < c.minX ||
              px - radius > c.maxX ||
              pz + radius < c.minZ ||
              pz - radius > c.maxZ
            ) {
              continue;
            }

            if (c.kind === 'circle') {
              const dx = px - c.cx;
              const dz = pz - c.cz;
              const minDist = c.r + radius;
              const dSq = dx * dx + dz * dz;
              if (dSq < minDist * minDist) {
                const d = Math.sqrt(dSq);
                const nx = d > 1e-6 ? dx / d : 1;
                const nz = d > 1e-6 ? dz / d : 0;
                const pen = minDist - d;
                px += nx * pen;
                pz += nz * pen;
                collided = true;
                iterHit = true;
                normalX = nx;
                normalZ = nz;
                hitLabel = c.label;
              }
            } else {
              const dx = px - c.cx;
              const dz = pz - c.cz;
              const localU = dx * c.nx + dz * c.nz;
              const localV = dx * c.tx + dz * c.tz;
              const clampedU = Math.max(-c.halfU, Math.min(c.halfU, localU));
              const clampedV = Math.max(-c.halfV, Math.min(c.halfV, localV));
              const diffU = localU - clampedU;
              const diffV = localV - clampedV;
              const dSq = diffU * diffU + diffV * diffV;

              if (dSq < radius * radius) {
                let pushU = 0;
                let pushV = 0;
                if (dSq > 1e-8) {
                  const d = Math.sqrt(dSq);
                  const pen = radius - d;
                  pushU = (diffU / d) * pen;
                  pushV = (diffV / d) * pen;
                } else {
                  const penU = c.halfU + radius - Math.abs(localU);
                  const penV = c.halfV + radius - Math.abs(localV);
                  if (penU < penV) {
                    pushU = (localU >= 0 ? 1 : -1) * penU;
                  } else {
                    pushV = (localV >= 0 ? 1 : -1) * penV;
                  }
                }

                const wx = c.nx * pushU + c.tx * pushV;
                const wz = c.nz * pushU + c.tz * pushV;
                const wLen = Math.hypot(wx, wz) || 1;
                px += wx;
                pz += wz;
                collided = true;
                iterHit = true;
                normalX = wx / wLen;
                normalZ = wz / wLen;
                hitLabel = c.label;
              }
            }
          }
        }
      }

      if (!iterHit) break;
    }

    if (!collided) {
      return { lng, lat, collided: false, normalX: 0, normalZ: 0, label: '' };
    }
    const out = localToLngLat(px, pz);
    return {
      lng: out.lng,
      lat: out.lat,
      collided: true,
      normalX,
      normalZ,
      label: hitLabel,
    };
  }
}

export const customColliders = new CustomColliderRegistry();

export function resolveCustomAssetCollision(
  lng: number,
  lat: number,
  radius: number,
  groundY: number,
): CustomCollisionResult {
  return customColliders.resolve(lng, lat, radius, groundY);
}

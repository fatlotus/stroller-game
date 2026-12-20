import {
  VENUES,
  VENUE_CATEGORY_META,
  distanceMeters,
} from '../../shared/brooklynData';
import type { GearId, RemotePlayer, Venue } from '../../shared/types';
import type { BrooklynMap } from '../map/brooklynMap';
import { lngLatToLocal, type BuildingStore } from './buildingStore';
import { projectToRadar } from './radarMath';

export interface AmbientNpc {
  id: number;
  lng: number;
  lat: number;
  heading: number;
  speed: number;
  kind: 'pedestrian' | 'dogwalker' | 'jogger' | 'bike' | 'stroller_parent' | 'coffee_walker';
  color: string;
}

export interface LocalRenderState {
  lng: number;
  lat: number;
  heading: number;
  speed: number;
  gearId: GearId;
  name: string;
  angryLevel: number;
  boosting: boolean;
  wakePhase: string;
  hotSpotVenueId: string | null;
  hotSpotVenueIds?: ReadonlySet<string> | string[];
  nearestVenueId: string | null;
  inVenueId: string | null;
}

interface TrailPoint {
  lng: number;
  lat: number;
  life: number;
}

export class EntityRenderer {
  private ctx: CanvasRenderingContext2D;
  private radarCtx: CanvasRenderingContext2D;
  private trail: TrailPoint[] = [];
  private time = 0;
  private lastRadarRenderAt = 0;
  private radarInitialized = false;
  private readonly venueLocals = VENUES.map((venue) => ({
    venue,
    pos: lngLatToLocal(venue.lng, venue.lat),
  }));
  private lastOverlayKey = '';
  private radarBuildingsCanvas: HTMLCanvasElement;
  private radarBuildingsCtx: CanvasRenderingContext2D;
  private radarCacheCenterX = NaN;
  private radarCacheCenterZ = NaN;
  private radarCacheRevision = -1;
  private static readonly RADAR_METERS_PER_PX = 2.6;
  private static readonly RADAR_CACHE_RADIUS_M = 416;
  private static readonly RADAR_CACHE_REBAKE_M = 35;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly radarCanvas: HTMLCanvasElement,
  ) {
    const ctx = canvas.getContext('2d');
    const rCtx = radarCanvas.getContext('2d');
    if (!ctx || !rCtx) {
      throw new Error('Could not acquire 2D rendering contexts');
    }
    this.ctx = ctx;
    this.radarCtx = rCtx;
    const size = Math.ceil(
      (EntityRenderer.RADAR_CACHE_RADIUS_M * 2) / EntityRenderer.RADAR_METERS_PER_PX,
    );
    this.radarBuildingsCanvas = document.createElement('canvas');
    this.radarBuildingsCanvas.width = size;
    this.radarBuildingsCanvas.height = size;
    const rbCtx = this.radarBuildingsCanvas.getContext('2d');
    if (!rbCtx) {
      throw new Error('Could not acquire offscreen radar canvas context');
    }
    this.radarBuildingsCtx = rbCtx;
    this.resize();
  }

  public resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.floor(w * dpr);
    this.canvas.height = Math.floor(h * dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.lastOverlayKey = '';
  }

  /**
   * 2D HUD overlay strictly for projected labels, nap zZz, boost spark streaks,
   * and the GTA radar minimap (3D geometry renders inside Brooklyn3DLayer!).
   */
  public render(
    dt: number,
    mapEngine: BrooklynMap,
    local: LocalRenderState,
    remotes: RemotePlayer[],
    buildingStore: BuildingStore,
  ): void {
    this.time += dt;
    const w = window.innerWidth;
    const h = window.innerHeight;
    const ctx = this.ctx;

    // Subtle espresso boost speed streaks on ground behind stroller
    if (local.boosting && local.speed > 3) {
      this.trail.push({ lng: local.lng, lat: local.lat, life: 0.35 });
      if (this.trail.length > 14) this.trail.shift();
    }
    for (let i = this.trail.length - 1; i >= 0; i--) {
      this.trail[i].life -= dt;
      if (this.trail[i].life <= 0) this.trail.splice(i, 1);
    }

    const hotSpotIds = this.getHotSpotSet(local);
    const camCenter = mapEngine.map.getCenter();
    const bearingDeg = mapEngine.getBearing();
    const pitchDeg = mapEngine.map.getPitch();
    const zoom = mapEngine.map.getZoom();

    let remoteKey = '';
    for (let i = 0; i < remotes.length; i++) {
      const rp = remotes[i];
      remoteKey += `${rp.id}:${Math.round(rp.lng * 1e5)}:${Math.round(rp.lat * 1e5)}:${rp.angryStars}:${rp.statusText}|`;
    }
    let hsKey = local.hotSpotVenueId ?? '';
    for (const id of hotSpotIds) hsKey += `,${id}`;

    const isAnimatedOverlay = this.trail.length > 0 || local.wakePhase === 'nap';
    const overlayKey = isAnimatedOverlay
      ? ''
      : `${w}x${h}|${Math.round(local.lng * 1e5)},${Math.round(local.lat * 1e5)}|${Math.round(camCenter.lng * 1e6)},${Math.round(camCenter.lat * 1e6)}|${bearingDeg.toFixed(2)},${pitchDeg.toFixed(2)},${zoom.toFixed(3)}|${local.nearestVenueId ?? ''}|${hsKey}|${remoteKey}`;

    if (isAnimatedOverlay || overlayKey !== this.lastOverlayKey) {
      this.lastOverlayKey = overlayKey;
      ctx.clearRect(0, 0, w, h);

      if (this.trail.length > 1) {
        ctx.save();
        for (const tp of this.trail) {
          const pt = mapEngine.project(tp.lng, tp.lat);
          const alpha = Math.max(0, tp.life / 0.35) * 0.35;
          ctx.fillStyle = `rgba(229, 169, 60, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4 + tp.life * 9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Distance-culled floating venue tags (keeps third-person skyline clean!)
      for (const venue of VENUES) {
        const dist = distanceMeters(local.lng, local.lat, venue.lng, venue.lat);
        const isHotSpot = hotSpotIds.has(venue.id);
        const isNearest = venue.id === local.nearestVenueId;
        if (!isHotSpot && !isNearest && dist > 155) continue;

        const pt = mapEngine.project(venue.lng, venue.lat);
        if (pt.x < -80 || pt.x > w + 80 || pt.y < 10 || pt.y > h - 60) continue;
        if (pt.x > w - 260 && pt.y < 250 && !isHotSpot && !isNearest) continue;

        this.drawVenueLabel(ctx, venue, pt.x, pt.y - 34, isHotSpot, isNearest, Math.round(dist));
      }

      // Remote multiplayer parent floating badges
      for (const rp of remotes) {
        const dist = distanceMeters(local.lng, local.lat, rp.lng, rp.lat);
        if (dist > 320) continue;
        const pt = mapEngine.project(rp.lng, rp.lat);
        if (pt.x < -80 || pt.x > w + 80 || pt.y < -40 || pt.y > h + 40) continue;
        this.drawPlayerBadge(ctx, pt.x, pt.y - 54, rp.name, rp.angryStars, rp.statusText);
      }

      // Local golden nap indicator
      if (local.wakePhase === 'nap') {
        const selfPt = mapEngine.project(local.lng, local.lat);
        ctx.save();
        ctx.font = '700 13px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#f3c969';
        const bob = Math.sin(this.time * 3) * 4;
        ctx.fillText('zZz', selfPt.x + 24, selfPt.y - 52 + bob);
        ctx.restore();
      }
    }

    // GTA Radar Minimap with REAL NYC building footprints!
    const bearingRad = (bearingDeg * Math.PI) / 180;
    this.renderRadar(local, remotes, bearingRad, buildingStore, hotSpotIds);
  }

  private getHotSpotSet(local: LocalRenderState): ReadonlySet<string> {
    if (local.hotSpotVenueIds instanceof Set) {
      if (!local.hotSpotVenueId || local.hotSpotVenueIds.has(local.hotSpotVenueId)) {
        return local.hotSpotVenueIds;
      }
      const merged = new Set(local.hotSpotVenueIds);
      merged.add(local.hotSpotVenueId);
      return merged;
    }
    const set = new Set<string>();
    if (Array.isArray(local.hotSpotVenueIds)) {
      for (const id of local.hotSpotVenueIds) set.add(id);
    }
    if (local.hotSpotVenueId) set.add(local.hotSpotVenueId);
    return set;
  }

  private drawVenueLabel(
    ctx: CanvasRenderingContext2D,
    venue: Venue,
    x: number,
    y: number,
    isHotSpot: boolean,
    isNearest: boolean,
    distM: number,
  ): void {
    const meta = VENUE_CATEGORY_META[venue.category];
    ctx.save();
    const labelText = isHotSpot
      ? `2X ${venue.name} · ${distM}m`
      : isNearest
        ? `${venue.name}`
        : `${venue.name} · ${distM}m`;

    ctx.font = isHotSpot || isNearest
      ? '700 11px "Inter", sans-serif'
      : '600 10px "Inter", sans-serif';
    const textW = ctx.measureText(labelText).width;
    const pillW = textW + 16;
    const pillH = 20;

    ctx.fillStyle = isHotSpot ? 'rgba(229, 169, 60, 0.94)' : 'rgba(14, 12, 11, 0.84)';
    ctx.strokeStyle = isHotSpot ? '#17130f' : meta.color;
    ctx.lineWidth = 1.4;
    this.roundRect(ctx, x - pillW / 2, y - pillH / 2, pillW, pillH, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isHotSpot ? '#16120e' : '#f6f0e4';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, x, y + 0.5);
    ctx.restore();
  }

  private drawPlayerBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    name: string,
    angryStars: number,
    statusText: string,
  ): void {
    ctx.save();
    ctx.font = '700 10px "JetBrains Mono", monospace';
    const starSuffix = angryStars > 0 ? ` ${'★'.repeat(angryStars)}` : '';
    const text = `${name}${starSuffix}`;
    const w = ctx.measureText(text).width + 12;

    ctx.fillStyle = 'rgba(14, 12, 11, 0.88)';
    ctx.strokeStyle = '#68b5e8';
    ctx.lineWidth = 1.3;
    this.roundRect(ctx, x - w / 2, y - 9, w, 18, 3);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f6f0e4';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);

    if (statusText) {
      ctx.font = '500 9px "Inter", sans-serif';
      ctx.fillStyle = 'rgba(246, 240, 228, 0.84)';
      ctx.fillText(statusText, x, y + 15);
    }
    ctx.restore();
  }

  private renderRadar(
    local: LocalRenderState,
    remotes: RemotePlayer[],
    bearingRad: number,
    buildingStore: BuildingStore,
    hotSpotIds: ReadonlySet<string>,
  ): void {
    const now = performance.now();
    if (this.radarInitialized && now - this.lastRadarRenderAt < 50) {
      return;
    }
    this.lastRadarRenderAt = now;
    this.radarInitialized = true;

    const rCtx = this.radarCtx;
    const rw = this.radarCanvas.width;
    const rh = this.radarCanvas.height;
    const cx = rw / 2;
    const cy = rh / 2;
    const metersPerPixel = EntityRenderer.RADAR_METERS_PER_PX;

    rCtx.clearRect(0, 0, rw, rh);
    rCtx.fillStyle = '#181614';
    rCtx.fillRect(0, 0, rw, rh);

    const playerLocal = lngLatToLocal(local.lng, local.lat);
    const cacheDx = playerLocal.x - this.radarCacheCenterX;
    const cacheDz = playerLocal.z - this.radarCacheCenterZ;
    const rebakeDist = EntityRenderer.RADAR_CACHE_REBAKE_M;
    if (
      !Number.isFinite(this.radarCacheCenterX) ||
      this.radarCacheRevision !== buildingStore.revision ||
      cacheDx * cacheDx + cacheDz * cacheDz > rebakeDist * rebakeDist
    ) {
      this.radarCacheCenterX = playerLocal.x;
      this.radarCacheCenterZ = playerLocal.z;
      this.radarCacheRevision = buildingStore.revision;

      const rbCanvas = this.radarBuildingsCanvas;
      const rbCtx = this.radarBuildingsCtx;
      const half = rbCanvas.width / 2;
      rbCtx.clearRect(0, 0, rbCanvas.width, rbCanvas.height);

      const nearbyBuildings = buildingStore.getNearbyBuildings(
        local.lng,
        local.lat,
        EntityRenderer.RADAR_CACHE_RADIUS_M,
      );
      if (nearbyBuildings.length > 0) {
        rbCtx.fillStyle = 'rgba(122, 108, 96, 0.42)';
        rbCtx.strokeStyle = 'rgba(218, 200, 180, 0.25)';
        rbCtx.lineWidth = 0.7;
        rbCtx.beginPath();
        for (let bi = 0; bi < nearbyBuildings.length; bi++) {
          const poly = nearbyBuildings[bi].outerMeters;
          if (poly.length < 3) continue;
          for (let i = 0; i < poly.length; i++) {
            const px = half + (poly[i].x - this.radarCacheCenterX) / metersPerPixel;
            const py = half + (poly[i].z - this.radarCacheCenterZ) / metersPerPixel;
            if (i === 0) rbCtx.moveTo(px, py);
            else rbCtx.lineTo(px, py);
          }
          rbCtx.closePath();
        }
        rbCtx.fill();
        rbCtx.stroke();
      }
    }

    const halfCache = this.radarBuildingsCanvas.width / 2;
    rCtx.save();
    rCtx.translate(cx, cy);
    rCtx.rotate(-bearingRad);
    rCtx.drawImage(
      this.radarBuildingsCanvas,
      -halfCache - (playerLocal.x - this.radarCacheCenterX) / metersPerPixel,
      -halfCache - (playerLocal.z - this.radarCacheCenterZ) / metersPerPixel,
    );
    rCtx.restore();

    // Project venues and remote players in unrotated radar screen space so dots
    // cull and edge-clamp to the true visible radar viewport regardless of bearing.
    const edgeX = cx - 8;
    const edgeY = cy - 8;
    const pulse = (Math.sin(this.time * 6) + 1) * 0.5;
    let offRadarHotSpot: { x: number; y: number; angle: number } | null = null;

    for (const { venue, pos } of this.venueLocals) {
      const proj = projectToRadar(
        pos.x - playerLocal.x,
        pos.z - playerLocal.z,
        bearingRad,
        metersPerPixel,
        edgeX,
        edgeY,
      );

      if (proj.offRadar) {
        if (venue.id === local.hotSpotVenueId) {
          offRadarHotSpot = {
            x: cx + proj.clampedX,
            y: cy + proj.clampedY,
            angle: Math.atan2(proj.sy, proj.sx),
          };
        }
        continue;
      }

      const sx = cx + proj.sx;
      const sy = cy + proj.sy;
      const isHotSpot = hotSpotIds.has(venue.id);
      const isNearest = venue.id === local.nearestVenueId;
      const meta = VENUE_CATEGORY_META[venue.category];

      if (isHotSpot) {
        rCtx.fillStyle = `rgba(229, 169, 60, ${0.3 + pulse * 0.4})`;
        rCtx.beginPath();
        rCtx.arc(sx, sy, 7 + pulse * 3, 0, Math.PI * 2);
        rCtx.fill();
      }

      rCtx.fillStyle = isHotSpot ? '#f3c969' : meta.color;
      rCtx.strokeStyle = isHotSpot ? '#14110f' : '#0f0d0c';
      rCtx.lineWidth = 1;
      rCtx.beginPath();
      rCtx.arc(sx, sy, isHotSpot ? 4.5 : 3.4, 0, Math.PI * 2);
      rCtx.fill();
      rCtx.stroke();

      if (isNearest) {
        rCtx.strokeStyle = '#f6f0e4';
        rCtx.lineWidth = 1.25;
        rCtx.beginPath();
        rCtx.arc(sx, sy, 6, 0, Math.PI * 2);
        rCtx.stroke();
      }
    }

    // Remote multiplayer parents (cyan blips)
    for (const rp of remotes) {
      const rpLocal = lngLatToLocal(rp.lng, rp.lat);
      const proj = projectToRadar(
        rpLocal.x - playerLocal.x,
        rpLocal.z - playerLocal.z,
        bearingRad,
        metersPerPixel,
        cx - 6,
        cy - 6,
      );
      if (proj.offRadar) continue;

      const sx = cx + proj.sx;
      const sy = cy + proj.sy;
      rCtx.fillStyle = '#68b5e8';
      rCtx.beginPath();
      rCtx.arc(sx, sy, 4, 0, Math.PI * 2);
      rCtx.fill();
      rCtx.strokeStyle = '#0f0d0c';
      rCtx.lineWidth = 1;
      rCtx.stroke();
    }

    // Active neighborhood 2x Hot Spot edge chevron when off-radar
    if (offRadarHotSpot) {
      rCtx.save();
      rCtx.translate(offRadarHotSpot.x, offRadarHotSpot.y);
      rCtx.rotate(offRadarHotSpot.angle);
      rCtx.fillStyle = `rgba(229, 169, 60, ${0.28 + pulse * 0.35})`;
      rCtx.beginPath();
      rCtx.arc(0, 0, 7 + pulse * 2.5, 0, Math.PI * 2);
      rCtx.fill();
      rCtx.fillStyle = '#f3c969';
      rCtx.strokeStyle = '#14110f';
      rCtx.lineWidth = 1.2;
      rCtx.beginPath();
      rCtx.moveTo(6, 0);
      rCtx.lineTo(-4, -4.5);
      rCtx.lineTo(-2, 0);
      rCtx.lineTo(-4, 4.5);
      rCtx.closePath();
      rCtx.fill();
      rCtx.stroke();
      rCtx.restore();
    }

    // Local player directional GTA arrow at center
    rCtx.save();
    rCtx.translate(cx, cy);
    rCtx.rotate(local.heading - bearingRad);
    rCtx.fillStyle = '#f6f0e4';
    rCtx.strokeStyle = '#14110f';
    rCtx.lineWidth = 1.5;
    rCtx.beginPath();
    rCtx.moveTo(0, -8);
    rCtx.lineTo(6, 7);
    rCtx.lineTo(0, 4);
    rCtx.lineTo(-6, 7);
    rCtx.closePath();
    rCtx.fill();
    rCtx.stroke();
    rCtx.restore();

    // Flashing red border overlay when angry stars >= 3
    if (local.angryLevel >= 3) {
      const flash = Math.sin(this.time * 10) > 0;
      if (flash) {
        rCtx.strokeStyle = '#e63946';
        rCtx.lineWidth = 5;
        rCtx.strokeRect(2, 2, rw - 4, rh - 4);
      }
    }
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
}

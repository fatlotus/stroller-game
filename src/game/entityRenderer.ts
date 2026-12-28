import {
  VENUES,
  VENUE_CATEGORY_META,
  distanceMeters,
} from '../../shared/brooklynData';
import { GEAR_BY_ID } from '../../shared/gear';
import type { GearId, RemotePlayer, Venue } from '../../shared/types';
import { getPromenadeStairLocations } from '../map/bqePromenade';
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

export interface PointerSteerIndicator {
  active: boolean;
  originX: number;
  originY: number;
  knobX: number;
  knobY: number;
  radius: number;
  mode: 'steer' | 'overhead';
  reversing: boolean;
  steerNorm: number; // -1..1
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
  jogging?: boolean;
  wakePhase: string;
  hotSpotVenueId: string | null;
  hotSpotVenueIds?: ReadonlySet<string> | string[];
  errandVenueIds?: ReadonlySet<string> | string[];
  trackedErrandVenueId?: string | null;
  diaperNeeded?: boolean;
  nearestChangingVenueId?: string | null;
  nearestVenueId: string | null;
  inVenueId: string | null;
  pointerSteer?: PointerSteerIndicator | null;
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
  private viewW = 1280;
  private viewH = 720;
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
    const parent = this.canvas.parentElement;
    const w = parent?.clientWidth || window.innerWidth;
    const h = parent?.clientHeight || window.innerHeight;
    this.viewW = w;
    this.viewH = h;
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
    fastProject?: (lng: number, lat: number, yOffset?: number) => { x: number; y: number } | null,
  ): void {
    this.time += dt;
    const w = this.viewW;
    const h = this.viewH;
    const ctx = this.ctx;

    // Subtle espresso boost / jogging speed streaks on ground behind stroller
    if ((local.boosting || local.jogging) && local.speed > 3) {
      this.trail.push({ lng: local.lng, lat: local.lat, life: local.boosting ? 0.35 : 0.24 });
      if (this.trail.length > 14) this.trail.shift();
    }
    for (let i = this.trail.length - 1; i >= 0; i--) {
      this.trail[i].life -= dt;
      if (this.trail[i].life <= 0) this.trail.splice(i, 1);
    }

    const hotSpotIds = this.getHotSpotSet(local);
    const errandIds = this.getErrandSet(local);
    const camCenter = mapEngine.map.getCenter();
    const bearingDeg = mapEngine.getBearing();
    const pitchDeg = mapEngine.map.getPitch();
    const zoom = mapEngine.map.getZoom();

    // Probe whether the 3D layer's fast projection matrix is initialized yet.
    // Once active, null results from fastProject mean behind-camera and are skipped
    // without falling back to expensive mapEngine.project().
    const fastProjectReady = Boolean(
      fastProject &&
        (fastProject(local.lng, local.lat, 1.0) !== null ||
          fastProject(camCenter.lng, camCenter.lat, 0) !== null),
    );
    const project = (lng: number, lat: number, yOffset = 0): { x: number; y: number } | null => {
      if (fastProjectReady && fastProject) {
        return fastProject(lng, lat, yOffset);
      }
      return fastProject?.(lng, lat, yOffset) ?? mapEngine.project(lng, lat);
    };

    let remoteKey = '';
    for (let i = 0; i < remotes.length; i++) {
      const rp = remotes[i];
      remoteKey += `${rp.id}:${Math.round(rp.lng * 1e5)}:${Math.round(rp.lat * 1e5)}:${rp.angryStars}:${rp.statusText}|`;
    }
    let hsKey = local.hotSpotVenueId ?? '';
    for (const id of hotSpotIds) hsKey += `,${id}`;
    let errKey = local.trackedErrandVenueId ?? '';
    for (const id of errandIds) errKey += `,${id}`;

    const isAnimatedOverlay =
      this.trail.length > 0 ||
      local.wakePhase === 'nap' ||
      Boolean(local.pointerSteer?.active);
    const overlayKey = isAnimatedOverlay
      ? ''
      : `${w}x${h}|${Math.round(local.lng * 1e5)},${Math.round(local.lat * 1e5)}|${Math.round(camCenter.lng * 1e6)},${Math.round(camCenter.lat * 1e6)}|${bearingDeg.toFixed(2)},${pitchDeg.toFixed(2)},${zoom.toFixed(3)}|${mapEngine.cameraMode}|${fastProject ? 1 : 0}:${fastProjectReady ? 1 : 0}|${mapEngine.isFlying() ? 1 : 0}|${local.nearestVenueId ?? ''}|${hsKey}|${errKey}|${local.diaperNeeded ? 1 : 0}:${local.nearestChangingVenueId ?? ''}|${remoteKey}`;

    if (isAnimatedOverlay || overlayKey !== this.lastOverlayKey) {
      this.lastOverlayKey = overlayKey;
      ctx.clearRect(0, 0, w, h);

      if (this.trail.length > 1) {
        ctx.save();
        for (const tp of this.trail) {
          const pt = project(tp.lng, tp.lat, 0.15);
          if (!pt) continue;
          const alpha = Math.max(0, tp.life / 0.35) * 0.35;
          ctx.fillStyle = `rgba(229, 169, 60, ${alpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4 + tp.life * 9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      type LabelCandidate =
        | {
            kind: 'venue';
            priority: number;
            dist: number;
            x: number;
            y: number;
            pillW: number;
            pillH: number;
            extraBottom: number;
            venue: Venue;
            isHotSpot: boolean;
            isErrand: boolean;
            isDiaperTarget: boolean;
            isNearest: boolean;
            labelText: string;
          }
        | {
            kind: 'player';
            priority: number;
            dist: number;
            x: number;
            y: number;
            pillW: number;
            pillH: number;
            extraBottom: number;
            nameText: string;
            statusText: string;
          };

      const candidates: LabelCandidate[] = [];

      // Distance-culled floating venue tags (keeps third-person skyline clean!)
      for (const venue of VENUES) {
        const dist = distanceMeters(local.lng, local.lat, venue.lng, venue.lat);
        const isActiveHotSpot = venue.id === local.hotSpotVenueId;
        const isHotSpot = hotSpotIds.has(venue.id);
        const isErrand = errandIds.has(venue.id);
        const isTrackedErrand = venue.id === local.trackedErrandVenueId;
        const isChanging = Boolean(venue.hasChangingTable);
        const isDiaperTarget = Boolean(local.diaperNeeded && isChanging);
        const isNearestChanging = Boolean(
          local.diaperNeeded && venue.id === local.nearestChangingVenueId,
        );
        const isNearest = venue.id === local.nearestVenueId;

        if (isNearestChanging || isTrackedErrand || isActiveHotSpot) {
          if (!isNearest && dist > 1200) continue;
        } else if (isDiaperTarget) {
          if (!isNearest && dist > 450) continue;
        } else if (isErrand) {
          if (!isNearest && dist > 520) continue;
        } else if (!isNearest && dist > 155) {
          continue;
        }

        const pt = project(venue.lng, venue.lat, 3.0);
        if (!pt) continue;
        if (pt.x < -80 || pt.x > w + 80 || pt.y < 14 || pt.y > h - 60) continue;
        if (this.isPointInHudExclusion(pt.x, pt.y, w, h)) continue;

        const distM = Math.round(dist);
        let labelText: string;
        if (isDiaperTarget) {
          labelText = isNearest
            ? `CHANGING · ${venue.name}`
            : `CHANGING · ${venue.name} · ${distM}m`;
        } else if (isErrand && isHotSpot) {
          labelText = `★ ERRAND · 2X ${venue.name} · ${distM}m`;
        } else if (isErrand) {
          labelText = `★ ERRAND · ${venue.name} · ${distM}m`;
        } else if (isHotSpot) {
          labelText = `2X ${venue.name} · ${distM}m`;
        } else if (isNearest) {
          labelText = isChanging ? `${venue.name} · CT` : `${venue.name}`;
        } else {
          labelText = isChanging
            ? `${venue.name} · CT · ${distM}m`
            : `${venue.name} · ${distM}m`;
        }
        ctx.font =
          isDiaperTarget || isHotSpot || isErrand || isNearest
            ? '700 11px "Inter", sans-serif'
            : '600 10px "Inter", sans-serif';
        const pillW = ctx.measureText(labelText).width + 16;
        const pillH = 20;
        const baseY = fastProjectReady ? pt.y - 18 : pt.y - 34;

        candidates.push({
          kind: 'venue',
          priority: isNearest
            ? 0
            : isNearestChanging || isTrackedErrand
              ? 1
              : isDiaperTarget || isActiveHotSpot || isErrand
                ? 2
                : isHotSpot
                  ? 3
                  : 4,
          dist,
          x: pt.x,
          y: baseY,
          pillW,
          pillH,
          extraBottom: 0,
          venue,
          isHotSpot,
          isErrand,
          isDiaperTarget,
          isNearest,
          labelText,
        });
      }

      // Remote multiplayer parent floating badges
      for (const rp of remotes) {
        const dist = distanceMeters(local.lng, local.lat, rp.lng, rp.lat);
        if (dist > 320) continue;
        const pt = project(rp.lng, rp.lat, 2.6);
        if (!pt) continue;
        if (pt.x < -80 || pt.x > w + 80 || pt.y < -40 || pt.y > h + 40) continue;
        if (this.isPointInHudExclusion(pt.x, pt.y, w, h)) continue;

        const starSuffix = rp.angryStars > 0 ? ` ${'★'.repeat(rp.angryStars)}` : '';
        const nameText = `${rp.name}${starSuffix}`;
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const pillW = ctx.measureText(nameText).width + 12;
        const pillH = 18;
        const baseY = fastProjectReady ? pt.y - 16 : pt.y - 68;

        candidates.push({
          kind: 'player',
          priority: 1,
          dist,
          x: pt.x,
          y: baseY,
          pillW,
          pillH,
          extraBottom: rp.statusText ? 12 : 0,
          nameText,
          statusText: rp.statusText,
        });
      }

      // Sort by importance then proximity so closer / higher-priority labels keep their anchors
      candidates.sort((a, b) => a.priority - b.priority || a.dist - b.dist);

      const placed: Array<{ left: number; right: number; top: number; bottom: number }> = [];
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const halfW = c.pillW * 0.5 + 4;
        const topPad = c.pillH * 0.5 + 3;
        const botPad = c.pillH * 0.5 + c.extraBottom + 3;
        let y = c.y;
        let blocked = false;

        // Vertical screen-space de-overlapping so nearby pills never stack directly
        for (let iter = 0; iter < 6; iter++) {
          const left = c.x - halfW;
          const right = c.x + halfW;
          const top = y - topPad;
          const bottom = y + botPad;
          let collidedTop: number | null = null;
          for (let j = 0; j < placed.length; j++) {
            const p = placed[j];
            if (right > p.left && left < p.right && bottom > p.top && top < p.bottom) {
              collidedTop = collidedTop === null ? p.top : Math.min(collidedTop, p.top);
            }
          }
          if (collidedTop === null) break;
          y = collidedTop - botPad - 2;
          if (iter === 5) blocked = true;
        }
        if (blocked) continue;

        const left = c.x - halfW;
        const right = c.x + halfW;
        const top = y - topPad;
        const bottom = y + botPad;

        if (top < 8 || bottom > h - 12 || right < 4 || left > w - 4) continue;
        if (this.isRectInHudExclusion(left, top, right, bottom, w, h)) continue;

        // Final collision check in case the last nudge hit another pill
        let overlaps = false;
        for (let j = 0; j < placed.length; j++) {
          const p = placed[j];
          if (right > p.left && left < p.right && bottom > p.top && top < p.bottom) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;

        placed.push({ left, right, top, bottom });
        if (c.kind === 'venue') {
          this.drawVenueLabel(
            ctx,
            c.venue,
            c.x,
            y,
            c.isHotSpot,
            c.isErrand,
            c.isDiaperTarget,
            c.isNearest,
            c.labelText,
            c.pillW,
            c.pillH,
          );
        } else {
          this.drawPlayerBadge(ctx, c.x, y, c.nameText, c.pillW, c.pillH, c.statusText);
        }
      }

      // Local golden nap indicator
      if (local.wakePhase === 'nap') {
        const selfPt = project(local.lng, local.lat, 2.2);
        if (selfPt) {
          ctx.save();
          ctx.font = '700 13px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#f3c969';
          const bob = Math.sin(this.time * 3) * 4;
          const napY = fastProjectReady ? selfPt.y - 14 + bob : selfPt.y - 52 + bob;
          ctx.fillText('zZz', selfPt.x + 24, napY);
          ctx.restore();
        }
      }

      if (local.pointerSteer?.active) {
        this.drawPointerSteerIndicator(ctx, local.pointerSteer);
      }
    }

    // GTA Radar Minimap with REAL NYC building footprints!
    const bearingRad = (bearingDeg * Math.PI) / 180;
    this.renderRadar(local, remotes, bearingRad, buildingStore, hotSpotIds, errandIds);
  }

  private isPointInHudExclusion(x: number, y: number, w: number, h: number): boolean {
    // Top-left HUD (neighborhood + hotspot + To-Do card), top-right HUD, bottom-left radar
    return (
      (x < 340 && y < 340) ||
      (x > w - 290 && y < 275) ||
      (x < 260 && y > h - 250)
    );
  }

  private isRectInHudExclusion(
    left: number,
    top: number,
    right: number,
    bottom: number,
    w: number,
    h: number,
  ): boolean {
    // Top-left HUD: [0, 340] x [0, 340]
    if (left < 340 && top < 340) return true;
    // Top-right HUD: [w - 290, w] x [0, 275]
    if (right > w - 290 && top < 275) return true;
    // Bottom-left radar: [0, 260] x [h - 250, h]
    if (left < 260 && bottom > h - 250) return true;
    return false;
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

  private getErrandSet(local: LocalRenderState): ReadonlySet<string> {
    if (local.errandVenueIds instanceof Set) {
      return local.errandVenueIds;
    }
    const set = new Set<string>();
    if (Array.isArray(local.errandVenueIds)) {
      for (const id of local.errandVenueIds) set.add(id);
    }
    if (local.trackedErrandVenueId) set.add(local.trackedErrandVenueId);
    return set;
  }

  private drawVenueLabel(
    ctx: CanvasRenderingContext2D,
    venue: Venue,
    x: number,
    y: number,
    isHotSpot: boolean,
    isErrand: boolean,
    isDiaperTarget: boolean,
    isNearest: boolean,
    labelText: string,
    pillW: number,
    pillH: number,
  ): void {
    const meta = VENUE_CATEGORY_META[venue.category];
    ctx.save();
    ctx.font =
      isDiaperTarget || isHotSpot || isErrand || isNearest
        ? '700 11px "Inter", sans-serif'
        : '600 10px "Inter", sans-serif';

    if (isDiaperTarget) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.94)';
      ctx.strokeStyle = '#071722';
    } else if (isErrand) {
      ctx.fillStyle = 'rgba(26, 179, 120, 0.94)';
      ctx.strokeStyle = '#0e1713';
    } else if (isHotSpot) {
      ctx.fillStyle = 'rgba(229, 169, 60, 0.94)';
      ctx.strokeStyle = '#17130f';
    } else {
      ctx.fillStyle = 'rgba(14, 12, 11, 0.84)';
      ctx.strokeStyle = meta.color;
    }
    ctx.lineWidth = 1.4;
    this.roundRect(ctx, x - pillW / 2, y - pillH / 2, pillW, pillH, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = isDiaperTarget ? '#071722' : isErrand ? '#0b1812' : isHotSpot ? '#16120e' : '#f6f0e4';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, x, y + 0.5);
    ctx.restore();
  }

  private drawPlayerBadge(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    text: string,
    pillW: number,
    pillH: number,
    statusText: string,
  ): void {
    ctx.save();
    ctx.font = '700 10px "JetBrains Mono", monospace';

    ctx.fillStyle = 'rgba(14, 12, 11, 0.88)';
    ctx.strokeStyle = '#68b5e8';
    ctx.lineWidth = 1.3;
    this.roundRect(ctx, x - pillW / 2, y - pillH / 2, pillW, pillH, 3);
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

  private drawPointerSteerIndicator(
    ctx: CanvasRenderingContext2D,
    steer: PointerSteerIndicator,
  ): void {
    const { originX, originY, knobX, knobY, radius, mode, reversing, steerNorm } = steer;
    const dx = knobX - originX;
    const dy = knobY - originY;
    const dist = Math.hypot(dx, dy);
    const accentHex = reversing ? '#d95d39' : '#e5a93c';
    const knobFill = reversing
      ? 'rgba(217, 93, 57, 0.88)'
      : 'rgba(229, 169, 60, 0.88)';

    ctx.save();

    // Outer circular pad centered at touch-down origin
    ctx.fillStyle = 'rgba(14, 12, 11, 0.52)';
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(originX, originY, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Neutral center ring (straight-ahead reference)
    ctx.strokeStyle = 'rgba(246, 240, 228, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(originX, originY, 6, 0, Math.PI * 2);
    ctx.stroke();

    // 4 directional rim ticks just inside the perimeter
    const tickR = radius - 9;
    let upActive = false;
    let downActive = false;
    let leftActive = false;
    let rightActive = false;
    if (mode === 'overhead') {
      if (dist > 10) {
        const nx = dx / dist;
        const ny = dy / dist;
        upActive = ny < -0.35;
        downActive = ny > 0.35;
        leftActive = nx < -0.35;
        rightActive = nx > 0.35;
      }
    } else {
      upActive = !reversing;
      downActive = reversing;
      leftActive = steerNorm < -0.05;
      rightActive = steerNorm > 0.05;
    }

    const drawTick = (
      tx: number,
      ty: number,
      angleRad: number,
      active: boolean,
      colorHex: string,
    ): void => {
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(angleRad);
      ctx.fillStyle = active ? colorHex : 'rgba(246, 240, 228, 0.28)';
      ctx.beginPath();
      ctx.moveTo(0, -4.5);
      ctx.lineTo(4, 3);
      ctx.lineTo(-4, 3);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    drawTick(originX, originY - tickR, 0, upActive, '#e5a93c');
    drawTick(originX + tickR, originY, Math.PI * 0.5, rightActive, accentHex);
    drawTick(originX, originY + tickR, Math.PI, downActive, mode === 'overhead' ? '#e5a93c' : '#d95d39');
    drawTick(originX - tickR, originY, -Math.PI * 0.5, leftActive, accentHex);

    // Tactile glowing thumb knob
    ctx.save();
    ctx.shadowColor = reversing
      ? 'rgba(217, 93, 57, 0.55)'
      : 'rgba(229, 169, 60, 0.55)';
    ctx.shadowBlur = 12;
    ctx.fillStyle = knobFill;
    ctx.beginPath();
    ctx.arc(knobX, knobY, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle dark inner ring + crisp center dot
    ctx.strokeStyle = 'rgba(20, 17, 15, 0.42)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(knobX, knobY, 12, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#14110f';
    ctx.beginPath();
    ctx.arc(knobX, knobY, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private renderRadar(
    local: LocalRenderState,
    remotes: RemotePlayer[],
    bearingRad: number,
    buildingStore: BuildingStore,
    hotSpotIds: ReadonlySet<string>,
    errandIds: ReadonlySet<string>,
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
    const edgeX = cx - 10;
    const edgeY = cy - 10;
    const pulse = (Math.sin(this.time * 6) + 1) * 0.5;
    let offRadarHotSpot: { x: number; y: number; angle: number } | null = null;
    let offRadarErrand: { x: number; y: number; angle: number } | null = null;
    let offRadarChanging: { x: number; y: number; angle: number } | null = null;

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
        if (venue.id === local.trackedErrandVenueId) {
          offRadarErrand = {
            x: cx + proj.clampedX,
            y: cy + proj.clampedY,
            angle: Math.atan2(proj.sy, proj.sx),
          };
        }
        if (local.diaperNeeded && venue.id === local.nearestChangingVenueId) {
          offRadarChanging = {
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
      const isErrand = errandIds.has(venue.id);
      const isTrackedErrand = venue.id === local.trackedErrandVenueId;
      const isChanging = Boolean(venue.hasChangingTable);
      const isDiaperTarget = Boolean(local.diaperNeeded && isChanging);
      const isNearestChanging = Boolean(
        local.diaperNeeded && venue.id === local.nearestChangingVenueId,
      );
      const isNearest = venue.id === local.nearestVenueId;
      const meta = VENUE_CATEGORY_META[venue.category];

      if (isDiaperTarget) {
        const haloR = isNearestChanging ? 8 + pulse * 3.5 : 6.2 + pulse * 1.8;
        rCtx.fillStyle = `rgba(56, 189, 248, ${(isNearestChanging ? 0.36 + pulse * 0.44 : 0.24 + pulse * 0.2).toFixed(2)})`;
        rCtx.beginPath();
        rCtx.arc(sx, sy, haloR, 0, Math.PI * 2);
        rCtx.fill();

        const sq = isNearestChanging ? 4.8 : 3.8;
        rCtx.fillStyle = '#38bdf8';
        rCtx.strokeStyle = '#071722';
        rCtx.lineWidth = 1.2;
        rCtx.fillRect(sx - sq, sy - sq, sq * 2, sq * 2);
        rCtx.strokeRect(sx - sq, sy - sq, sq * 2, sq * 2);
      } else if (isErrand) {
        const haloR = isTrackedErrand ? 7.5 + pulse * 3 : 6;
        rCtx.fillStyle = `rgba(69, 217, 156, ${(isTrackedErrand ? 0.34 + pulse * 0.42 : 0.26).toFixed(2)})`;
        rCtx.beginPath();
        rCtx.arc(sx, sy, haloR, 0, Math.PI * 2);
        rCtx.fill();

        // Crisp emerald diamond marker for errand targets
        const dSize = isTrackedErrand ? 5.2 : 4.2;
        rCtx.fillStyle = '#45d99c';
        rCtx.strokeStyle = '#0c1812';
        rCtx.lineWidth = 1.1;
        rCtx.beginPath();
        rCtx.moveTo(sx, sy - dSize);
        rCtx.lineTo(sx + dSize, sy);
        rCtx.lineTo(sx, sy + dSize);
        rCtx.lineTo(sx - dSize, sy);
        rCtx.closePath();
        rCtx.fill();
        rCtx.stroke();
      } else {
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

        // Subtle sky-cyan outer ring indicating a changing table when clean
        if (isChanging) {
          rCtx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
          rCtx.lineWidth = 1.1;
          rCtx.beginPath();
          rCtx.arc(sx, sy, isHotSpot ? 6.2 : 5.0, 0, Math.PI * 2);
          rCtx.stroke();
        }
      }

      if (isNearest) {
        rCtx.strokeStyle = '#f6f0e4';
        rCtx.lineWidth = 1.25;
        rCtx.beginPath();
        rCtx.arc(sx, sy, 6.5, 0, Math.PI * 2);
        rCtx.stroke();
      }
    }

    // Promenade Bluff Staircase shortcuts (highlighted for Baby Harness)
    const stairs = getPromenadeStairLocations();
    const canUseStairs = GEAR_BY_ID[local.gearId]?.canClimbStairs ?? false;
    for (let i = 0; i < stairs.length; i++) {
      const st = stairs[i];
      const topLocal = lngLatToLocal(st.topLng, st.topLat);
      const botLocal = lngLatToLocal(st.bottomLng, st.bottomLat);
      const pTop = projectToRadar(
        topLocal.x - playerLocal.x,
        topLocal.z - playerLocal.z,
        bearingRad,
        metersPerPixel,
        cx - 6,
        cy - 6,
      );
      const pBot = projectToRadar(
        botLocal.x - playerLocal.x,
        botLocal.z - playerLocal.z,
        bearingRad,
        metersPerPixel,
        cx - 6,
        cy - 6,
      );
      if (pTop.offRadar && pBot.offRadar) continue;
      rCtx.save();
      rCtx.strokeStyle = canUseStairs ? '#f3c969' : 'rgba(216, 165, 74, 0.55)';
      rCtx.lineWidth = canUseStairs ? 2.6 : 1.8;
      rCtx.setLineDash([2.5, 2]);
      rCtx.beginPath();
      rCtx.moveTo(cx + pTop.sx, cy + pTop.sy);
      rCtx.lineTo(cx + pBot.sx, cy + pBot.sy);
      rCtx.stroke();
      rCtx.setLineDash([]);
      rCtx.fillStyle = canUseStairs ? '#f3c969' : 'rgba(216, 165, 74, 0.65)';
      for (const pt of [pTop, pBot]) {
        if (!pt.offRadar) {
          rCtx.fillRect(cx + pt.sx - 2, cy + pt.sy - 2, 4, 4);
        }
      }
      rCtx.restore();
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

    // Tracked Errand edge chevron when off-radar (emerald)
    if (offRadarErrand) {
      rCtx.save();
      rCtx.translate(offRadarErrand.x, offRadarErrand.y);
      rCtx.rotate(offRadarErrand.angle);
      rCtx.fillStyle = `rgba(69, 217, 156, ${0.32 + pulse * 0.38})`;
      rCtx.beginPath();
      rCtx.arc(0, 0, 7.5 + pulse * 2.5, 0, Math.PI * 2);
      rCtx.fill();
      rCtx.fillStyle = '#45d99c';
      rCtx.strokeStyle = '#0c1812';
      rCtx.lineWidth = 1.2;
      rCtx.beginPath();
      rCtx.moveTo(6.5, 0);
      rCtx.lineTo(-4, -4.5);
      rCtx.lineTo(-2, 0);
      rCtx.lineTo(-4, 4.5);
      rCtx.closePath();
      rCtx.fill();
      rCtx.stroke();
      rCtx.restore();
    }

    // Nearest Changing Table edge chevron when off-radar during diaper alert (sky-cyan)
    if (offRadarChanging) {
      rCtx.save();
      rCtx.translate(offRadarChanging.x, offRadarChanging.y);
      rCtx.rotate(offRadarChanging.angle);
      rCtx.fillStyle = `rgba(56, 189, 248, ${0.36 + pulse * 0.44})`;
      rCtx.beginPath();
      rCtx.arc(0, 0, 8 + pulse * 2.8, 0, Math.PI * 2);
      rCtx.fill();
      rCtx.fillStyle = '#38bdf8';
      rCtx.strokeStyle = '#071722';
      rCtx.lineWidth = 1.2;
      rCtx.beginPath();
      rCtx.moveTo(7, 0);
      rCtx.lineTo(-4, -4.8);
      rCtx.lineTo(-2, 0);
      rCtx.lineTo(-4, 4.8);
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

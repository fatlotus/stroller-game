import {
  MAX_TRACK_DURATION_MS,
  TRACK_MAX_EVENTS,
  TRACK_MAX_FRAMES_CLIENT,
  TRACK_MAX_PAYLOAD_BYTES,
  TRACK_SAMPLE_INTERVAL_MS,
  encodeViewMask,
  type DecodedViewMask,
  type DeviceType,
  type GameplayTrackPayload,
  type TrackEndReason,
  type TrackEvent,
  type TrackEventKind,
  type TrackEventMeta,
  type TrackFrame,
} from '../../shared/telemetry';
import type { GearId, NeighborhoodId } from '../../shared/types';

export function detectDeviceType(): DeviceType {
  if (typeof window === 'undefined') return 'desktop';
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const maxTouch = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints ?? 0) : 0;
  const narrow = window.innerWidth <= 900;
  return coarse || (maxTouch > 0 && narrow) ? 'mobile' : 'desktop';
}

function roundTo(n: number, places: number): number {
  const f = Math.pow(10, places);
  return Math.round(n * f) / f;
}

function sanitizeErrorMessage(raw: unknown): string {
  const str =
    raw instanceof Error
      ? `${raw.name}: ${raw.message}`
      : typeof raw === 'string'
        ? raw
        : 'Unknown error';
  return str
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/\?[^\s]+/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 140);
}

export interface SampleFrameInput {
  lng: number;
  lat: number;
  heading: number;
  speed: number;
  groundY: number;
  camDxM: number;
  camDzM: number;
  camBearingDeg: number;
  camPitchDeg: number;
  camZoom: number;
  view: DecodedViewMask;
  flags: number;
  angryLevel: number;
  energy: number;
  score: number;
  fps: number;
  neighborhood: NeighborhoodId;
  gearId: GearId;
}

export class TrackRecorder {
  public readonly deviceType: DeviceType = detectDeviceType();
  private running = false;
  private startPerfMs = 0;
  private lastSamplePerfMs = 0;
  private segmentNeighborhood: NeighborhoodId = 'brooklyn-heights';
  private segmentGearId: GearId = 'uppababy';
  private frames: TrackFrame[] = [];
  private events: TrackEvent[] = [];
  private listenersBound = false;
  private latestNeighborhood: NeighborhoodId = 'brooklyn-heights';
  private latestGearId: GearId = 'uppababy';
  private lastWallBumpEventPerf = 0;
  private pausedAtPerfMs: number | null = null;

  public start(neighborhood: NeighborhoodId, gearId: GearId): void {
    this.segmentNeighborhood = neighborhood;
    this.segmentGearId = gearId;
    this.latestNeighborhood = neighborhood;
    this.latestGearId = gearId;
    this.pausedAtPerfMs = null;
    this.resetSegment(performance.now());
    this.running = true;
    this.bindLifecycleListeners();
  }

  public pause(nowPerfMs = performance.now()): void {
    if (this.running && this.pausedAtPerfMs === null) {
      this.pausedAtPerfMs = nowPerfMs;
    }
  }

  public resume(nowPerfMs = performance.now()): void {
    if (this.pausedAtPerfMs !== null) {
      const delta = Math.max(0, nowPerfMs - this.pausedAtPerfMs);
      this.startPerfMs += delta;
      if (Number.isFinite(this.lastSamplePerfMs)) {
        this.lastSamplePerfMs += delta;
      }
      this.pausedAtPerfMs = null;
    }
  }

  public stop(reason: TrackEndReason = 'manual'): void {
    if (!this.running) return;
    this.flush(reason, true);
    this.running = false;
    this.pausedAtPerfMs = null;
    this.unbindLifecycleListeners();
  }

  private resetSegment(nowPerfMs: number): void {
    this.startPerfMs = nowPerfMs;
    this.lastSamplePerfMs = -Infinity;
    if (this.pausedAtPerfMs !== null) {
      this.pausedAtPerfMs = nowPerfMs;
    }
    this.segmentNeighborhood = this.latestNeighborhood;
    this.segmentGearId = this.latestGearId;
    this.frames = [];
    this.events = [];
  }

  public recordEvent(
    kind: TrackEventKind,
    lng?: number,
    lat?: number,
    meta?: TrackEventMeta,
  ): void {
    if (!this.running) return;
    const now = performance.now();
    if (kind === 'wall_bump' && now - this.lastWallBumpEventPerf < 1500) {
      return;
    }
    if (kind === 'wall_bump') {
      this.lastWallBumpEventPerf = now;
    }
    if (this.events.length >= TRACK_MAX_EVENTS) return;
    const t = Math.max(0, Math.min(MAX_TRACK_DURATION_MS, Math.round(now - this.startPerfMs)));
    const evt: TrackEvent = { t, k: kind };
    if (typeof lng === 'number' && Number.isFinite(lng)) evt.lng = roundTo(lng, 6);
    if (typeof lat === 'number' && Number.isFinite(lat)) evt.lat = roundTo(lat, 6);
    if (meta) evt.meta = meta;
    this.events.push(evt);
  }

  public maybeSample(input: SampleFrameInput, nowPerfMs = performance.now()): void {
    if (!this.running || this.pausedAtPerfMs !== null) return;
    this.latestNeighborhood = input.neighborhood;
    this.latestGearId = input.gearId;

    const elapsed = nowPerfMs - this.startPerfMs;

    // Strict 30-second segment cap: never put more than 30s of gameplay in one track.
    if (elapsed >= MAX_TRACK_DURATION_MS || this.frames.length >= TRACK_MAX_FRAMES_CLIENT) {
      this.flush('segment_full', false);
      this.resetSegment(nowPerfMs);
    }

    if (nowPerfMs - this.lastSamplePerfMs < TRACK_SAMPLE_INTERVAL_MS) return;
    this.lastSamplePerfMs = nowPerfMs;

    const tMs = Math.max(0, Math.min(MAX_TRACK_DURATION_MS, Math.round(nowPerfMs - this.startPerfMs)));
    const frame: TrackFrame = [
      tMs,
      roundTo(input.lng, 6),
      roundTo(input.lat, 6),
      roundTo(input.heading, 3),
      roundTo(input.speed, 2),
      roundTo(input.groundY, 2),
      roundTo(input.camDxM, 2),
      roundTo(input.camDzM, 2),
      roundTo(input.camBearingDeg, 1),
      roundTo(input.camPitchDeg, 1),
      roundTo(input.camZoom, 2),
      encodeViewMask(input.view),
      input.flags & 0xffff,
      Math.max(0, Math.min(40, Math.round(input.angryLevel * 10))),
      Math.max(0, Math.min(100, Math.round(input.energy))),
      Math.max(0, Math.round(input.score)),
      Math.max(0, Math.min(240, Math.round(input.fps))),
    ];
    this.frames.push(frame);
  }

  public flush(endReason: TrackEndReason, useBeacon: boolean): boolean {
    if (this.frames.length < 3) {
      return false;
    }

    // Grab and clear synchronously so visibilitychange + pagehide never double-send the same track.
    const frames = this.frames;
    const events = this.events;
    const neighborhood = this.segmentNeighborhood;
    const gearId = this.segmentGearId;
    const durationMs = Math.min(
      MAX_TRACK_DURATION_MS,
      Math.max(frames[frames.length - 1][0], Math.round(performance.now() - this.startPerfMs)),
    );

    this.resetSegment(performance.now());

    const payload = this.fitPayloadBudget({
      v: 1,
      deviceType: this.deviceType,
      durationMs,
      endReason,
      neighborhood,
      gearId,
      frames,
      events,
    });

    const json = JSON.stringify(payload);
    if (json.length > TRACK_MAX_PAYLOAD_BYTES + 4_000) {
      return false;
    }

    const endpoint = '/api/tracks';
    if (useBeacon && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      try {
        const blob = new Blob([json], { type: 'application/json' });
        const queued = navigator.sendBeacon(endpoint, blob);
        if (queued) return true;
      } catch {
        // Fall through to keepalive fetch
      }
    }

    try {
      void fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: json,
        keepalive: useBeacon,
      }).catch(() => {
        // Ignore network errors on fire-and-forget telemetry
      });
      return true;
    } catch {
      return false;
    }
  }

  private fitPayloadBudget(payload: GameplayTrackPayload): GameplayTrackPayload {
    let json = JSON.stringify(payload);
    if (json.length <= TRACK_MAX_PAYLOAD_BYTES) return payload;

    // Downsample interior frames cleanly while preserving first and last frame
    let frames = payload.frames;
    while (json.length > TRACK_MAX_PAYLOAD_BYTES && frames.length > 20) {
      const next: TrackFrame[] = [frames[0]];
      for (let i = 1; i < frames.length - 1; i += 2) {
        next.push(frames[i]);
      }
      next.push(frames[frames.length - 1]);
      frames = next;
      payload = { ...payload, frames };
      json = JSON.stringify(payload);
    }
    return payload;
  }

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      this.flush('tab_hide', true);
    }
  };

  private handlePageHide = (): void => {
    this.flush('tab_close', true);
  };

  private handleBeforeUnload = (): void => {
    this.flush('tab_close', true);
  };

  private handleWindowError = (evt: ErrorEvent): void => {
    if (!this.running) return;
    this.recordEvent('js_error', undefined, undefined, {
      message: sanitizeErrorMessage(evt.error ?? evt.message),
    });
  };

  private handleUnhandledRejection = (evt: PromiseRejectionEvent): void => {
    if (!this.running) return;
    this.recordEvent('js_error', undefined, undefined, {
      message: sanitizeErrorMessage(evt.reason),
    });
  };

  private bindLifecycleListeners(): void {
    if (this.listenersBound) return;
    this.listenersBound = true;
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('pagehide', this.handlePageHide);
    window.addEventListener('beforeunload', this.handleBeforeUnload);
    window.addEventListener('error', this.handleWindowError);
    window.addEventListener('unhandledrejection', this.handleUnhandledRejection);
  }

  private unbindLifecycleListeners(): void {
    if (!this.listenersBound) return;
    this.listenersBound = false;
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('pagehide', this.handlePageHide);
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    window.removeEventListener('error', this.handleWindowError);
    window.removeEventListener('unhandledrejection', this.handleUnhandledRejection);
  }
}

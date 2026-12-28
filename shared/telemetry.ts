import type { GearId, NeighborhoodId, WakePhase } from './types';

export const MAX_TRACK_DURATION_MS = 30_000;
export const TRACK_SAMPLE_INTERVAL_MS = 100; // 10 Hz -> max 301 frames per 30s track
export const TRACK_MAX_FRAMES_CLIENT = 301;
export const TRACK_MAX_FRAMES_SERVER = 320;
export const TRACK_MAX_EVENTS = 120;
export const TRACK_MAX_PAYLOAD_BYTES = 58_000; // safely below 64 KB sendBeacon limit

export type DeviceType = 'desktop' | 'mobile';
export type TrackEndReason = 'segment_full' | 'tab_close' | 'tab_hide' | 'manual';

export type TrackCameraMode = 'third-person' | 'chase' | 'overhead';
export type TrackLookAngle = 'forward' | 'down';
export type TrackGroundMode = 'stylized' | 'satellite';

export const FrameFlags = {
  INPUT_FWD: 1 << 0,
  INPUT_REV: 1 << 1,
  INPUT_LEFT: 1 << 2,
  INPUT_RIGHT: 1 << 3,
  INPUT_BOOST: 1 << 4,
  INPUT_POINTER: 1 << 5,
  COL_BUILDING: 1 << 6,
  COL_BQE: 1 << 7,
  COL_CUSTOM: 1 << 8,
  COL_WATER: 1 << 9,
  STATE_MODAL: 1 << 10,
  STATE_MINIGAME_FEED: 1 << 11,
  STATE_MINIGAME_BURP: 1 << 12,
  STATE_FLYING: 1 << 13,
  STATE_CAM_OCCLUDED: 1 << 14,
} as const;

export const DRIVE_INPUT_MASK =
  FrameFlags.INPUT_FWD |
  FrameFlags.INPUT_REV |
  FrameFlags.INPUT_LEFT |
  FrameFlags.INPUT_RIGHT |
  FrameFlags.INPUT_POINTER;

export const COLLISION_MASK =
  FrameFlags.COL_BUILDING |
  FrameFlags.COL_BQE |
  FrameFlags.COL_CUSTOM |
  FrameFlags.COL_WATER;

/**
 * Compact 17-element numeric tuple per sampled frame:
 * [0]  tMs           - elapsed ms from segment start (0..30000)
 * [1]  lng           - player longitude (6 decimals)
 * [2]  lat           - player latitude (6 decimals)
 * [3]  headingRad    - player heading in radians (3 decimals)
 * [4]  speedMps      - player speed in m/s (2 decimals)
 * [5]  groundY       - player elevation in meters (2 decimals)
 * [6]  camDxM        - camera center east offset from player in meters (2 decimals)
 * [7]  camDzM        - camera center south offset from player in meters (2 decimals)
 * [8]  camBearingDeg - MapLibre camera bearing in degrees (1 decimal)
 * [9]  camPitchDeg   - MapLibre camera pitch in degrees (1 decimal)
 * [10] camZoom       - MapLibre camera zoom (2 decimals)
 * [11] viewMask      - packed cameraMode, lookAngle, groundMode, show3D, wakePhase
 * [12] flags         - FrameFlags bitmask
 * [13] angry10       - Math.round(angryLevel * 10) (0..40)
 * [14] energy        - Math.round(energy) (0..100)
 * [15] score         - Math.round(score)
 * [16] fps           - smoothed FPS estimate (0..240)
 */
export type TrackFrame = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

const CAMERA_MODES: readonly TrackCameraMode[] = ['third-person', 'chase', 'overhead'];
const WAKE_PHASES: readonly WakePhase[] = ['fresh', 'hungry', 'witching', 'nap'];

export interface DecodedViewMask {
  cameraMode: TrackCameraMode;
  lookAngle: TrackLookAngle;
  groundMode: TrackGroundMode;
  show3D: boolean;
  wakePhase: WakePhase;
}

export function encodeViewMask(state: DecodedViewMask): number {
  const camIdx = Math.max(0, CAMERA_MODES.indexOf(state.cameraMode)) & 0b11;
  const lookBit = state.lookAngle === 'down' ? 1 : 0;
  const groundBit = state.groundMode === 'satellite' ? 1 : 0;
  const show3DBit = state.show3D ? 1 : 0;
  const wakeIdx = Math.max(0, WAKE_PHASES.indexOf(state.wakePhase)) & 0b11;
  return camIdx | (lookBit << 2) | (groundBit << 3) | (show3DBit << 4) | (wakeIdx << 5);
}

export function decodeViewMask(mask: number): DecodedViewMask {
  const safe = Number.isFinite(mask) ? Math.floor(mask) : 0;
  const camIdx = safe & 0b11;
  const wakeIdx = (safe >> 5) & 0b11;
  return {
    cameraMode: CAMERA_MODES[camIdx] ?? 'third-person',
    lookAngle: (safe & (1 << 2)) !== 0 ? 'down' : 'forward',
    groundMode: (safe & (1 << 3)) !== 0 ? 'satellite' : 'stylized',
    show3D: (safe & (1 << 4)) !== 0,
    wakePhase: WAKE_PHASES[wakeIdx] ?? 'fresh',
  };
}

export type TrackEventKind =
  | 'spawn'
  | 'venue_open'
  | 'venue_action'
  | 'errand_done'
  | 'list_complete'
  | 'feed_start'
  | 'feed_done'
  | 'burp_start'
  | 'burp_done'
  | 'nap_achieved'
  | 'diaper_needed'
  | 'diaper_changed'
  | 'diaper_blowout'
  | 'meltdown'
  | 'fast_travel'
  | 'gear_change'
  | 'wall_bump'
  | 'js_error';

export const ALLOWED_EVENT_KINDS: ReadonlySet<TrackEventKind> = new Set<TrackEventKind>([
  'spawn',
  'venue_open',
  'venue_action',
  'errand_done',
  'list_complete',
  'feed_start',
  'feed_done',
  'burp_start',
  'burp_done',
  'nap_achieved',
  'diaper_needed',
  'diaper_changed',
  'diaper_blowout',
  'meltdown',
  'fast_travel',
  'gear_change',
  'wall_bump',
  'js_error',
]);

export interface TrackEventMeta {
  venueId?: string;
  actionId?: string;
  gearId?: GearId;
  neighborhood?: NeighborhoodId;
  ok?: boolean;
  reason?: string;
  kind?: string;
  label?: string;
  hits?: number;
  message?: string;
}

export const ALLOWED_EVENT_META_KEYS: ReadonlySet<keyof TrackEventMeta> = new Set([
  'venueId',
  'actionId',
  'gearId',
  'neighborhood',
  'ok',
  'reason',
  'kind',
  'label',
  'hits',
  'message',
]);

export interface TrackEvent {
  t: number; // ms since segment start (0..30000)
  k: TrackEventKind;
  lng?: number;
  lat?: number;
  meta?: TrackEventMeta;
}

/**
 * Privacy-preserving 30-second gameplay track payload.
 * Intentionally excludes player handles, player/session IDs, IP addresses,
 * user-agent strings, and viewport/hardware fingerprints.
 */
export interface GameplayTrackPayload {
  v: 1;
  deviceType: DeviceType;
  durationMs: number;
  endReason: TrackEndReason;
  neighborhood: NeighborhoodId;
  gearId: GearId;
  frames: TrackFrame[];
  events: TrackEvent[];
}

export type TrackAnomalyFlag =
  | 'stuck_collider'
  | 'stalled_input'
  | 'gave_up_early'
  | 'idle_dropoff'
  | 'elevation_glitch'
  | 'low_fps'
  | 'js_error'
  | 'high_wall_hits'
  | 'minigame_struggle'
  | 'meltdown';

export type StuckCause = 'building' | 'bqe' | 'custom_asset' | 'water' | 'stalled';

export interface StuckRegion {
  startMs: number;
  endMs: number;
  durationMs: number;
  lng: number;
  lat: number;
  cause: StuckCause;
  displacementM: number;
  avgSpeed: number;
  collisionCount: number;
}

export interface ElevationSpike {
  tMs: number;
  lng: number;
  lat: number;
  fromY: number;
  toY: number;
  deltaY: number;
  horizM: number;
}

export interface TrackAnalysis {
  frameCount: number;
  durationMs: number;
  distanceM: number;
  maxSpeed: number;
  avgSpeed: number;
  avgFps: number;
  minFps: number;
  stuckSeconds: number;
  idleSeconds: number;
  trailingIdleSeconds: number;
  wallHits: number;
  venuesOpened: number;
  errandsDone: number;
  meltdowns: number;
  jsErrors: number;
  minigameFailures: number;
  startLng: number;
  startLat: number;
  endLng: number;
  endLat: number;
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
  stuckRegions: StuckRegion[];
  elevationSpikes: ElevationSpike[];
  flags: TrackAnomalyFlag[];
  anomalyScore: number;
}

export interface StoredTrackSummary {
  id: string;
  createdAt: number; // unix epoch ms rounded down to nearest second
  deviceType: DeviceType;
  durationMs: number;
  endReason: TrackEndReason;
  neighborhood: NeighborhoodId;
  gearId: GearId;
  frameCount: number;
  distanceM: number;
  maxSpeed: number;
  avgFps: number;
  stuckSeconds: number;
  idleSeconds: number;
  wallHits: number;
  venuesOpened: number;
  errandsDone: number;
  meltdowns: number;
  jsErrors: number;
  startLng: number;
  startLat: number;
  endLng: number;
  endLat: number;
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
  anomalyScore: number;
  flags: TrackAnomalyFlag[];
}

export interface StoredTrackDetail extends StoredTrackSummary {
  payload: GameplayTrackPayload;
  analysis: TrackAnalysis;
}

import {
  BROOKLYN_BOUNDS,
  CHANGING_TABLE_VENUES,
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LNG,
  NEIGHBORHOOD_BY_ID,
  VENUES,
  VENUE_BY_ID,
  distanceMeters,
  getNearestNeighborhood,
  pickRandomSpawnPoint,
} from '../../shared/brooklynData';
import {
  JOG_WORKOUT_MIN_SPEED_MPS,
  JOG_WORKOUT_TARGET_SEC,
  generateErrandList,
} from '../../shared/errands';
import { GEAR_BY_ID } from '../../shared/gear';
import type {
  DiaperStatus,
  ErrandItem,
  ErrandListState,
  FeedEvent,
  GameOverReason,
  GearId,
  HotspotState,
  LeaderboardEntry,
  NeighborhoodId,
  NeighborhoodSpawnPoint,
  PlayerStatePayload,
  RemotePlayer,
  Venue,
  VenueAction,
  VenueCategory,
  WakePhase,
} from '../../shared/types';
import {
  FrameFlags,
  decodeViewMask,
  type DecodedViewMask,
  type DeviceType,
  type StoredTrackDetail,
  type TrackEvent,
  type TrackFrame,
} from '../../shared/telemetry';
import { SoundEngine } from '../audio/soundEngine';
import { Brooklyn3DLayer } from '../map/brooklyn3DLayer';
import { resolveBqeCollision } from '../map/bqePromenade';
import { BrooklynMap, type CameraMode, type GroundMode, type LookAngle } from '../map/brooklynMap';
import { WATERFRONT_PIER_ZONES, getWaterfrontSubZone } from '../map/brooklynWaterfront';
import { getFortGreeneSubZone } from '../map/fortGreenePark';
import { getMcCarrenSubZone } from '../map/mccarrenPark';
import { MultiplayerClient } from '../network/multiplayerClient';
import { TrackRecorder } from '../telemetry/trackRecorder';
import { BuildingStore } from './buildingStore';
import { resolveCustomAssetCollision } from './customColliders';
import { ElevationField } from './elevationField';
import {
  EntityRenderer,
  type AmbientNpc,
  type LocalRenderState,
  type PointerSteerIndicator,
} from './entityRenderer';
import type { GameOverSummary } from '../ui/gameOverStats';

export type { GameOverSummary };

export interface ReplaySnapshot {
  trackId: string;
  deviceType: DeviceType;
  playing: boolean;
  timeMs: number;
  durationMs: number;
  speed: number;
  freeCamera: boolean;
  lng: number;
  lat: number;
  heading: number;
  speedMps: number;
  groundY: number;
  flags: number;
  view: DecodedViewMask;
  angryLevel: number;
  energy: number;
  score: number;
  fps: number;
  neighborhood: NeighborhoodId;
  activeEvents: TrackEvent[];
}

export interface HudSnapshot {
  name: string;
  neighborhood: NeighborhoodId;
  subZone: string | null;
  onPierLabel: string | null;
  gearId: GearId;
  score: number;
  combo: number;
  angryLevel: number;
  angryStars: number;
  wakePhase: WakePhase;
  wakeProgress: number; // 0..1
  energy: number; // 0..100
  jogging: boolean;
  outOfCoffee: boolean;
  jogWorkoutSec: number;
  jogWorkoutTargetSec: number;
  speedMph: number;
  onlineCount: number;
  wsConnected: boolean;
  hotSpot: HotspotState;
  hotSpotVenueIds: string[];
  hotSpotDistMeters: number;
  hotSpotArrowDeg: number;
  errandList: ErrandListState;
  errandDistances: Record<string, number>;
  trackedErrandArrowDeg: number;
  trackedErrandDistMeters: number;
  elevationM: number;
  onPromenade: boolean;
  onStairName: string | null;
  nearestVenue: Venue | null;
  burpReadyTimer: number;
  meltdownTimer: number | null;
  diaperStatus: DiaperStatus;
  diaperTimer: number | null;
  diaperMaxSec: number;
  diaperProgress: number; // 0..1
  nearestChangingVenueName: string | null;
  nearestChangingDistM: number;
  nearestChangingArrowDeg: number;
  diapersChanged: number;
  show3D: boolean;
  cameraMode: CameraMode;
  lookAngle: LookAngle;
  groundMode: GroundMode;
  feedCooldownSec: number;
  burpCooldownSec: number;
  venueCooldownSec: number;
  muted: boolean;
  paused: boolean;
  gameOver: boolean;
  inVenueId: string | null;
  nearbyRemoteAtVenue: string | null;
  activeMinigame: 'none' | 'feed' | 'burp';
  feedState: { cursor: number; progress: number; zoneStart: number; zoneWidth: number };
  burpState: {
    cursor: number;
    hits: number;
    attempts: Array<'pending' | 'hit' | 'miss'>;
    feedback: string;
    inSweetZone: boolean;
    triesLeft: number;
  };
}

export interface GameUiCallbacks {
  onHudUpdate: (snap: HudSnapshot) => void;
  onFeedEvent: (evt: FeedEvent) => void;
  onToast: (text: string, tone: 'gold' | 'sage' | 'danger' | 'neutral') => void;
  onBanner: (title: string, subtitle: string, kind: 'nap' | 'meltdown' | 'errand') => void;
  onOpenVenue: (venue: Venue) => void;
  onCloseModals: () => void;
  onLeaderboard: (entries: LeaderboardEntry[]) => void;
  onGameOver: (summary: GameOverSummary) => void;
}

const VENUE_TRIGGER_METERS = 52;
const HOTSPOT_DURATION_MS = 120_000;
const ALL_NEIGHBORHOODS: NeighborhoodId[] = ['brooklyn-heights', 'park-slope', 'williamsburg'];
const SOCIAL_COOLDOWN_MS = 45_000;
const CARE_COOLDOWN_MS = 15_000;
const CARE_MINIGAME_COOLDOWN_MS = 20_000;
const BURP_FAIL_COOLDOWN_MS = 10_000;
const DIAPER_FIRST_MIN_SEC = 45;
const DIAPER_FIRST_MAX_SEC = 60;
const DIAPER_NEXT_MIN_SEC = 55;
const DIAPER_NEXT_MAX_SEC = 75;
const DIAPER_TIME_LIMIT_SEC = 60;
const DIAPER_URGENT_SEC = 18;
const DIAPER_PREVENTIVE_PTS = 60;
const DIAPER_CLUTCH_PTS = 350;
const DIAPER_CLUTCH_SEC = 15;
const NPC_COLORS = ['#c48a5a', '#5d8a66', '#d95d39', '#d6c3a5', '#7b8fa1', '#a66d5e'];

// Piecewise-linear East River western bulkhead boundary [lat, minLng] (sorted ascending by lat).
// Walkable piers west of this line are explicitly allowed via WATERFRONT_PIER_ZONES.
const EAST_RIVER_SHORELINE: ReadonlyArray<readonly [number, number]> = [
  [40.655, -74.007],
  [40.69, -74.0032],
  [40.6924, -74.0019],
  [40.6941, -74.0011],
  [40.6957, -73.9997],
  [40.6971, -73.9988],
  [40.6988, -73.998],
  [40.7002, -73.9973],
  [40.702, -73.996],
  [40.7031, -73.9952],
  [40.7042, -73.9949],
  [40.705, -73.9885],
  [40.7052, -73.988],
  [40.7068, -73.972],
  [40.7098, -73.9695],
  [40.7135, -73.969],
  [40.716, -73.9682],
  [40.7195, -73.9648],
  [40.7225, -73.9628],
  [40.726, -73.9622],
  [40.734, -73.962],
];

function getEastRiverMinLng(lat: number): number {
  const pts = EAST_RIVER_SHORELINE;
  if (lat <= pts[0][0]) return pts[0][1];
  const last = pts.length - 1;
  if (lat >= pts[last][0]) return pts[last][1];
  for (let i = 0; i < last; i++) {
    const lat0 = pts[i][0];
    const lat1 = pts[i + 1][0];
    if (lat >= lat0 && lat <= lat1) {
      const t = (lat - lat0) / (lat1 - lat0 || 1e-9);
      return pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t;
    }
  }
  return pts[0][1];
}

function isInsideWaterfrontPier(lng: number, lat: number): boolean {
  for (let z = 0; z < WATERFRONT_PIER_ZONES.length; z++) {
    const poly = WATERFRONT_PIER_ZONES[z].polygon;
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0];
      const yi = poly[i][1];
      const xj = poly[j][0];
      const yj = poly[j][1];
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi) {
        inside = !inside;
      }
    }
    if (inside) return true;
  }
  return false;
}

function isInEastRiverWater(lng: number, lat: number): boolean {
  if (isInsideWaterfrontPier(lng, lat)) return false;
  return lng < getEastRiverMinLng(lat);
}

function formatMmSs(totalSec: number): string {
  const sec = Math.max(0, Math.ceil(totalSec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export class GameEngine {
  private map: BrooklynMap;
  private buildingStore: BuildingStore;
  private elevationField = new ElevationField();
  private layer3D: Brooklyn3DLayer;
  private renderer: EntityRenderer;
  private sound = new SoundEngine();
  private mp: MultiplayerClient;
  private recorder = new TrackRecorder();
  private lastFrameFlags = 0;

  // Replay mode state (never connects multiplayer or records telemetry)
  private replayMode = false;
  private replayTrack: StoredTrackDetail | null = null;
  private replayPlaying = false;
  private replayTimeMs = 0;
  private replaySpeed = 1;
  private replayFreeCamera = false;
  private replayRafId: number | null = null;
  private replayLastTs = 0;
  private replayLastZoneKey = '';
  private replayLastTickPush = 0;
  private replayOnTick: ((snap: ReplaySnapshot) => void) | null = null;

  private rafId: number | null = null;
  private lastTs = 0;
  private avgFrameMs = 16.7;
  private lastHudPush = 0;
  private running = false;
  private tabPaused = false;
  private pausedAtMs = 0;
  private gameOver = false;
  private personalBestScore = GameEngine.loadPersonalBest();
  private idleRegroundCount = 0;
  private lastIdleRegroundAt = 0;
  private flyStartedAt = 0;
  private pendingTeleportAnchor: {
    lng: number;
    lat: number;
    setAt: number;
    retargetCount: number;
  } | null = null;
  private readonly sessionJitterForward = (Math.random() * 2 - 1) * 3.0;
  private readonly sessionJitterLateral = (Math.random() * 2 - 1) * 1.2;
  private lastSpawnIdByNeighborhood = new Map<NeighborhoodId, string>();
  private initialSpawnPoint: NeighborhoodSpawnPoint | null = null;

  // Player state
  public playerName = 'Brooklyn_Parent';
  private playerId = '';
  public gearId: GearId = 'uppababy';
  public neighborhood: NeighborhoodId = 'brooklyn-heights';
  private lng = -73.9936;
  private lat = 40.6958;
  private heading = 0;
  private speed = 0;
  private currentGroundY = 0;
  private currentPitchRad = 0;
  private score = 0;
  private venuesVisited = 0;
  private burpsLanded = 0;
  private feedsCompleted = 0;
  private napsAchieved = 0;
  private playdatesHad = 0;
  private peakCombo = 1.0;
  private distanceWalkedM = 0;
  private runDurationSec = 0;
  private combo = 1.0;
  private comboTimer = 0;
  private lastVenueCategory: VenueCategory | null = null;
  private statusText = 'Cruising';
  private inVenueId: string | null = null;

  // Baby & Care loop
  private angryLevel = 0.0; // 0.0 .. 4.0
  private lastReportedStar = 0;
  private energy = 100;
  private isJogging = false;
  private outOfCoffee = false;
  private lastCoffeeBonkToastAt = 0;
  private wakePhase: WakePhase = 'fresh';
  private wakeElapsed = 0;
  private fedInWindow = false;
  private burpReadyTimer = 0;
  private napTimer = 0;
  private meltdownCountdown: number | null = null;
  private diaperStatus: DiaperStatus = 'clean';
  private diaperCooldownTimer = 50;
  private diaperTimer: number | null = null;
  private diapersChanged = 0;
  private nearestChangingVenue: Venue | null = null;
  private nearestChangingDistM = 0;
  private nearestChangingArrowDeg = 0;

  // Mini-games
  private activeMinigame: 'none' | 'feed' | 'burp' = 'none';
  private feedHolding = false;
  private feedCursor = 0.12;
  private feedProgress = 0;
  private feedZoneStart = 0.34;
  private feedZoneWidth = 0.28;

  private static readonly BURP_ZONE_MIN = 0.33;
  private static readonly BURP_ZONE_MAX = 0.67;
  private static readonly BURP_MAX_TRIES = 5;

  private burpCursor = 0.14;
  private burpDir = 1;
  private burpAttempts: Array<'pending' | 'hit' | 'miss'> = ['pending', 'pending', 'pending'];
  private burpTriesUsed = 0;
  private burpMisses = 0;
  private burpHits = 0;
  private burpFinished = false;
  private burpCloseTimer: number | null = null;
  private burpFinishPendingOnResume = false;
  private burpFeedback = 'Tap SPACE when the needle hits green!';

  // Multiplayer & World
  private wsConnected = false;
  private remotes = new Map<string, RemotePlayer>();
  private remoteTargets = new Map<string, RemotePlayer>();
  private hotspots: Record<NeighborhoodId, HotspotState> = {
    'brooklyn-heights': {
      venueId: 'bh-vineapple',
      expiresAt: Date.now() + HOTSPOT_DURATION_MS,
    },
    'park-slope': {
      venueId: 'ps-hungry-ghost',
      expiresAt: Date.now() + HOTSPOT_DURATION_MS,
    },
    williamsburg: {
      venueId: 'wb-devocion',
      expiresAt: Date.now() + HOTSPOT_DURATION_MS,
    },
    'fort-greene': {
      venueId: 'fg-bittersweet',
      expiresAt: Date.now() + HOTSPOT_DURATION_MS,
    },
  };
  private leaderboard: LeaderboardEntry[] = [];
  private npcs: AmbientNpc[] = [];
  private actionCooldowns = new Map<string, number>();
  private feedCooldownUntil = 0;
  private burpCooldownUntil = 0;
  private lastBumpAt = 0;
  private lastWallToastAt = 0;
  private nearestVenue: Venue | null = null;
  private modalOpen = false;
  private hotSpotIdSet = new Set<string>();
  private errandVenueIdSet = new Set<string>();
  private remoteArr: RemotePlayer[] = [];
  private npcSimFrame = 0;

  // Reusable per-frame scratch payloads & bound projector (avoid hot-path allocations)
  private readonly fastProjectWorldToScreen = (
    lng: number,
    lat: number,
    yOffset?: number,
  ): { x: number; y: number } | null =>
    this.layer3D.projectWorldToScreen(lng, lat, yOffset);

  private readonly playerSyncScratch = {
    lng: 0,
    lat: 0,
    heading: 0,
    speed: 0,
    gearId: 'uppababy' as GearId,
    groundY: 0,
    pitchRad: 0,
  };

  private readonly localRenderScratch: LocalRenderState = {
    lng: 0,
    lat: 0,
    heading: 0,
    speed: 0,
    gearId: 'uppababy',
    name: 'Brooklyn_Parent',
    angryLevel: 0,
    boosting: false,
    wakePhase: 'fresh',
    hotSpotVenueId: null,
    hotSpotVenueIds: this.hotSpotIdSet,
    errandVenueIds: this.errandVenueIdSet,
    trackedErrandVenueId: null,
    diaperNeeded: false,
    nearestChangingVenueId: null,
    nearestVenueId: null,
    inVenueId: null,
    pointerSteer: null,
  };

  private readonly statePayloadScratch: PlayerStatePayload = {
    lng: 0,
    lat: 0,
    heading: 0,
    speed: 0,
    score: 0,
    angryStars: 0,
    gearId: 'uppababy',
    statusText: 'Cruising',
    inVenueId: null,
    neighborhood: 'brooklyn-heights',
  };

  // Errands To-Do List state
  private errandList: ErrandListState;
  private recentErrandVenues = new Set<string>();
  private nextListTimer: number | null = null;
  private nextListDueAt = 0;
  private nextListRemainingMs = 0;
  private jogWorkoutSec = 0;
  private lastJogHalfwayToast = false;

  private static readonly PERSONAL_BEST_KEY = 'gts_personal_best_v1';

  private static loadPersonalBest(): number {
    try {
      const raw = window.localStorage.getItem(GameEngine.PERSONAL_BEST_KEY);
      const val = raw ? Number(raw) : 0;
      return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
    } catch {
      return 0;
    }
  }

  private savePersonalBest(score: number): void {
    try {
      window.localStorage.setItem(GameEngine.PERSONAL_BEST_KEY, String(Math.max(0, Math.round(score))));
    } catch {
      // Ignore storage errors (private mode / quota)
    }
  }

  // Input state
  private keys = new Set<string>();
  private touchDirs = new Set<string>();
  private readonly mapContainer: HTMLElement;
  private activePointers = new Set<number>();
  private pointerSteerActive = false;
  private pointerSteerId: number | null = null;
  private pointerOriginX = 0;
  private pointerOriginY = 0;
  private pointerSteerX = 0;
  private pointerSteerY = 0;
  private readonly pointerSteerVisual: PointerSteerIndicator = {
    active: false,
    originX: 0,
    originY: 0,
    knobX: 0,
    knobY: 0,
    radius: 56,
    mode: 'steer',
    reversing: false,
    steerNorm: 0,
  };

  constructor(
    mapContainer: HTMLElement,
    gameCanvas: HTMLCanvasElement,
    radarCanvas: HTMLCanvasElement,
    initialNeighborhood: NeighborhoodId,
    private readonly ui: GameUiCallbacks,
  ) {
    this.mapContainer = mapContainer;
    this.neighborhood = initialNeighborhood;
    const initialSpawn = this.pickNeighborhoodSpawn(initialNeighborhood);
    this.initialSpawnPoint = initialSpawn;
    this.lng = initialSpawn.lng;
    this.lat = initialSpawn.lat;
    this.heading = (initialSpawn.bearing * Math.PI) / 180;
    this.errandList = generateErrandList(initialNeighborhood, 1, 0, 0);
    this.syncErrandVenueIdSet();
    this.pickNearestTrackedErrand();

    this.buildingStore = new BuildingStore((tileKey, buildings) => {
      this.layer3D.buildTile(tileKey, buildings);
      const radius = this.getGearRadius();
      if (
        this.pendingTeleportAnchor !== null &&
        performance.now() - this.pendingTeleportAnchor.setAt < 2500
      ) {
        if (this.buildingStore.getClearanceMeters(this.lng, this.lat, radius + 1.5) < radius + 1.0) {
          const spawn = this.buildingStore.findOpenStreetSpawn(
            this.pendingTeleportAnchor.lng,
            this.pendingTeleportAnchor.lat,
            radius,
          );
          const movedMeters = distanceMeters(this.lng, this.lat, spawn.lng, spawn.lat);
          this.lng = spawn.lng;
          this.lat = spawn.lat;
          if (spawn.heading !== null) {
            this.heading = spawn.heading;
          }
          if (
            this.map.isFlying() &&
            movedMeters > 1.5 &&
            this.pendingTeleportAnchor.retargetCount < 1
          ) {
            this.pendingTeleportAnchor.retargetCount += 1;
            this.flyStartedAt = performance.now();
            this.map.retargetFly(
              this.neighborhood,
              this.lng,
              this.lat,
              (this.heading * 180) / Math.PI,
            );
          } else {
            this.pendingTeleportAnchor = null;
          }
        }
      } else {
        this.pendingTeleportAnchor = null;
        // Push player gently onto sidewalk if newly loaded footprint overlaps current position
        const safe = this.buildingStore.findSafeStreetPoint(this.lng, this.lat, radius);
        this.lng = safe.lng;
        this.lat = safe.lat;
      }
    });
    this.elevationField.setFallbackLookup((lng, lat) =>
      this.buildingStore.getFallbackGroundElev(lng, lat),
    );
    this.layer3D = new Brooklyn3DLayer(this.buildingStore, this.elevationField);
    this.map = new BrooklynMap(mapContainer, initialNeighborhood, this.layer3D, {
      lng: initialSpawn.lng,
      lat: initialSpawn.lat,
      bearing: initialSpawn.bearing,
    });
    this.elevationField.attachMap(this.map.map);
    this.map.map.on('idle', this.handleMapIdle);
    this.renderer = new EntityRenderer(gameCanvas, radarCanvas);

    this.mp = new MultiplayerClient({
      onStatus: (connected) => {
        this.wsConnected = connected;
      },
      onWelcome: (playerId, players, hotspot, leaderboard, feed, hotspots) => {
        this.playerId = playerId;
        this.mergeHotspots(hotspot, hotspots);
        this.leaderboard = leaderboard;
        this.ui.onLeaderboard(leaderboard);
        this.syncRemoteSnapshots(players);
        feed.slice(0, 4).reverse().forEach((e) => this.ui.onFeedEvent(e));
      },
      onSnapshot: (players) => {
        this.syncRemoteSnapshots(players);
      },
      onEvent: (event) => {
        this.ui.onFeedEvent(event);
      },
      onHotspot: (hotspot, venueName, hotspots) => {
        this.mergeHotspots(hotspot, hotspots);
        const currentHoodHotSpot = this.hotspots[this.neighborhood];
        const localVenueName =
          (currentHoodHotSpot && VENUE_BY_ID[currentHoodHotSpot.venueId]?.name) ?? venueName;
        this.ui.onToast(`2x HOT SPOT moved to ${localVenueName}!`, 'gold');
        this.sound.venueChime();
        this.pushHud();
      },
      onLeaderboard: (leaderboard) => {
        this.leaderboard = leaderboard;
        this.ui.onLeaderboard(leaderboard);
      },
      onPlaydateBonus: (partnerName, _venueId, bonus) => {
        if (!this.running || this.gameOver) return;
        this.playdatesHad += 1;
        this.addScore(bonus);
        this.ui.onToast(`PLAYDATE BONUS with ${partnerName}! +${bonus}`, 'sage');
        this.sound.perfectBurp();
      },
    });

    this.spawnNpcsAround(this.lng, this.lat);
    this.bindEvents();
  }

  private handleMapIdle = (): void => {
    if (this.idleRegroundCount >= 3) return;
    const now = performance.now();
    if (this.idleRegroundCount > 0 && now - this.lastIdleRegroundAt < 2000) return;
    this.idleRegroundCount += 1;
    this.lastIdleRegroundAt = now;
    this.elevationField.clearCache();
    this.layer3D.regroundAll();
  };

  private mergeHotspots(
    hotspot?: HotspotState,
    hotspots?: Record<NeighborhoodId, HotspotState>,
  ): void {
    if (hotspots) {
      for (const nid of ALL_NEIGHBORHOODS) {
        if (hotspots[nid]) {
          this.hotspots[nid] = hotspots[nid];
        }
      }
    } else if (hotspot) {
      const nid = VENUE_BY_ID[hotspot.venueId]?.neighborhood ?? 'brooklyn-heights';
      this.hotspots[nid] = hotspot;
    }
  }

  private getActiveHotSpot(): HotspotState {
    return this.hotspots[this.neighborhood];
  }

  private getHotSpotVenueIds(): string[] {
    return ALL_NEIGHBORHOODS.map((nid) => this.hotspots[nid].venueId);
  }

  private getHotSpotVenueIdSet(): Set<string> {
    return new Set(this.getHotSpotVenueIds());
  }

  private isHotSpotVenue(venueId: string): boolean {
    return ALL_NEIGHBORHOODS.some((nid) => this.hotspots[nid].venueId === venueId);
  }

  private pickVenueForNeighborhood(nid: NeighborhoodId, excludeId?: string): Venue {
    const hoodVenues = VENUES.filter((v) => v.neighborhood === nid);
    const pool = hoodVenues.length > 1 && excludeId
      ? hoodVenues.filter((v) => v.id !== excludeId)
      : hoodVenues;
    const source = pool.length > 0 ? pool : VENUES;
    return source[Math.floor(Math.random() * source.length)] ?? VENUES[0];
  }

  private syncRemoteSnapshots(players: RemotePlayer[]): void {
    const activeIds = new Set<string>();
    for (const p of players) {
      if (p.id === this.playerId) continue;
      activeIds.add(p.id);
      this.remoteTargets.set(p.id, p);
      if (!this.remotes.has(p.id)) {
        this.remotes.set(p.id, { ...p });
      }
    }
    for (const id of this.remotes.keys()) {
      if (!activeIds.has(id)) {
        this.remotes.delete(id);
        this.remoteTargets.delete(id);
      }
    }
  }

  private spawnNpcsAround(centerLng: number, centerLat: number): void {
    this.npcs = [];
    const weightedKinds: AmbientNpc['kind'][] = [
      'pedestrian',
      'pedestrian',
      'pedestrian',
      'pedestrian',
      'coffee_walker',
      'coffee_walker',
      'coffee_walker',
      'stroller_parent',
      'stroller_parent',
      'stroller_parent',
      'dogwalker',
      'dogwalker',
      'jogger',
      'jogger',
      'bike',
      'bike',
    ];
    for (let i = 0; i < 48; i++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = 18 + Math.random() * 137;
      const kind = weightedKinds[i % weightedKinds.length];
      const baseSpeed =
        kind === 'bike'
          ? 6.4
          : kind === 'jogger'
            ? 4.1
            : kind === 'stroller_parent'
              ? 1.65
              : kind === 'coffee_walker'
                ? 1.55
                : kind === 'dogwalker'
                  ? 1.6
                  : 1.75;
      const rawLng = centerLng + (Math.cos(angle) * dist) / METERS_PER_DEG_LNG;
      const rawLat = centerLat + (Math.sin(angle) * dist) / METERS_PER_DEG_LAT;
      const safe = this.buildingStore.findSafeStreetPoint(rawLng, rawLat, 1.1);
      this.npcs.push({
        id: i,
        lng: safe.lng,
        lat: safe.lat,
        heading: Math.random() * Math.PI * 2,
        speed: baseSpeed * (0.9 + Math.random() * 0.22),
        kind,
        color: NPC_COLORS[i % NPC_COLORS.length],
      });
    }
  }

  private getGearRadius(): number {
    const type = GEAR_BY_ID[this.gearId].type;
    if (type === 'carrier') return 1.15;
    if (type === 'wagon') return 1.85;
    if (type === 'jogger') return 1.6;
    return 1.55;
  }

  private pickNeighborhoodSpawn(id: NeighborhoodId): NeighborhoodSpawnPoint {
    const spot = pickRandomSpawnPoint(id, this.lastSpawnIdByNeighborhood.get(id));
    this.lastSpawnIdByNeighborhood.set(id, spot.id);
    return spot;
  }

  private syncMapPause(): void {
    const paused = this.modalOpen || this.tabPaused || this.gameOver;
    this.map.setModalPaused(paused);
    this.layer3D.setModalPaused(paused);
  }

  private clearAllInputs(): void {
    this.keys.clear();
    this.touchDirs.clear();
    this.activePointers.clear();
    this.clearPointerSteer();
    this.feedHolding = false;
  }

  public isPausedOrGameOver(): boolean {
    return this.tabPaused || this.gameOver;
  }

  public resumeFromPause(): void {
    if (this.running && !this.gameOver && !this.replayMode && !document.hidden) {
      this.setTabPaused(false);
    }
  }

  private setTabPaused(paused: boolean): void {
    if (paused === this.tabPaused) return;
    if (paused) {
      this.tabPaused = true;
      this.pausedAtMs = Date.now();
      this.clearAllInputs();
      this.speed = 0;
      this.isJogging = false;
      if (this.rafId !== null) {
        window.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      if (this.nextListTimer !== null) {
        window.clearTimeout(this.nextListTimer);
        this.nextListRemainingMs = Math.max(50, this.nextListDueAt - Date.now());
        this.nextListTimer = null;
      }
      if (this.burpCloseTimer !== null) {
        window.clearTimeout(this.burpCloseTimer);
        this.burpCloseTimer = null;
        this.burpFinishPendingOnResume = true;
      }
      this.recorder.pause();
      this.sound.setPaused(true);
      this.syncMapPause();
      this.pushHud();
    } else {
      this.tabPaused = false;
      const pausedDeltaMs = this.pausedAtMs > 0 ? Math.max(0, Date.now() - this.pausedAtMs) : 0;
      this.pausedAtMs = 0;
      if (pausedDeltaMs > 0) {
        if (this.feedCooldownUntil > 0) {
          this.feedCooldownUntil += pausedDeltaMs;
        }
        if (this.burpCooldownUntil > 0) {
          this.burpCooldownUntil += pausedDeltaMs;
        }
        for (const [key, expiresAt] of this.actionCooldowns.entries()) {
          this.actionCooldowns.set(key, expiresAt + pausedDeltaMs);
        }
      }
      this.recorder.resume();
      this.sound.setPaused(false);
      this.syncMapPause();
      if (this.nextListRemainingMs > 0) {
        const rem = this.nextListRemainingMs;
        this.nextListRemainingMs = 0;
        this.scheduleNextErrandList(rem);
      }
      if (this.burpFinishPendingOnResume) {
        this.burpFinishPendingOnResume = false;
        if (this.activeMinigame === 'burp' && this.burpFinished) {
          this.burpCloseTimer = window.setTimeout(() => this.finishBurpMinigame(), 350);
        }
      }
      this.lastTs = performance.now();
      this.mp.sendState(this.buildStatePayload(), false, true);
      this.pushHud();
      if (this.running && !this.gameOver && this.rafId === null) {
        this.rafId = window.requestAnimationFrame(this.loop);
      }
    }
  }

  private resetRunState(neighborhood: NeighborhoodId): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.burpCloseTimer !== null) {
      window.clearTimeout(this.burpCloseTimer);
      this.burpCloseTimer = null;
    }
    if (this.nextListTimer !== null) {
      window.clearTimeout(this.nextListTimer);
      this.nextListTimer = null;
    }
    this.gameOver = false;
    this.tabPaused = false;
    this.pausedAtMs = 0;
    this.modalOpen = false;
    this.burpFinishPendingOnResume = false;
    this.nextListRemainingMs = 0;
    this.nextListDueAt = 0;

    this.score = 0;
    this.venuesVisited = 0;
    this.burpsLanded = 0;
    this.feedsCompleted = 0;
    this.napsAchieved = 0;
    this.playdatesHad = 0;
    this.peakCombo = 1.0;
    this.distanceWalkedM = 0;
    this.runDurationSec = 0;
    this.combo = 1.0;
    this.comboTimer = 0;
    this.lastVenueCategory = null;
    this.statusText = 'Cruising';
    this.inVenueId = null;

    this.angryLevel = 0;
    this.lastReportedStar = 0;
    this.energy = 100;
    this.isJogging = false;
    this.outOfCoffee = false;
    this.lastCoffeeBonkToastAt = 0;
    this.wakePhase = 'fresh';
    this.wakeElapsed = 0;
    this.fedInWindow = false;
    this.burpReadyTimer = 0;
    this.napTimer = 0;
    this.meltdownCountdown = null;
    this.diaperStatus = 'clean';
    this.diaperCooldownTimer =
      DIAPER_FIRST_MIN_SEC + Math.random() * (DIAPER_FIRST_MAX_SEC - DIAPER_FIRST_MIN_SEC);
    this.diaperTimer = null;
    this.diapersChanged = 0;
    this.updateNearestChangingVenue();

    this.activeMinigame = 'none';
    this.feedHolding = false;
    this.burpFinished = false;
    this.actionCooldowns.clear();
    this.feedCooldownUntil = 0;
    this.burpCooldownUntil = 0;
    this.lastBumpAt = 0;
    this.lastWallToastAt = 0;
    this.nearestVenue = null;
    this.clearAllInputs();

    this.errandList = generateErrandList(neighborhood, 1, 0, 0);
    this.recentErrandVenues.clear();
    this.resetJogWorkoutProgress();
    this.syncErrandVenueIdSet();

    this.sound.setPaused(false);
    this.syncMapPause();
  }

  public start(name: string, neighborhood: NeighborhoodId, gearId: GearId): void {
    if (this.replayMode) {
      this.exitReplayMode();
    }
    this.sound.unlock();
    this.playerName = name.trim() || 'Brooklyn_Parent';
    this.gearId = gearId;
    const matchesInitial = this.initialSpawnPoint !== null && neighborhood === this.neighborhood;
    this.neighborhood = neighborhood;

    this.resetRunState(neighborhood);

    const hood = NEIGHBORHOOD_BY_ID[neighborhood];
    const spawnSpot =
      matchesInitial && this.initialSpawnPoint
        ? this.initialSpawnPoint
        : this.pickNeighborhoodSpawn(neighborhood);
    this.initialSpawnPoint = null;
    this.teleportToStreetNear(neighborhood, spawnSpot.lng, spawnSpot.lat, undefined, true, spawnSpot.bearing);

    this.pickNearestTrackedErrand();

    this.running = true;
    this.recorder.start(this.neighborhood, this.gearId);
    this.recorder.recordEvent('spawn', this.lng, this.lat, {
      neighborhood: this.neighborhood,
      gearId: this.gearId,
    });
    (window as unknown as { __gtsPerf?: () => unknown }).__gtsPerf = () => ({
      ...this.layer3D.getPerfStats(),
      frameMs: Math.round(this.avgFrameMs * 10) / 10,
      fps: Math.round(1000 / Math.max(1, this.avgFrameMs)),
      diaperStatus: this.diaperStatus,
      diaperTimer: this.diaperTimer !== null ? Math.round(this.diaperTimer * 10) / 10 : null,
      diaperCooldownTimer: Math.round(this.diaperCooldownTimer * 10) / 10,
      nearestChangingDistM: this.nearestChangingDistM,
      nearestChangingVenue: this.nearestChangingVenue?.id ?? null,
    });
    this.lastTs = performance.now();
    this.mp.connect(this.playerName, this.gearId, this.neighborhood, this.lng, this.lat, this.heading);
    this.sound.venueChime();
    const isTouch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    const rollMsg = isTouch
      ? `Rolled out at ${spawnSpot.label} (${hood.shortName}) on ${GEAR_BY_ID[gearId].shortName}! Hold anywhere & slide to steer!`
      : `Rolled out at ${spawnSpot.label} (${hood.shortName}) on ${GEAR_BY_ID[gearId].shortName}!`;
    this.ui.onToast(rollMsg, 'gold');

    if (document.hidden) {
      this.setTabPaused(true);
    } else {
      this.loop(this.lastTs);
    }
  }

  public restartRun(): void {
    if (this.replayMode) {
      this.exitReplayMode();
    }
    this.sound.unlock();
    this.resetRunState(this.neighborhood);

    const spawnSpot = this.pickNeighborhoodSpawn(this.neighborhood);
    this.teleportToStreetNear(
      this.neighborhood,
      spawnSpot.lng,
      spawnSpot.lat,
      undefined,
      false,
      spawnSpot.bearing,
    );
    this.pickNearestTrackedErrand();

    this.running = true;
    this.recorder.start(this.neighborhood, this.gearId);
    this.recorder.recordEvent('spawn', this.lng, this.lat, {
      neighborhood: this.neighborhood,
      gearId: this.gearId,
    });
    this.sound.venueChime();
    this.mp.sendState(this.buildStatePayload(), false, true);
    this.mp.sendActionEvent('join', `${this.playerName} started a fresh stroll!`);
    this.ui.onToast(`Fresh run at ${spawnSpot.label} — score reset to 0!`, 'gold');

    this.lastTs = performance.now();
    this.pushHud();
    if (document.hidden) {
      this.setTabPaused(true);
    } else {
      this.rafId = window.requestAnimationFrame(this.loop);
    }
  }

  public returnToSplash(): void {
    this.running = false;
    this.gameOver = false;
    this.tabPaused = false;
    this.pausedAtMs = 0;
    this.modalOpen = false;
    this.burpFinishPendingOnResume = false;
    this.nextListRemainingMs = 0;
    this.nextListDueAt = 0;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.burpCloseTimer !== null) {
      window.clearTimeout(this.burpCloseTimer);
      this.burpCloseTimer = null;
    }
    if (this.nextListTimer !== null) {
      window.clearTimeout(this.nextListTimer);
      this.nextListTimer = null;
    }
    this.recorder.stop('manual');
    this.mp.disconnect();
    this.clearAllInputs();
    this.sound.setPaused(false);
    this.syncMapPause();
  }

  public setModalOpen(open: boolean): void {
    const prevVenueId = this.inVenueId;
    this.modalOpen = open;
    if (open) {
      this.clearPointerSteer();
      if (this.activeMinigame !== 'none') {
        this.cancelMinigame();
      }
    }
    this.syncMapPause();
    if (!open) {
      this.inVenueId = null;
      if (prevVenueId !== null) {
        this.mp.sendState(this.buildStatePayload(), true, true);
      }
    }
    this.pushHud();
  }

  public setTouchDir(dir: string, active: boolean): void {
    if (active) this.touchDirs.add(dir);
    else this.touchDirs.delete(dir);
  }

  public setFeedHold(holding: boolean): void {
    this.feedHolding = holding;
  }

  public setGear(gearId: GearId): void {
    const nextGear = GEAR_BY_ID[gearId];
    const currentGear = GEAR_BY_ID[this.gearId];
    if (
      currentGear.canClimbStairs &&
      !nextGear.canClimbStairs &&
      this.elevationField.getPromenadeStairName(this.lng, this.lat, true) !== null
    ) {
      this.sound.bump();
      this.ui.onToast('Finish climbing the Bluff Stairs before switching to wheels!', 'danger');
      return;
    }
    this.gearId = gearId;
    this.isJogging = false;
    this.outOfCoffee = false;
    this.statusText = `Rolling ${nextGear.shortName}`;
    this.sound.tick();
    this.recorder.recordEvent('gear_change', this.lng, this.lat, { gearId });
    this.ui.onToast(`Equipped ${nextGear.name} (${nextGear.modeLabel})!`, 'gold');
    this.mp.sendActionEvent('social', `${this.playerName} switched to the ${nextGear.name}`);
    this.mp.sendState(this.buildStatePayload(), true, true);
    this.pushHud();
  }

  private teleportToStreetNear(
    neighborhood: NeighborhoodId,
    anchorLng: number,
    anchorLat: number,
    onArrive?: () => void,
    applySessionJitter = false,
    preferredBearingDeg?: number,
  ): void {
    this.neighborhood = neighborhood;
    const hood = NEIGHBORHOOD_BY_ID[neighborhood];
    const radius = this.getGearRadius();
    const spawn = this.buildingStore.findOpenStreetSpawn(anchorLng, anchorLat, radius);
    let targetLng = spawn.lng;
    let targetLat = spawn.lat;
    const targetHeading = spawn.heading ?? ((preferredBearingDeg ?? hood.bearing) * Math.PI) / 180;

    if (applySessionJitter) {
      const jitterEast =
        Math.sin(targetHeading) * this.sessionJitterForward +
        Math.cos(targetHeading) * this.sessionJitterLateral;
      const jitterNorth =
        Math.cos(targetHeading) * this.sessionJitterForward -
        Math.sin(targetHeading) * this.sessionJitterLateral;
      const candLng = targetLng + jitterEast / METERS_PER_DEG_LNG;
      const candLat = targetLat + jitterNorth / METERS_PER_DEG_LAT;
      const col = this.buildingStore.resolveCollision(candLng, candLat, radius);
      if (!isInEastRiverWater(col.lng, col.lat)) {
        targetLng = col.lng;
        targetLat = col.lat;
      }
    }

    this.lng = targetLng;
    this.lat = targetLat;
    this.speed = 0;
    this.heading = targetHeading;
    const now = performance.now();
    this.flyStartedAt = now;
    this.pendingTeleportAnchor = {
      lng: anchorLng,
      lat: anchorLat,
      setAt: now,
      retargetCount: 0,
    };
    this.buildingStore.loadStaticZone(neighborhood);
    this.buildingStore.ensureLoadedAround(this.lng, this.lat);
    this.idleRegroundCount = 0;
    this.lastIdleRegroundAt = 0;
    this.spawnNpcsAround(this.lng, this.lat);
    this.map.flyToNeighborhood(
      neighborhood,
      this.lng,
      this.lat,
      () => {
        this.idleRegroundCount = 0;
        this.lastIdleRegroundAt = 0;
        onArrive?.();
      },
      (this.heading * 180) / Math.PI,
    );
    if (this.running) {
      this.mp.sendState(this.buildStatePayload(), true, true);
    }
  }

  public flyToNeighborhood(id: NeighborhoodId): void {
    this.sound.unlock();
    this.sound.tick();
    const hood = NEIGHBORHOOD_BY_ID[id];
    const spawnSpot = this.pickNeighborhoodSpawn(id);
    this.teleportToStreetNear(
      id,
      spawnSpot.lng,
      spawnSpot.lat,
      () => {
        this.ui.onToast(`Arrived in ${hood.name} · ${spawnSpot.label}`, 'neutral');
      },
      false,
      spawnSpot.bearing,
    );
    this.recorder.recordEvent('fast_travel', this.lng, this.lat, { neighborhood: id });
  }

  public flyToHotSpot(): void {
    const venue = VENUE_BY_ID[this.getActiveHotSpot().venueId];
    if (!venue) return;
    this.sound.tick();
    this.teleportToStreetNear(venue.neighborhood, venue.lng, venue.lat, () => {
      this.ui.onToast(`Heading to Hot Spot: ${venue.name}!`, 'gold');
    });
    this.recorder.recordEvent('fast_travel', this.lng, this.lat, {
      neighborhood: venue.neighborhood,
      venueId: venue.id,
    });
  }

  public toggle3D(): boolean {
    const on = this.map.toggle3DBuildings();
    this.sound.tick();
    this.ui.onToast(on ? 'Detailed 3D Brooklyn Buildings ON' : 'Pure Satellite Photography ON', 'neutral');
    this.pushHud();
    return on;
  }

  public toggleLookAngle(): LookAngle {
    if (this.map.cameraMode !== 'third-person') {
      this.sound.tick();
      this.ui.onToast('Look angle applies in 3rd-Person mode (press C)', 'neutral');
      this.pushHud();
      return this.map.lookAngle;
    }
    const angle = this.map.toggleLookAngle();
    this.sound.tick();
    this.ui.onToast(
      angle === 'forward' ? 'Looking Ahead (Street View)' : 'Looking Down (Sidewalk View)',
      'neutral',
    );
    this.pushHud();
    return angle;
  }

  public toggleGroundStyle(): GroundMode {
    const mode = this.map.toggleGroundStyle();
    this.sound.tick();
    this.ui.onToast(
      mode === 'stylized' ? 'Stylized 3D Brooklyn World ON' : 'Esri Satellite Ground ON',
      'neutral',
    );
    this.pushHud();
    return mode;
  }

  public getActionCooldownRemainingSec(venueId: string, actionId: string): number {
    const key = `${venueId}:${actionId}`;
    const expiresAt = this.actionCooldowns.get(key);
    if (!expiresAt) return 0;
    const remMs = expiresAt - Date.now();
    if (remMs <= 0) {
      this.actionCooldowns.delete(key);
      return 0;
    }
    return Math.ceil(remMs / 1000);
  }

  public getVenueCooldownRemainingSec(venueId: string): number {
    const venue = VENUE_BY_ID[venueId];
    if (!venue) return 0;
    const socialActions = venue.actions.filter((a) => !a.isCare);
    if (socialActions.length === 0) return 0;
    let minRem = Infinity;
    for (const action of socialActions) {
      const rem = this.getActionCooldownRemainingSec(venueId, action.id);
      if (rem <= 0) return 0;
      if (rem < minRem) minRem = rem;
    }
    return minRem === Infinity ? 0 : minRem;
  }

  public getFeedCooldownRemainingSec(): number {
    // Emergency soothe bypass when baby is very fussy
    if (this.angryLevel >= 2.5) return 0;
    const remMs = this.feedCooldownUntil - Date.now();
    return remMs > 0 ? Math.ceil(remMs / 1000) : 0;
  }

  public getBurpCooldownRemainingSec(): number {
    // Bypass automatically for emergency soothe or right after feeding
    if (this.angryLevel >= 2.5 || this.burpReadyTimer > 0) return 0;
    const remMs = this.burpCooldownUntil - Date.now();
    return remMs > 0 ? Math.ceil(remMs / 1000) : 0;
  }

  public getDiaperStatus(): DiaperStatus {
    return this.diaperStatus;
  }

  public getDiaperTimer(): number | null {
    return this.diaperTimer;
  }

  private updateNearestChangingVenue(): void {
    let best: Venue | null = null;
    let bestDist = Infinity;
    for (let i = 0; i < CHANGING_TABLE_VENUES.length; i++) {
      const v = CHANGING_TABLE_VENUES[i];
      const d = distanceMeters(this.lng, this.lat, v.lng, v.lat);
      if (d < bestDist) {
        bestDist = d;
        best = v;
      }
    }
    this.nearestChangingVenue = best;
    this.nearestChangingDistM = best ? Math.round(bestDist) : 0;
    if (best) {
      const dEast = (best.lng - this.lng) * METERS_PER_DEG_LNG;
      const dNorth = (best.lat - this.lat) * METERS_PER_DEG_LAT;
      const targetBearingRad = Math.atan2(dEast, dNorth);
      const relRad = targetBearingRad - this.heading;
      this.nearestChangingArrowDeg = ((relRad * 180) / Math.PI + 360) % 360;
    } else {
      this.nearestChangingArrowDeg = 0;
    }
  }

  public toggleCam(): CameraMode {
    const mode = this.map.cycleCameraMode();
    if (mode === 'overhead') {
      this.flyStartedAt = performance.now();
    }
    this.sound.tick();
    const label =
      mode === 'third-person'
        ? 'Third-Person Street View'
        : mode === 'chase'
          ? 'GTA Chase Camera'
          : 'Overhead Map View';
    this.ui.onToast(label, 'neutral');
    this.pushHud();
    return mode;
  }

  public toggleMute(): boolean {
    const muted = this.sound.toggleMute();
    this.pushHud();
    return muted;
  }

  public getLeaderboard(): LeaderboardEntry[] {
    return this.leaderboard;
  }

  public async refreshLeaderboard(): Promise<LeaderboardEntry[]> {
    const fresh = await this.mp.fetchLeaderboard();
    if (fresh) {
      this.leaderboard = fresh;
      this.ui.onLeaderboard(fresh);
    }
    return this.leaderboard;
  }

  private syncErrandVenueIdSet(): void {
    this.errandVenueIdSet.clear();
    for (const item of this.errandList.items) {
      if (!item.completed) {
        this.errandVenueIdSet.add(item.venueId);
      }
    }
  }

  private pickNearestTrackedErrand(): void {
    const remaining = this.errandList.items.filter((i) => !i.completed);
    if (remaining.length === 0) {
      this.errandList.trackedItemId = null;
      return;
    }
    let best = remaining[0];
    let bestDist = Infinity;
    for (const item of remaining) {
      const venue = VENUE_BY_ID[item.venueId];
      if (!venue) continue;
      const d = distanceMeters(this.lng, this.lat, venue.lng, venue.lat);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    this.errandList.trackedItemId = best.id;
  }

  private getTrackedErrandItem(): ErrandItem | null {
    if (!this.errandList.trackedItemId) return null;
    const found = this.errandList.items.find(
      (i) => i.id === this.errandList.trackedItemId && !i.completed,
    );
    return found ?? this.errandList.items.find((i) => !i.completed) ?? null;
  }

  public getActiveErrandForVenue(venueId: string): ErrandItem | null {
    return this.errandList.items.find((i) => !i.completed && i.venueId === venueId) ?? null;
  }

  public selectTrackedErrand(itemId: string): void {
    const target = this.errandList.items.find((i) => i.id === itemId && !i.completed);
    if (!target) return;
    this.errandList.trackedItemId = target.id;
    this.sound.tick();
    this.ui.onToast(`Tracking errand: ${target.taskLabel} (${target.venueName})`, 'sage');
    this.pushHud();
  }

  private resetJogWorkoutProgress(): void {
    this.jogWorkoutSec = 0;
    this.lastJogHalfwayToast = false;
  }

  public refreshErrandListForCurrentNeighborhood(): void {
    if (this.nextListTimer !== null) {
      window.clearTimeout(this.nextListTimer);
      this.nextListTimer = null;
    }
    const hood = NEIGHBORHOOD_BY_ID[this.neighborhood];
    this.errandList = generateErrandList(
      this.neighborhood,
      this.errandList.listNumber,
      this.errandList.listsCleared,
      this.errandList.totalErrandsDone,
      this.recentErrandVenues,
    );
    this.resetJogWorkoutProgress();
    this.syncErrandVenueIdSet();
    this.pickNearestTrackedErrand();
    this.sound.tick();
    this.ui.onToast(`Fresh errand list for ${hood.name}!`, 'sage');
    this.pushHud();
  }

  private completeErrandAtVenue(venue: Venue): { item: ErrandItem; listCleared: boolean } | null {
    const item = this.errandList.items.find((i) => !i.completed && i.venueId === venue.id);
    if (!item) return null;
    return this.completeErrandItem(item, { kind: 'venue', venue });
  }

  private completeErrandItem(
    item: ErrandItem,
    source: { kind: 'venue'; venue: Venue } | { kind: 'jogger' },
  ): { item: ErrandItem; listCleared: boolean } {
    item.completed = true;
    this.errandList.completedCount = this.errandList.items.filter((i) => i.completed).length;
    this.errandList.totalErrandsDone += 1;
    this.recentErrandVenues.add(item.venueId);
    if (this.recentErrandVenues.size > 10) {
      const oldest = this.recentErrandVenues.values().next().value;
      if (oldest) this.recentErrandVenues.delete(oldest);
    }

    if (item.category === 'gym') {
      this.resetJogWorkoutProgress();
    }

    this.addScore(item.rewardPts);
    this.syncErrandVenueIdSet();
    this.recorder.recordEvent('errand_done', this.lng, this.lat, {
      venueId: source.kind === 'venue' ? source.venue.id : 'jogger-run',
    });

    if (source.kind === 'jogger') {
      this.adjustAngry(-0.35);
    }

    const listCleared = this.errandList.completedCount >= this.errandList.totalCount;
    if (listCleared) {
      this.errandList.trackedItemId = null;
      this.errandList.listsCleared += 1;
      this.errandList.nextListPending = true;
      this.recorder.recordEvent('list_complete', this.lng, this.lat, {
        neighborhood: this.neighborhood,
      });

      const bonus = this.errandList.completionBonusPts;
      this.addScore(bonus);
      this.energy = Math.min(100, this.energy + 35);
      this.adjustAngry(-0.6);

      this.sound.listComplete();
      this.ui.onBanner(
        'LIST COMPLETE!',
        `${this.errandList.listTitle.toUpperCase()} · +${bonus.toLocaleString()} MISSION BONUS`,
        'errand',
      );
      this.mp.sendActionEvent(
        'errand',
        `${this.playerName} cleared ${this.errandList.listTitle} (+${bonus} bonus)!`,
        source.kind === 'venue' ? source.venue.id : null,
      );

      this.scheduleNextErrandList(3100);
    } else {
      if (this.errandList.trackedItemId === item.id) {
        this.pickNearestTrackedErrand();
      }
      this.sound.errandComplete();
      if (source.kind === 'jogger') {
        this.ui.onToast(
          `✓ WORKOUT DONE: ${JOG_WORKOUT_TARGET_SEC}s Urban Glide run cleared "${item.taskLabel}" (+${item.rewardPts} bonus · ${this.errandList.completedCount}/${this.errandList.totalCount})`,
          'sage',
        );
        this.mp.sendActionEvent(
          'errand',
          `${this.playerName} knocked out a stroller run workout (${item.taskLabel})!`,
          null,
        );
      } else {
        this.ui.onToast(
          `✓ ERRAND DONE: ${item.taskLabel} (+${item.rewardPts} bonus · ${this.errandList.completedCount}/${this.errandList.totalCount})`,
          'sage',
        );
        this.mp.sendActionEvent(
          'errand',
          `${this.playerName} checked off "${item.taskLabel}" at ${source.venue.name}!`,
          source.venue.id,
        );
      }
    }

    return { item, listCleared };
  }

  private scheduleNextErrandList(delayMs: number): void {
    if (this.nextListTimer !== null) {
      window.clearTimeout(this.nextListTimer);
    }
    this.nextListDueAt = Date.now() + delayMs;
    this.nextListTimer = window.setTimeout(() => {
      this.nextListTimer = null;
      this.nextListDueAt = 0;
      if (!this.running || this.gameOver || this.tabPaused) return;
      const nextNum = this.errandList.listNumber + 1;
      this.errandList = generateErrandList(
        this.neighborhood,
        nextNum,
        this.errandList.listsCleared,
        this.errandList.totalErrandsDone,
        this.recentErrandVenues,
      );
      this.resetJogWorkoutProgress();
      this.syncErrandVenueIdSet();
      this.pickNearestTrackedErrand();
      this.sound.venueChime();
      this.ui.onToast(
        `NEW LIST #${nextNum}: ${this.errandList.listTitle} (${NEIGHBORHOOD_BY_ID[this.neighborhood].shortName})`,
        'gold',
      );
      this.pushHud();
    }, delayMs);
  }

  public openNearestVenue(): void {
    if (!this.nearestVenue || this.modalOpen || this.activeMinigame !== 'none') return;
    this.inVenueId = this.nearestVenue.id;
    this.statusText = `At ${this.nearestVenue.name}`;
    this.speed = 0;
    this.sound.venueChime();
    this.recorder.recordEvent('venue_open', this.lng, this.lat, {
      venueId: this.nearestVenue.id,
      neighborhood: this.nearestVenue.neighborhood,
    });
    this.ui.onOpenVenue(this.nearestVenue);
    this.mp.sendState(this.buildStatePayload(), true, true);
    this.pushHud();
  }

  public executeVenueAction(venue: Venue, action: VenueAction): { ok: boolean; reason?: string } {
    if (action.isDiaperChange) {
      const isEmergency = this.diaperStatus !== 'clean';
      if (!isEmergency) {
        const cdSec = this.getActionCooldownRemainingSec(venue.id, action.id);
        if (cdSec > 0) {
          return {
            ok: false,
            reason: `On cooldown (${formatMmSs(cdSec)}) — baby is clean for now!`,
          };
        }
      }

      const gear = GEAR_BY_ID[this.gearId];
      const isHotSpot = this.isHotSpotVenue(venue.id);

      if (this.lastVenueCategory !== venue.category) {
        this.combo = Math.min(3.0, +(this.combo + 0.25).toFixed(2));
      }
      this.peakCombo = Math.max(this.peakCombo, this.combo);
      this.lastVenueCategory = venue.category;
      this.comboTimer = 45;

      const isClutch = isEmergency && (this.diaperTimer ?? 99) <= DIAPER_CLUTCH_SEC;
      const basePts = isEmergency
        ? isClutch
          ? DIAPER_CLUTCH_PTS
          : action.socialPoints
        : DIAPER_PREVENTIVE_PTS;
      const earned = Math.round(
        basePts * gear.socialBonus * (isEmergency ? this.combo * (isHotSpot ? 2 : 1) : 1),
      );
      this.addScore(earned);
      this.venuesVisited += 1;
      this.diapersChanged += 1;

      if (isEmergency) {
        this.diaperStatus = 'clean';
        this.diaperTimer = null;
        this.diaperCooldownTimer =
          DIAPER_NEXT_MIN_SEC + Math.random() * (DIAPER_NEXT_MAX_SEC - DIAPER_NEXT_MIN_SEC);
        this.adjustAngry(action.angryDelta);
      } else {
        this.diaperCooldownTimer = 60 + Math.random() * 15;
        this.adjustAngry(-0.3);
      }

      this.actionCooldowns.set(`${venue.id}:${action.id}`, Date.now() + CARE_COOLDOWN_MS);
      this.sound.diaperChanged();
      this.recorder.recordEvent('diaper_changed', this.lng, this.lat, {
        venueId: venue.id,
        actionId: action.id,
        ok: true,
        kind: isEmergency ? (isClutch ? 'clutch' : 'needed') : 'preventive',
      });

      const toastMsg = isEmergency
        ? `${isClutch ? 'CLUTCH DIAPER SAVE!' : 'Fresh Diaper!'} +${earned} pts · Baby Soothed${isHotSpot ? ' · 2× HOT SPOT' : ''}`
        : `Fresh Diaper Check! Baby stays clean longer. +${earned} pts`;
      this.ui.onToast(toastMsg, 'sage');
      this.mp.sendActionEvent(
        'care',
        `${this.playerName} changed a diaper at ${venue.name}${isClutch ? ' (CLUTCH!)' : ''} (+${earned})`,
        venue.id,
      );

      this.submitScoreSnapshot();
      this.pushHud();
      return { ok: true };
    }

    const cdSec = this.getActionCooldownRemainingSec(venue.id, action.id);
    if (cdSec > 0) {
      return {
        ok: false,
        reason: `On cooldown (${formatMmSs(cdSec)}) — visit another spot!`,
      };
    }

    const stars = Math.floor(this.angryLevel);
    if (stars > action.maxStarsAllowed) {
      this.sound.angryAlert(stars);
      return {
        ok: false,
        reason: `Too fussy! Calm baby to ${action.maxStarsAllowed}★ or lower.`,
      };
    }

    const gear = GEAR_BY_ID[this.gearId];
    const isHotSpot = this.isHotSpotVenue(venue.id);

    // Update Socialite combo for visiting distinct categories
    if (this.lastVenueCategory !== venue.category) {
      this.combo = Math.min(3.0, +(this.combo + 0.25).toFixed(2));
    }
    this.peakCombo = Math.max(this.peakCombo, this.combo);
    this.lastVenueCategory = venue.category;
    this.comboTimer = 45;

    const stairBonusMult = venue.hasStairs && gear.canClimbStairs && !action.isCare ? 1.2 : 1.0;
    const rawPts =
      action.socialPoints * gear.socialBonus * stairBonusMult * this.combo * (isHotSpot ? 2 : 1);
    const earned = Math.round(rawPts);
    this.addScore(earned);
    this.venuesVisited += 1;

    // Classic strollers with cupholders/baskets get bonus Espresso restored from cafe/venue drinks
    const energyGain =
      action.energyDelta > 0
        ? Math.round(action.energyDelta * gear.cafeEnergyBonus)
        : action.energyDelta;
    // Lugging wheeled strollers/wagons up walk-up brownstone stoops costs extra Espresso & baby fuss
    let stoopEnergyCost = 0;
    let stoopAngryCost = 0;
    if (venue.hasStairs && !gear.canClimbStairs && !action.isCare) {
      stoopEnergyCost = gear.type === 'wagon' ? 20 : 10;
      stoopAngryCost = gear.type === 'wagon' ? 0.4 : 0.2;
    }

    this.energy = Math.max(0, Math.min(100, this.energy + energyGain - stoopEnergyCost));
    if (this.energy > 3) {
      this.outOfCoffee = false;
    }
    this.adjustAngry(
      action.angryDelta * (action.angryDelta > 0 ? gear.calmFactor : 1) + stoopAngryCost,
    );

    const cdMs = action.isCare ? CARE_COOLDOWN_MS : SOCIAL_COOLDOWN_MS;
    this.actionCooldowns.set(`${venue.id}:${action.id}`, Date.now() + cdMs);

    this.recorder.recordEvent('venue_action', this.lng, this.lat, {
      venueId: venue.id,
      actionId: action.id,
      ok: true,
    });

    // Check off matching To-Do List errand on any non-care action
    const errandResult = !action.isCare ? this.completeErrandAtVenue(venue) : null;

    if (!errandResult) {
      this.sound.venueChime();
      const tagParts = [`+${earned} pts`];
      if (isHotSpot) tagParts.push('2× HOT SPOT');
      if (stairBonusMult > 1) tagParts.push('Harness Walk-Up +20%');
      if (stoopEnergyCost > 0) tagParts.push(`Stoop Lug -${stoopEnergyCost} Espresso`);
      if (energyGain > 0) tagParts.push(`+${energyGain} Espresso`);
      if (action.angryDelta < 0) tagParts.push('Baby Soothed');

      this.ui.onToast(`${action.label} — ${tagParts.join(' · ')}`, action.isCare ? 'sage' : 'gold');
      this.mp.sendActionEvent(
        action.isCare ? 'care' : 'social',
        `${this.playerName}: ${action.label} at ${venue.name} (+${earned})`,
        venue.id,
      );
    }

    this.submitScoreSnapshot();
    this.pushHud();
    return { ok: true };
  }

  public startFeedMinigame(): void {
    if (this.modalOpen || this.activeMinigame !== 'none') return;
    const cdSec = this.getFeedCooldownRemainingSec();
    if (cdSec > 0) {
      this.sound.tick();
      this.ui.onToast(`Feeding on cooldown (${formatMmSs(cdSec)}) — keep strolling!`, 'neutral');
      return;
    }
    this.sound.unlock();
    this.clearPointerSteer();
    this.activeMinigame = 'feed';
    this.feedCursor = 0.14;
    this.feedProgress = 0;
    this.feedHolding = false;
    this.feedZoneStart = 0.34;
    this.feedZoneWidth = 0.28;
    this.speed = 0;
    this.statusText = 'Feeding baby';
    this.sound.tick();
    this.recorder.recordEvent('feed_start', this.lng, this.lat);
    this.pushHud();
  }

  public startBurpMinigame(): void {
    if (this.modalOpen || this.activeMinigame !== 'none') return;
    const cdSec = this.getBurpCooldownRemainingSec();
    if (cdSec > 0) {
      this.sound.tick();
      this.ui.onToast(`Burping on cooldown (${formatMmSs(cdSec)}) — keep strolling!`, 'neutral');
      return;
    }
    if (this.burpCloseTimer !== null) {
      window.clearTimeout(this.burpCloseTimer);
      this.burpCloseTimer = null;
    }
    this.sound.unlock();
    this.clearPointerSteer();
    this.activeMinigame = 'burp';
    this.burpCursor = 0.14;
    this.burpDir = 1;
    this.burpAttempts = ['pending', 'pending', 'pending'];
    this.burpTriesUsed = 0;
    this.burpMisses = 0;
    this.burpHits = 0;
    this.burpFinished = false;
    this.burpFeedback = 'Tap SPACE when the needle hits green!';
    this.speed = 0;
    this.statusText = 'Burping baby';
    this.sound.tick();
    this.recorder.recordEvent('burp_start', this.lng, this.lat);
    this.pushHud();
  }

  public cancelMinigame(): void {
    if (this.burpCloseTimer !== null) {
      window.clearTimeout(this.burpCloseTimer);
      this.burpCloseTimer = null;
    }
    this.activeMinigame = 'none';
    this.feedHolding = false;
    this.burpFinished = false;
    this.statusText = 'Cruising';
    this.pushHud();
  }

  public triggerBurpPat(): void {
    if (this.activeMinigame !== 'burp' || this.burpFinished) return;
    if (this.burpTriesUsed >= GameEngine.BURP_MAX_TRIES) return;

    const inSweet =
      this.burpCursor >= GameEngine.BURP_ZONE_MIN &&
      this.burpCursor <= GameEngine.BURP_ZONE_MAX;
    this.burpTriesUsed += 1;

    if (inSweet) {
      if (this.burpHits < 3) {
        this.burpAttempts[this.burpHits] = 'hit';
      }
      this.burpHits += 1;
      if (this.burpHits >= 3) {
        this.burpFeedback = this.burpMisses === 0 ? 'PERFECT 3/3 BURP!' : 'GOOD BURP!';
      } else {
        this.burpFeedback = `PAT ${this.burpHits}/3 — NICE!`;
      }
      this.sound.burpPat(true);
    } else {
      this.burpMisses += 1;
      const hint =
        this.burpCursor < GameEngine.BURP_ZONE_MIN
          ? 'TOO EARLY — wait for green!'
          : 'TOO LATE — wait for green!';
      const triesLeft = GameEngine.BURP_MAX_TRIES - this.burpTriesUsed;
      this.burpFeedback = triesLeft > 0 ? `${hint} (Tries left: ${triesLeft})` : hint;
      this.sound.burpPat(false);
    }

    if (this.burpHits >= 3 || this.burpTriesUsed >= GameEngine.BURP_MAX_TRIES) {
      this.burpFinished = true;
      this.burpCloseTimer = window.setTimeout(() => this.finishBurpMinigame(), 450);
    }
    this.pushHud();
  }

  private finishFeedMinigame(): void {
    this.activeMinigame = 'none';
    this.feedHolding = false;
    this.feedsCompleted += 1;
    this.feedCooldownUntil = Date.now() + CARE_MINIGAME_COOLDOWN_MS;
    const isHungry = this.wakePhase === 'hungry' || this.wakePhase === 'witching';
    const pts = Math.round((isHungry ? 280 : 140) * GEAR_BY_ID[this.gearId].socialBonus);
    this.addScore(pts);
    this.adjustAngry(-0.95);
    this.fedInWindow = true;
    this.burpReadyTimer = 18;
    if (this.diaperStatus === 'clean') {
      this.diaperCooldownTimer = Math.max(15, this.diaperCooldownTimer - 8);
    }
    this.statusText = 'Baby fed!';
    this.sound.feedCoo();
    this.recorder.recordEvent('feed_done', this.lng, this.lat, { ok: true });
    this.ui.onToast(`FED! +${pts} pts — Hit [B] to Burp!`, 'gold');
    this.mp.sendActionEvent('care', `${this.playerName} fed baby mid-stroll (+${pts})`);
    this.submitScoreSnapshot();
    this.pushHud();
  }

  private finishBurpMinigame(): void {
    this.burpCloseTimer = null;
    this.burpFinished = false;
    this.activeMinigame = 'none';
    const hits = this.burpHits;
    if (hits >= 3) {
      this.burpCooldownUntil = Date.now() + CARE_MINIGAME_COOLDOWN_MS;
      this.burpsLanded += 1;
      const perfect = this.burpMisses === 0;
      const pts = perfect ? 350 : 220;
      this.addScore(pts);
      this.adjustAngry(perfect ? -1.5 : -1.0);
      this.sound.perfectBurp();
      this.recorder.recordEvent('burp_done', this.lng, this.lat, { ok: true, hits });
      this.ui.onToast(
        perfect ? `PERFECT 3/3 BURP! +${pts} pts` : `GOOD BURP! +${pts} pts`,
        'sage',
      );
      this.mp.sendActionEvent(
        'care',
        `${this.playerName} landed a ${perfect ? 'PERFECT' : 'GOOD'} BURP (+${pts})!`,
      );

      // Complete Wake Window -> GOLDEN NAP BONUS!
      if (this.fedInWindow || this.burpReadyTimer > 0) {
        this.triggerGoldenNap();
      }
      this.submitScoreSnapshot();
    } else {
      this.fedInWindow = false;
      this.burpReadyTimer = 0;
      this.burpCooldownUntil = Date.now() + BURP_FAIL_COOLDOWN_MS;
      this.recorder.recordEvent('burp_done', this.lng, this.lat, { ok: false, hits });
      this.ui.onToast(`Burp missed (${hits}/3). Try again soon!`, 'danger');
      this.adjustAngry(0.25);
    }
    this.burpReadyTimer = 0;
    this.pushHud();
  }

  private triggerGoldenNap(): void {
    this.fedInWindow = false;
    this.wakePhase = 'nap';
    this.napTimer = 16;
    this.wakeElapsed = 0;
    this.angryLevel = 0;
    this.lastReportedStar = 0;
    this.meltdownCountdown = null;
    this.napsAchieved += 1;
    this.addScore(400);
    this.sound.napAchieved();
    this.recorder.recordEvent('nap_achieved', this.lng, this.lat);
    this.ui.onBanner('NAP ACHIEVED', '+400 GOLDEN WAKE WINDOW BONUS', 'nap');
    this.mp.sendActionEvent('care', `${this.playerName} achieved GOLDEN NAP (+400)!`);
  }

  private triggerGameOver(reason: GameOverReason = 'meltdown'): void {
    if (this.gameOver) return;
    this.gameOver = true;
    this.tabPaused = false;
    this.pausedAtMs = 0;

    this.clearAllInputs();
    this.cancelMinigame();
    this.ui.onCloseModals();

    if (this.nextListTimer !== null) {
      window.clearTimeout(this.nextListTimer);
      this.nextListTimer = null;
    }
    if (this.burpCloseTimer !== null) {
      window.clearTimeout(this.burpCloseTimer);
      this.burpCloseTimer = null;
    }
    this.nextListRemainingMs = 0;
    this.nextListDueAt = 0;
    this.burpFinishPendingOnResume = false;

    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.speed = 0;
    this.isJogging = false;
    this.meltdownCountdown = null;
    this.diaperTimer = null;
    const isBlowout = reason === 'diaper';
    this.statusText = isBlowout ? 'Diaper Blowout' : '4★ Meltdown';

    this.sound.meltdownBoom();
    this.recorder.recordEvent(isBlowout ? 'diaper_blowout' : 'meltdown', this.lng, this.lat);
    this.recorder.stop('manual');
    this.mp.sendActionEvent(
      'meltdown',
      isBlowout
        ? `${this.playerName} suffered a DIAPER BLOWOUT (${this.score.toLocaleString()} pts)!`
        : `${this.playerName} ended their stroll with a 4★ MELTDOWN (${this.score.toLocaleString()} pts)!`,
    );
    this.mp.sendState(this.buildStatePayload(), false, true);
    this.syncMapPause();

    const selfLower = this.playerName.trim().toLowerCase();
    const existingServer = this.leaderboard.find(
      (e) => e.name.trim().toLowerCase() === selfLower,
    );
    const prevBest = Math.max(this.personalBestScore, existingServer?.score ?? 0);
    const isNewPersonalBest = this.score > 0 && this.score > prevBest;
    const personalBest = Math.max(prevBest, this.score);
    this.personalBestScore = personalBest;
    this.savePersonalBest(personalBest);

    const summary: GameOverSummary = {
      reason,
      playerName: this.playerName,
      neighborhood: this.neighborhood,
      gearId: this.gearId,
      score: this.score,
      personalBest,
      isNewPersonalBest,
      runDurationSec: Math.round(this.runDurationSec),
      venuesVisited: this.venuesVisited,
      errandsDone: this.errandList.totalErrandsDone,
      listsCleared: this.errandList.listsCleared,
      feedsCompleted: this.feedsCompleted,
      burpsLanded: this.burpsLanded,
      diapersChanged: this.diapersChanged,
      napsAchieved: this.napsAchieved,
      playdatesHad: this.playdatesHad,
      distanceMeters: Math.round(this.distanceWalkedM),
      peakCombo: this.peakCombo,
      leaderboard: [...this.leaderboard],
      leaderboardSynced: false,
    };

    this.pushHud();
    this.ui.onGameOver(summary);

    const handleFreshBoard = (fresh: LeaderboardEntry[] | null) => {
      if (!this.gameOver) return;
      if (fresh) {
        this.leaderboard = fresh;
        this.ui.onLeaderboard(fresh);
        const syncedServer = fresh.find((e) => e.name.trim().toLowerCase() === selfLower);
        const syncedBest = Math.max(personalBest, syncedServer?.score ?? 0);
        if (syncedBest > this.personalBestScore) {
          this.personalBestScore = syncedBest;
          this.savePersonalBest(syncedBest);
        }
        this.ui.onGameOver({
          ...summary,
          personalBest: syncedBest,
          leaderboard: fresh,
          leaderboardSynced: true,
        });
      } else {
        this.ui.onGameOver({
          ...summary,
          leaderboardSynced: true,
        });
      }
    };

    if (this.score > 0) {
      this.submitScoreSnapshot();
      void this.mp
        .submitScoreAndFetchLeaderboard({
          name: this.playerName,
          score: this.score,
          gearId: this.gearId,
          neighborhood: this.neighborhood,
          venuesVisited: this.venuesVisited,
          burpsLanded: this.burpsLanded,
          errandsDone: this.errandList.totalErrandsDone,
        })
        .then(handleFreshBoard);
    } else {
      void this.mp.fetchLeaderboard().then(handleFreshBoard);
    }
  }

  private addScore(pts: number): void {
    this.score += Math.max(0, Math.round(pts));
  }

  private adjustAngry(delta: number): void {
    this.angryLevel = Math.max(0, Math.min(4.0, this.angryLevel + delta));
    const star = Math.floor(this.angryLevel);
    if (star > this.lastReportedStar && star >= 2) {
      this.sound.angryAlert(star);
    }
    this.lastReportedStar = star;

    if (this.angryLevel >= 4.0) {
      if (this.meltdownCountdown === null) {
        this.meltdownCountdown = 20;
        this.ui.onToast('4★ ANGRY BABY! Feed [F] or Burp [B] NOW!', 'danger');
      }
    } else if (this.angryLevel < 3.6) {
      this.meltdownCountdown = null;
    }
  }

  private submitScoreSnapshot(): void {
    this.mp.submitScore({
      name: this.playerName,
      score: this.score,
      gearId: this.gearId,
      neighborhood: this.neighborhood,
      venuesVisited: this.venuesVisited,
      burpsLanded: this.burpsLanded,
      errandsDone: this.errandList.totalErrandsDone,
    });
  }

  private buildStatePayload(): PlayerStatePayload {
    const p = this.statePayloadScratch;
    p.lng = this.lng;
    p.lat = this.lat;
    p.heading = this.heading;
    p.speed = this.speed;
    p.score = this.score;
    p.angryStars = Math.floor(this.angryLevel);
    p.gearId = this.gearId;
    p.statusText = this.statusText;
    p.inVenueId = this.inVenueId;
    p.neighborhood = this.neighborhood;
    return p;
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.visualViewport?.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleWindowBlur);
    window.addEventListener('focus', this.handleWindowFocus);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.mapContainer.addEventListener('pointerdown', this.handlePointerDown);
    this.mapContainer.addEventListener('pointermove', this.handlePointerMove);
    this.mapContainer.addEventListener('pointerup', this.handlePointerUp);
    this.mapContainer.addEventListener('pointercancel', this.handlePointerUp);
    this.mapContainer.addEventListener('lostpointercapture', this.handlePointerUp);
    this.mapContainer.addEventListener('contextmenu', this.handleContextMenu);
  }

  private clearPointerSteer(): void {
    this.pointerSteerActive = false;
    this.pointerSteerId = null;
    this.pointerSteerVisual.active = false;
    this.pointerSteerVisual.reversing = false;
    this.pointerSteerVisual.steerNorm = 0;
  }

  private handleResize = (): void => {
    this.map.resize();
    this.renderer.resize();
  };

  private handleWindowBlur = (): void => {
    this.clearAllInputs();
    if (this.running && !this.gameOver && !this.replayMode) {
      this.setTabPaused(true);
    }
  };

  private handleWindowFocus = (): void => {
    if (this.running && !this.gameOver && !this.replayMode && !document.hidden) {
      this.setTabPaused(false);
    }
  };

  private handleVisibilityChange = (): void => {
    if (!this.running || this.gameOver || this.replayMode) return;
    if (document.hidden) {
      this.setTabPaused(true);
    } else if (document.hasFocus()) {
      this.setTabPaused(false);
    }
  };

  private handleContextMenu = (e: MouseEvent): void => {
    if (this.running && !this.modalOpen && !this.tabPaused && !this.gameOver) {
      e.preventDefault();
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    if (
      !this.running ||
      this.modalOpen ||
      this.tabPaused ||
      this.gameOver ||
      this.activeMinigame !== 'none'
    ) {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target;
    if (
      target instanceof Element &&
      target.closest('.maplibregl-ctrl-attrib, a, button')
    ) {
      return;
    }

    this.activePointers.add(e.pointerId);
    if (this.activePointers.size > 1) {
      this.clearPointerSteer();
      return;
    }

    this.sound.unlock();
    if (e.pointerType !== 'mouse') {
      e.preventDefault();
    }
    try {
      this.mapContainer.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without an active browser pointer ID
    }
    this.pointerSteerActive = true;
    this.pointerSteerId = e.pointerId;
    this.pointerOriginX = e.clientX;
    this.pointerOriginY = e.clientY;
    this.pointerSteerX = e.clientX;
    this.pointerSteerY = e.clientY;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.pointerSteerActive || e.pointerId !== this.pointerSteerId) return;
    if (e.pointerType !== 'mouse') {
      e.preventDefault();
    }
    this.pointerSteerX = e.clientX;
    this.pointerSteerY = e.clientY;

    // Tethered origin follow prevents losing center when dragging far to one side
    const MAX_TETHER_PX = 72;
    const dx = this.pointerSteerX - this.pointerOriginX;
    const dy = this.pointerSteerY - this.pointerOriginY;
    const dist = Math.hypot(dx, dy);
    if (dist > MAX_TETHER_PX) {
      const scale = MAX_TETHER_PX / dist;
      this.pointerOriginX = this.pointerSteerX - dx * scale;
      this.pointerOriginY = this.pointerSteerY - dy * scale;
    }
  };

  private handlePointerUp = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (e.pointerId === this.pointerSteerId) {
      this.clearPointerSteer();
    }
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (!this.running || this.tabPaused || this.gameOver) return;

    const code = e.code;
    if (
      !this.modalOpen &&
      (code === 'ArrowUp' ||
        code === 'ArrowDown' ||
        code === 'ArrowLeft' ||
        code === 'ArrowRight' ||
        code === 'Space')
    ) {
      e.preventDefault();
    }

    this.keys.add(code);

    if (code === 'Space' && !this.modalOpen) {
      if (this.activeMinigame === 'feed') this.feedHolding = true;
      else if (
        this.activeMinigame === 'burp' &&
        !e.repeat &&
        !(e.target instanceof HTMLButtonElement)
      ) {
        this.triggerBurpPat();
      }
    }

    if (e.repeat) return;

    if (code === 'Escape') {
      if (this.activeMinigame !== 'none') this.cancelMinigame();
      this.ui.onCloseModals();
      return;
    }

    if (code === 'KeyM') {
      this.toggleMute();
      this.pushHud();
      return;
    }

    if (this.modalOpen || this.activeMinigame !== 'none') return;

    if (code === 'KeyE') this.openNearestVenue();
    else if (code === 'KeyF') this.startFeedMinigame();
    else if (code === 'KeyB') this.startBurpMinigame();
    else if (code === 'KeyV') this.toggleGroundStyle();
    else if (code === 'KeyQ') this.toggleLookAngle();
    else if (code === 'KeyC') this.toggleCam();
    else if (code === 'Digit1') this.flyToNeighborhood('brooklyn-heights');
    else if (code === 'Digit2') this.flyToNeighborhood('park-slope');
    else if (code === 'Digit3') this.flyToNeighborhood('williamsburg');
    else if (code === 'Digit4') this.flyToNeighborhood('fort-greene');
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.code === 'Space' && this.activeMinigame === 'feed') {
      this.feedHolding = false;
    }
  };

  private loop = (ts: number): void => {
    if (!this.running || this.tabPaused || this.gameOver) return;
    const rawDelta = ts - this.lastTs;
    if (rawDelta > 0) {
      const clampedMs = Math.min(2000, rawDelta);
      this.avgFrameMs = this.avgFrameMs * 0.9 + clampedMs * 0.1;
    }
    const dt = Math.min(0.05, Math.max(0.001, rawDelta / 1000));
    this.lastTs = ts;
    this.runDurationSec += dt;

    this.updatePhysics(dt);
    this.updateWakeLoop(dt);
    this.updateMinigames(dt);
    this.updateNpcs(dt);
    this.interpolateRemotes(dt);
    this.findNearestVenue();

    if (!this.modalOpen) {
      const gear = GEAR_BY_ID[this.gearId];
      this.currentGroundY = this.elevationField.getPlayerGroundY(
        this.lng,
        this.lat,
        gear.canClimbStairs,
      );
      this.map.followPlayer(
        this.lng,
        this.lat,
        this.heading,
        dt,
        this.buildingStore,
        this.currentGroundY,
      );
      this.buildingStore.ensureLoadedAround(this.lng, this.lat);

      const boosting =
        (this.keys.has('ShiftLeft') ||
          this.keys.has('ShiftRight') ||
          this.touchDirs.has('boost')) &&
        this.energy > 4 &&
        Math.abs(this.speed) > 2;
      const activeHotSpot = this.getActiveHotSpot();
      this.hotSpotIdSet.clear();
      for (let i = 0; i < ALL_NEIGHBORHOODS.length; i++) {
        this.hotSpotIdSet.add(this.hotspots[ALL_NEIGHBORHOODS[i]].venueId);
      }

      this.remoteArr.length = 0;
      for (const rp of this.remotes.values()) {
        this.remoteArr.push(rp);
      }

      const syncPlayer = this.playerSyncScratch;
      syncPlayer.lng = this.lng;
      syncPlayer.lat = this.lat;
      syncPlayer.heading = this.heading;
      syncPlayer.speed = this.speed;
      syncPlayer.gearId = this.gearId;
      syncPlayer.groundY = this.currentGroundY;
      syncPlayer.pitchRad = this.currentPitchRad;

      const cutawayActive =
        (this.map.cameraMode === 'third-person' || this.map.cameraMode === 'chase') &&
        this.map.isCameraOccluded();

      const trackedErrandVenueId = this.getTrackedErrandItem()?.venueId ?? null;
      const diaperNeeded = this.diaperStatus !== 'clean';
      this.layer3D.syncFrame(
        dt,
        syncPlayer,
        this.remoteArr,
        this.npcs,
        this.hotSpotIdSet,
        this.map.getCameraLocalPos(this.currentGroundY),
        cutawayActive,
        this.map.cameraMode,
        this.errandVenueIdSet,
        diaperNeeded,
      );

      const localRender = this.localRenderScratch;
      localRender.lng = this.lng;
      localRender.lat = this.lat;
      localRender.heading = this.heading;
      localRender.speed = this.speed;
      localRender.gearId = this.gearId;
      localRender.name = this.playerName;
      localRender.angryLevel = this.angryLevel;
      localRender.boosting = boosting;
      localRender.jogging = this.isJogging;
      localRender.wakePhase = this.wakePhase;
      localRender.hotSpotVenueId = activeHotSpot.venueId;
      localRender.hotSpotVenueIds = this.hotSpotIdSet;
      localRender.errandVenueIds = this.errandVenueIdSet;
      localRender.trackedErrandVenueId = trackedErrandVenueId;
      localRender.diaperNeeded = diaperNeeded;
      localRender.nearestChangingVenueId = diaperNeeded ? (this.nearestChangingVenue?.id ?? null) : null;
      localRender.nearestVenueId = this.nearestVenue?.id ?? null;
      localRender.inVenueId = this.inVenueId;
      localRender.pointerSteer = this.pointerSteerVisual.active ? this.pointerSteerVisual : null;

      this.renderer.render(
        dt,
        this.map,
        localRender,
        this.remoteArr,
        this.buildingStore,
        this.fastProjectWorldToScreen,
      );
    }

    this.mp.sendState(this.buildStatePayload(), Math.abs(this.speed) > 0.5);

    if (!this.replayMode) {
      const camSnap = this.map.getCameraSnapshot(this.lng, this.lat);
      const flagsWithCam =
        this.lastFrameFlags | (camSnap.occluded ? FrameFlags.STATE_CAM_OCCLUDED : 0);
      this.recorder.maybeSample(
        {
          lng: this.lng,
          lat: this.lat,
          heading: this.heading,
          speed: this.speed,
          groundY: this.currentGroundY,
          camDxM: camSnap.camDxM,
          camDzM: camSnap.camDzM,
          camBearingDeg: camSnap.bearing,
          camPitchDeg: camSnap.pitch,
          camZoom: camSnap.zoom,
          view: {
            cameraMode: camSnap.cameraMode,
            lookAngle: camSnap.lookAngle,
            groundMode: camSnap.groundMode,
            show3D: camSnap.show3D,
            wakePhase: this.wakePhase,
          },
          flags: flagsWithCam,
          angryLevel: this.angryLevel,
          energy: this.energy,
          score: this.score,
          fps: 1000 / Math.max(1, this.avgFrameMs),
          neighborhood: this.neighborhood,
          gearId: this.gearId,
        },
        ts,
      );
    }

    if (this.activeMinigame !== 'none' || ts - this.lastHudPush >= 90) {
      this.lastHudPush = ts;
      this.pushHud();
    }

    this.rafId = window.requestAnimationFrame(this.loop);
  };

  private updatePhysics(dt: number): void {
    const gear = GEAR_BY_ID[this.gearId];
    const onStairName = this.elevationField.getPromenadeStairName(
      this.lng,
      this.lat,
      gear.canClimbStairs,
    );
    const slope = this.elevationField.getForwardSlope(
      this.lng,
      this.lat,
      this.heading,
      gear.canClimbStairs,
    );
    const pitchLerp = Math.min(1, dt * 8);
    this.currentPitchRad += (slope.pitchRad - this.currentPitchRad) * pitchLerp;

    if (this.modalOpen || this.activeMinigame !== 'none') {
      this.lastFrameFlags =
        (this.modalOpen ? FrameFlags.STATE_MODAL : 0) |
        (this.activeMinigame === 'feed' ? FrameFlags.STATE_MINIGAME_FEED : 0) |
        (this.activeMinigame === 'burp' ? FrameFlags.STATE_MINIGAME_BURP : 0);
      this.clearPointerSteer();
      this.isJogging = false;
      this.speed *= Math.max(0, 1 - dt * 6);
      return;
    }

    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchDirs.has('up');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchDirs.has('down');
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchDirs.has('left');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchDirs.has('right');
    const shift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchDirs.has('boost');
    const hasDiscreteDrive = up || down || left || right;

    // Floating thumbstick ("Hold to Roll, Slide to Steer") relative to touch-down origin
    const JOY_RADIUS = 56;
    const isOverhead = this.map.cameraMode === 'overhead';
    let hasPointerSteer = false;
    let pointerReversing = false;
    let pointerThrottle = 0;
    let pointerSteerNorm = 0;
    let pointerStickDx = 0;
    let pointerStickDy = 0;
    let pointerNy = 0;

    if (this.pointerSteerActive) {
      pointerStickDx = this.pointerSteerX - this.pointerOriginX;
      pointerStickDy = this.pointerSteerY - this.pointerOriginY;
      const dist = Math.hypot(pointerStickDx, pointerStickDy);
      const clampScale = dist > JOY_RADIUS ? JOY_RADIUS / dist : 1;
      const knobX = this.pointerOriginX + pointerStickDx * clampScale;
      const knobY = this.pointerOriginY + pointerStickDy * clampScale;

      if (isOverhead) {
        const OVERHEAD_DEADZONE = 10;
        if (dist > OVERHEAD_DEADZONE) {
          hasPointerSteer = true;
          const stickMag = Math.min(1, (dist - OVERHEAD_DEADZONE) / (JOY_RADIUS - OVERHEAD_DEADZONE));
          pointerThrottle = 0.38 + 0.62 * stickMag;
        }
      } else {
        hasPointerSteer = true;
        const nx = Math.max(-1, Math.min(1, pointerStickDx / JOY_RADIUS));
        pointerNy = Math.max(-1, Math.min(1, -pointerStickDy / JOY_RADIUS));

        const STEER_DEADZONE = 0.16;
        if (Math.abs(nx) > STEER_DEADZONE) {
          const u = (Math.abs(nx) - STEER_DEADZONE) / (1 - STEER_DEADZONE);
          pointerSteerNorm = Math.sign(nx) * (0.35 * u + 0.65 * u * u);
        }

        if (pointerNy < -0.42) {
          pointerReversing = true;
          const revRatio = Math.min(1, (-pointerNy - 0.42) / 0.58);
          pointerThrottle = 0.35 + 0.65 * revRatio;
        } else if (pointerNy > 0) {
          pointerThrottle = 0.82 + 0.18 * pointerNy;
        } else {
          pointerThrottle = 0.82 + (pointerNy / 0.42) * (0.82 - 0.35);
        }
      }

      this.pointerSteerVisual.active = true;
      this.pointerSteerVisual.originX = this.pointerOriginX;
      this.pointerSteerVisual.originY = this.pointerOriginY;
      this.pointerSteerVisual.knobX = knobX;
      this.pointerSteerVisual.knobY = knobY;
      this.pointerSteerVisual.radius = JOY_RADIUS;
      this.pointerSteerVisual.mode = isOverhead ? 'overhead' : 'steer';
      this.pointerSteerVisual.reversing = pointerReversing;
      this.pointerSteerVisual.steerNorm = pointerSteerNorm;
    } else {
      this.pointerSteerVisual.active = false;
      this.pointerSteerVisual.reversing = false;
      this.pointerSteerVisual.steerNorm = 0;
    }

    const usePointerSteer = !hasDiscreteDrive && hasPointerSteer;
    const hasDriveInput = hasDiscreteDrive || hasPointerSteer;

    let frameFlags = 0;
    if (up) frameFlags |= FrameFlags.INPUT_FWD;
    if (down) frameFlags |= FrameFlags.INPUT_REV;
    if (left) frameFlags |= FrameFlags.INPUT_LEFT;
    if (right) frameFlags |= FrameFlags.INPUT_RIGHT;
    if (shift) frameFlags |= FrameFlags.INPUT_BOOST;
    if (usePointerSteer) {
      frameFlags |= FrameFlags.INPUT_POINTER;
      frameFlags |= pointerReversing ? FrameFlags.INPUT_REV : FrameFlags.INPUT_FWD;
      if (pointerSteerNorm < -0.25) frameFlags |= FrameFlags.INPUT_LEFT;
      else if (pointerSteerNorm > 0.25) frameFlags |= FrameFlags.INPUT_RIGHT;
    }

    if (this.map.isFlying()) {
      if (hasDriveInput && performance.now() - this.flyStartedAt > 450) {
        this.pendingTeleportAnchor = null;
        this.map.map.stop();
        if (this.map.isFlying()) {
          this.map.map.jumpTo({ center: [this.lng, this.lat] });
        }
      }
      if (this.map.isFlying()) {
        this.isJogging = false;
        this.lastFrameFlags = frameFlags | FrameFlags.STATE_FLYING;
        this.speed *= Math.max(0, 1 - dt * 6);
        return;
      }
    }

    this.lastFrameFlags = frameFlags;

    if (hasDriveInput) {
      this.pendingTeleportAnchor = null;
    }

    const forwardDrive = up || (usePointerSteer && !pointerReversing && pointerThrottle > 0);
    const isJoggerGear = gear.type === 'jogger' && gear.jogCoffeeDrain > 0;
    const boosting = shift && this.energy > 3 && forwardDrive;
    let jogSpeedMult = 1.0;

    if (isJoggerGear) {
      if (forwardDrive && this.energy > 0.5) {
        this.isJogging = true;
        this.outOfCoffee = false;
        const drainRate = boosting ? 22 : gear.jogCoffeeDrain;
        this.energy = Math.max(0, this.energy - dt * drainRate);
        if (this.energy <= 0.5) {
          this.outOfCoffee = true;
          this.isJogging = false;
          const now = performance.now();
          if (now - this.lastCoffeeBonkToastAt > 6000) {
            this.lastCoffeeBonkToastAt = now;
            this.ui.onToast(
              'Out of coffee! Jogging stalled — hit a cafe to refill Espresso!',
              'danger',
            );
          }
        }
      } else if (forwardDrive) {
        // Out of coffee on the Jogging Stroller: bonk down to a sluggish walk
        this.isJogging = false;
        this.outOfCoffee = true;
        jogSpeedMult = 0.44;
        const now = performance.now();
        if (now - this.lastCoffeeBonkToastAt > 7000) {
          this.lastCoffeeBonkToastAt = now;
          this.ui.onToast(
            'Espresso empty! Stop to catch your breath or grab a coffee to jog again.',
            'danger',
          );
        }
      } else {
        this.isJogging = false;
        this.energy = Math.min(100, this.energy + dt * 1.1);
        if (this.energy >= 8) {
          this.outOfCoffee = false;
        }
      }
    } else {
      this.isJogging = false;
      this.outOfCoffee = false;
      if (boosting) {
        const boostDrain = gear.type === 'carrier' ? 27 : 22;
        this.energy = Math.max(0, this.energy - dt * boostDrain);
      } else {
        this.energy = Math.min(100, this.energy + dt * 2.6);
      }
    }

    // Street-level tuned speed scale so third-person cruising feels natural & controllable
    const angryDampen = this.angryLevel >= 3 ? 0.8 : 1.0;
    const streetScale = 0.68;
    const uphillMult = slope.grade > 0 ? gear.hillDragMult : 1.0;
    const rawGradeFactor = 1 - slope.grade * 1.4 * uphillMult;
    const minGrade = onStairName ? 0.78 : gear.type === 'wagon' ? 0.52 : 0.68;
    const gradeFactor = Math.max(minGrade, Math.min(1.22, rawGradeFactor));
    const boostMult = boosting
      ? isJoggerGear
        ? 1.24
        : gear.type === 'carrier'
          ? 1.28
          : 1.48
      : 1.0;
    const baseMaxSpd = gear.maxSpeed * streetScale * jogSpeedMult * boostMult * angryDampen;
    const maxSpd = baseMaxSpd * gradeFactor;

    if (hasDiscreteDrive) {
      if (up) {
        this.speed = Math.min(maxSpd, this.speed + gear.accel * streetScale * (boosting ? 1.4 : 1) * dt);
      } else if (down) {
        this.speed = Math.max(-baseMaxSpd * 0.45, this.speed - gear.accel * streetScale * 1.1 * dt);
      } else {
        const drag = Math.min(1, dt * 4.4);
        this.speed *= 1 - drag;
        if (Math.abs(this.speed) < 0.12) this.speed = 0;
      }

      const turnSign = this.speed >= -0.2 ? 1 : -1;
      const turnInput = (right ? 1 : 0) - (left ? 1 : 0);
      if (turnInput !== 0) {
        this.heading += turnInput * gear.turnRate * dt * turnSign;
      }
    } else if (usePointerSteer) {
      const accelStep = gear.accel * streetScale * (boosting ? 1.4 : 1) * dt;
      if (isOverhead) {
        const mapBearingRad = (this.map.getBearing() * Math.PI) / 180;
        const targetHeading = mapBearingRad + Math.atan2(pointerStickDx, -pointerStickDy);
        const diff =
          ((targetHeading - this.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        const maxStep = gear.turnRate * 1.45 * dt;
        this.heading += Math.max(-maxStep, Math.min(maxStep, diff));

        const alignFactor = Math.max(0.28, Math.cos(Math.min(Math.abs(diff), Math.PI * 0.5)));
        const targetSpd = maxSpd * pointerThrottle * alignFactor;
        if (this.speed < targetSpd) {
          this.speed = Math.min(targetSpd, this.speed + accelStep);
        } else {
          this.speed = Math.max(targetSpd, this.speed - gear.accel * streetScale * 1.2 * dt);
        }
      } else {
        const maxTurnRate = gear.turnRate * 0.68;
        if (pointerReversing) {
          const targetSpd = -baseMaxSpd * 0.45 * pointerThrottle;
          const revAccel = gear.accel * streetScale * 1.1 * dt;
          if (this.speed > targetSpd) {
            this.speed = Math.max(targetSpd, this.speed - revAccel);
          } else {
            this.speed = Math.min(targetSpd, this.speed + revAccel);
          }
          if (pointerSteerNorm !== 0) {
            this.heading -= pointerSteerNorm * maxTurnRate * 0.75 * dt;
          }
        } else {
          if (pointerSteerNorm !== 0) {
            this.heading += pointerSteerNorm * maxTurnRate * dt;
          }
          const turnSlow = 1 - 0.58 * Math.abs(pointerSteerNorm) * (1 - Math.max(0, pointerNy));
          const targetSpd = maxSpd * pointerThrottle * turnSlow;
          if (this.speed < targetSpd) {
            this.speed = Math.min(targetSpd, this.speed + accelStep);
          } else {
            this.speed = Math.max(targetSpd, this.speed - gear.accel * streetScale * 1.2 * dt);
          }
        }
      }
    } else {
      const drag = Math.min(1, dt * 4.4);
      this.speed *= 1 - drag;
      if (Math.abs(this.speed) < 0.12) this.speed = 0;
    }

    if (this.speed !== 0) {
      // Forward velocity in local meters: x = East (+sin), z = South (-cos)
      const vxEast = Math.sin(this.heading) * this.speed;
      const vzSouth = -Math.cos(this.heading) * this.speed;

      const nextLng = Math.max(
        BROOKLYN_BOUNDS.minLng,
        Math.min(BROOKLYN_BOUNDS.maxLng, this.lng + (vxEast * dt) / METERS_PER_DEG_LNG),
      );
      const nextLat = Math.max(
        BROOKLYN_BOUNDS.minLat,
        Math.min(BROOKLYN_BOUNDS.maxLat, this.lat + (-vzSouth * dt) / METERS_PER_DEG_LAT),
      );

      // Solid NYC building wall-sliding collision check
      const radius = this.getGearRadius();
      const col = this.buildingStore.resolveCollision(nextLng, nextLat, radius);
      let resolvedLng = col.lng;
      let resolvedLat = col.lat;

      // Solid BQE retaining wall, Promenade wrought-iron railing, bluff stairs & viaduct pier collision check
      const bqeCol = resolveBqeCollision(
        resolvedLng,
        resolvedLat,
        radius,
        this.currentGroundY,
        this.lng,
        this.lat,
        gear.canClimbStairs,
      );
      if (bqeCol.collided) {
        resolvedLng = bqeCol.lng;
        resolvedLat = bqeCol.lat;
      }

      // Solid custom 3D asset hit tests (Promenade planters/benches/cart/flagpole, Grand Army, Domino, Waterfront, Bridges)
      const customCol = resolveCustomAssetCollision(
        resolvedLng,
        resolvedLat,
        radius,
        this.currentGroundY,
      );
      if (customCol.collided) {
        resolvedLng = customCol.lng;
        resolvedLat = customCol.lat;
      }

      // East River western shoreline guard (allows walkable WATERFRONT_PIER_ZONES)
      let hitWater = false;
      if (isInEastRiverWater(resolvedLng, resolvedLat)) {
        hitWater = true;
        if (!isInEastRiverWater(this.lng, resolvedLat)) {
          resolvedLng = this.lng;
        } else if (!isInEastRiverWater(resolvedLng, this.lat)) {
          resolvedLat = this.lat;
        } else {
          const shoreLng = getEastRiverMinLng(resolvedLat);
          if (resolvedLng < shoreLng && !isInEastRiverWater(shoreLng, resolvedLat)) {
            resolvedLng = shoreLng;
          } else {
            resolvedLng = this.lng;
            resolvedLat = this.lat;
          }
        }
        this.speed *= 0.55;
        const now = performance.now();
        if (now - this.lastWallToastAt > 2400) {
          this.lastWallToastAt = now;
          this.ui.onToast('Easy — East River waterfront edge!', 'neutral');
        }
      }

      if (col.collided) this.lastFrameFlags |= FrameFlags.COL_BUILDING;
      if (bqeCol.collided) this.lastFrameFlags |= FrameFlags.COL_BQE;
      if (customCol.collided) this.lastFrameFlags |= FrameFlags.COL_CUSTOM;
      if (hitWater) {
        this.lastFrameFlags |= FrameFlags.COL_WATER;
        this.recorder.recordEvent('wall_bump', resolvedLng, resolvedLat, { kind: 'water' });
      }

      const movedMeters = distanceMeters(this.lng, this.lat, resolvedLng, resolvedLat);
      this.distanceWalkedM += movedMeters;
      this.lng = resolvedLng;
      this.lat = resolvedLat;
      if (
        isJoggerGear &&
        this.isJogging &&
        !this.outOfCoffee &&
        movedMeters / dt >= JOG_WORKOUT_MIN_SPEED_MPS
      ) {
        const gymErrand = this.errandList.items.find(
          (i) => !i.completed && i.category === 'gym',
        );
        if (gymErrand) {
          this.jogWorkoutSec = Math.min(JOG_WORKOUT_TARGET_SEC, this.jogWorkoutSec + dt);
          if (!this.lastJogHalfwayToast && this.jogWorkoutSec >= JOG_WORKOUT_TARGET_SEC * 0.5) {
            this.lastJogHalfwayToast = true;
            this.ui.onToast(
              `Urban Glide workout halfway (${Math.ceil(JOG_WORKOUT_TARGET_SEC * 0.5)}/${JOG_WORKOUT_TARGET_SEC}s) — keep running!`,
              'sage',
            );
          }
          if (this.jogWorkoutSec >= JOG_WORKOUT_TARGET_SEC) {
            this.completeErrandItem(gymErrand, { kind: 'jogger' });
            this.submitScoreSnapshot();
            this.pushHud();
          }
        }
      }

      const hitWall = col.collided || bqeCol.collided || customCol.collided;
      const wallNx = customCol.collided
        ? customCol.normalX
        : bqeCol.collided
          ? bqeCol.normalX
          : col.normalX;
      const wallNz = customCol.collided
        ? customCol.normalZ
        : bqeCol.collided
          ? bqeCol.normalZ
          : col.normalZ;

      if (hitWall) {
        const dotIntoWall = vxEast * wallNx + vzSouth * wallNz;
        if (dotIntoWall < 0) {
          const slideX = vxEast - dotIntoWall * wallNx;
          const slideZ = vzSouth - dotIntoWall * wallNz;
          const slideSpeed = Math.hypot(slideX, slideZ);
          const impactSpeed = -dotIntoWall;

          // Keep gliding along the wall tangent instead of dead-stopping
          this.speed = Math.sign(this.speed) * Math.min(Math.abs(this.speed) * 0.85, slideSpeed * 0.9);

          const now = performance.now();
          if (bqeCol.collided && now - this.lastWallToastAt > 2400) {
            this.lastWallToastAt = now;
            this.recorder.recordEvent('wall_bump', resolvedLng, resolvedLat, {
              kind: 'bqe',
              label: bqeCol.kind,
            });
            if (bqeCol.kind === 'stairs') {
              const dirWord = this.currentGroundY > 12 ? 'down to Brooklyn Bridge Park' : 'up to the Promenade';
              this.ui.onToast(
                `Bluff Stairs! Equip the Artipoppe Harness [G] to walk ${dirWord}.`,
                'gold',
              );
            } else if (bqeCol.kind === 'railing') {
              this.ui.onToast('Easy — Promenade skyline railing!', 'neutral');
            } else if (bqeCol.kind === 'bqe-wall') {
              this.ui.onToast('BQE retaining wall — take Montague or Pierrepont, or use Bluff Stairs with Harness [G]!', 'neutral');
            } else {
              this.ui.onToast('Watch the BQE viaduct column!', 'neutral');
            }
          } else if (customCol.collided && impactSpeed > 5.0 && now - this.lastWallToastAt > 2400) {
            this.lastWallToastAt = now;
            this.recorder.recordEvent('wall_bump', resolvedLng, resolvedLat, {
              kind: 'custom_asset',
              label: customCol.label,
            });
            this.ui.onToast(`Watch the ${customCol.label}!`, 'neutral');
          } else if (impactSpeed > 7.5 && now - this.lastWallToastAt > 2400) {
            this.lastWallToastAt = now;
            this.recorder.recordEvent('wall_bump', resolvedLng, resolvedLat, {
              kind: 'building',
            });
            this.sound.bump();
            const wallAngry = Math.max(0.05, (1.1 - gear.suspension) * 0.25);
            this.adjustAngry(wallAngry);
            this.ui.onToast('Watch the brownstone!', 'danger');
          }
        }
      }

      const nextNeighborhood = getNearestNeighborhood(this.lng, this.lat);
      if (nextNeighborhood !== this.neighborhood) {
        this.neighborhood = nextNeighborhood;
        this.idleRegroundCount = 0;
        this.lastIdleRegroundAt = 0;
      }
      this.statusText = onStairName
        ? 'Climbing Stairs'
        : this.outOfCoffee
          ? 'Out of Coffee!'
          : boosting
            ? isJoggerGear
              ? 'Sprint Interval!'
              : 'Espresso Boost!'
            : this.isJogging
              ? 'Jogging!'
              : `Rolling ${gear.shortName}`;
    }
  }

  private updateWakeLoop(dt: number): void {
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.combo = 1.0;
    }

    if (this.burpReadyTimer > 0) {
      this.burpReadyTimer = Math.max(0, this.burpReadyTimer - dt);
    }

    // Keep per-neighborhood Hot Spot timers rotating smoothly even in offline fallback mode
    if (!this.wsConnected && ALL_NEIGHBORHOODS.some((nid) => Date.now() >= this.hotspots[nid].expiresAt)) {
      const nextExpiresAt = Date.now() + HOTSPOT_DURATION_MS;
      for (const nid of ALL_NEIGHBORHOODS) {
        const next = this.pickVenueForNeighborhood(nid, this.hotspots[nid].venueId);
        this.hotspots[nid] = { venueId: next.id, expiresAt: nextExpiresAt };
      }
    }

    const gear = GEAR_BY_ID[this.gearId];
    const careOrModalPaused = this.activeMinigame !== 'none' || this.modalOpen;

    if (!careOrModalPaused) {
      if (this.diaperStatus === 'clean') {
        const pace = this.wakePhase === 'nap' ? 0.35 : 1.0;
        this.diaperCooldownTimer -= dt * pace;
        if (this.diaperCooldownTimer <= 0) {
          this.diaperStatus = 'needed';
          this.diaperTimer = DIAPER_TIME_LIMIT_SEC;
          this.updateNearestChangingVenue();
          this.sound.diaperAlert(false);
          this.recorder.recordEvent('diaper_needed', this.lng, this.lat, {
            venueId: this.nearestChangingVenue?.id,
          });
          const hint = this.nearestChangingVenue
            ? `Head to ${this.nearestChangingVenue.name} (${this.nearestChangingDistM}m)!`
            : 'Find a Changing Table!';
          this.ui.onToast(`DIAPER CHANGE NEEDED! ${hint}`, 'danger');
          this.pushHud();
        }
      } else {
        this.diaperTimer = Math.max(0, (this.diaperTimer ?? DIAPER_TIME_LIMIT_SEC) - dt);
        if (this.diaperStatus === 'needed' && this.diaperTimer <= DIAPER_URGENT_SEC) {
          this.diaperStatus = 'urgent';
          this.sound.diaperAlert(true);
          this.ui.onToast(
            `CODE BROWN IN ${Math.ceil(this.diaperTimer)}s! Get to a Changing Table NOW!`,
            'danger',
          );
        }
        if (this.wakePhase !== 'nap') {
          this.adjustAngry(
            dt * (this.diaperStatus === 'urgent' ? 0.035 : 0.015) * gear.calmFactor,
          );
        }
        if (this.diaperTimer <= 0) {
          this.triggerGameOver('diaper');
          return;
        }
      }
    }

    if (this.wakePhase === 'nap') {
      this.napTimer -= dt;
      if (this.napTimer <= 0) {
        this.wakePhase = 'fresh';
        this.wakeElapsed = 0;
        this.ui.onToast('Baby woke up! Fresh wake window started.', 'neutral');
      }
      return;
    }

    if (!careOrModalPaused) {
      this.wakeElapsed += dt * gear.wakeDecayMult;
    }

    if (this.wakeElapsed < 22) {
      this.wakePhase = 'fresh';
      // Smooth strolling slightly calms baby
      if (!careOrModalPaused && Math.abs(this.speed) > 4 && Math.abs(this.speed) < 20) {
        this.adjustAngry(-dt * 0.03 * (2 - gear.calmFactor));
      }
    } else if (this.wakeElapsed < 58) {
      this.wakePhase = 'hungry';
      if (!careOrModalPaused) {
        this.adjustAngry(dt * 0.036 * gear.calmFactor);
      }
    } else {
      this.wakePhase = 'witching';
      if (!careOrModalPaused) {
        this.adjustAngry(dt * 0.088 * gear.calmFactor);
      }
    }

    if (!careOrModalPaused && this.meltdownCountdown !== null) {
      this.meltdownCountdown -= dt;
      if (this.meltdownCountdown <= 0) {
        this.triggerGameOver('meltdown');
      }
    }
  }

  private updateMinigames(dt: number): void {
    if (this.activeMinigame === 'feed') {
      // Hold SPACE / button to push cursor right; release lets gravity pull left
      this.feedCursor += (this.feedHolding ? 0.62 : -0.44) * dt;
      this.feedCursor = Math.max(0.04, Math.min(0.96, this.feedCursor));

      // Gentle sway of target zone
      this.feedZoneStart = 0.34 + Math.sin(performance.now() * 0.0014) * 0.12;
      const inZone =
        this.feedCursor >= this.feedZoneStart &&
        this.feedCursor <= this.feedZoneStart + this.feedZoneWidth;

      if (inZone) {
        this.feedProgress = Math.min(1, this.feedProgress + dt * 0.48);
      } else {
        this.feedProgress = Math.max(0, this.feedProgress - dt * 0.1);
      }

      if (this.feedProgress >= 1) {
        this.finishFeedMinigame();
      }
    } else if (this.activeMinigame === 'burp' && !this.burpFinished) {
      this.burpCursor += this.burpDir * dt * 0.66;
      if (this.burpCursor >= 0.96) {
        this.burpCursor = 0.96;
        this.burpDir = -1;
      } else if (this.burpCursor <= 0.04) {
        this.burpCursor = 0.04;
        this.burpDir = 1;
      }
    }
  }

  private updateNpcs(dt: number): void {
    const now = performance.now();
    const gear = GEAR_BY_ID[this.gearId];
    this.npcSimFrame++;
    const frameMod4 = this.npcSimFrame & 3;
    const frameMod2 = this.npcSimFrame & 1;
    const midDistSq = 75 * 75;
    const farDistSq = 150 * 150;
    const wrapDistSq = 220 * 220;
    const bumpDistSq = 4.5 * 4.5;
    const invMetersLng = 1 / METERS_PER_DEG_LNG;
    const invMetersLat = 1 / METERS_PER_DEG_LAT;
    const playerLng = this.lng;
    const playerLat = this.lat;
    const fastStroller = Math.abs(this.speed) > 6.5;
    const npcs = this.npcs;
    const turnDelta = Math.PI * 0.52;

    for (let i = 0; i < npcs.length; i++) {
      const npc = npcs[i];
      const dx = (npc.lng - playerLng) * METERS_PER_DEG_LNG;
      const dy = (npc.lat - playerLat) * METERS_PER_DEG_LAT;
      const distSq = dx * dx + dy * dy;

      let stepDt = dt;
      if (distSq > farDistSq) {
        if ((npc.id & 3) !== frameMod4) continue;
        stepDt = dt * 4;
      } else if (distSq > midDistSq) {
        if ((npc.id & 1) !== frameMod2) continue;
        stepDt = dt * 2;
      }

      const stepDist = npc.speed * stepDt;
      const nextLng = npc.lng + Math.sin(npc.heading) * stepDist * invMetersLng;
      const nextLat = npc.lat + Math.cos(npc.heading) * stepDist * invMetersLat;

      const npcGroundY = this.elevationField.getPlayerGroundY(npc.lng, npc.lat);
      if (
        this.buildingStore.isInsideAnyBuilding(nextLng, nextLat, 0.9) ||
        isInEastRiverWater(nextLng, nextLat) ||
        resolveBqeCollision(nextLng, nextLat, 0.9, npcGroundY, npc.lng, npc.lat).collided ||
        resolveCustomAssetCollision(nextLng, nextLat, 0.9, npcGroundY).collided
      ) {
        npc.heading += (npc.id & 1) === 0 ? turnDelta : -turnDelta;
      } else {
        npc.lng = nextLng;
        npc.lat = nextLat;
        if (Math.random() < stepDt * 0.16) {
          npc.heading += (Math.random() - 0.5) * 0.55;
        }
      }

      // Wrap far NPCs back around player
      const ndx = (npc.lng - playerLng) * METERS_PER_DEG_LNG;
      const ndy = (npc.lat - playerLat) * METERS_PER_DEG_LAT;
      const nextDistSq = ndx * ndx + ndy * ndy;
      if (nextDistSq > wrapDistSq) {
        const angle = Math.random() * Math.PI * 2;
        const wrapDist = 140 + Math.random() * 25;
        const safe = this.buildingStore.findSafeStreetPoint(
          playerLng + Math.cos(angle) * wrapDist * invMetersLng,
          playerLat + Math.sin(angle) * wrapDist * invMetersLat,
          1.2,
        );
        npc.lng = safe.lng;
        npc.lat = safe.lat;
        npc.heading = Math.random() * Math.PI * 2;
      }

      // Slight jostle if local stroller bumps fast into an NPC (Baby Harness slips cleanly past crowds!)
      if (!gear.crowdSlip && nextDistSq < bumpDistSq && fastStroller && now - this.lastBumpAt > 1800) {
        this.lastBumpAt = now;
        const bumpAngry = (1.15 - gear.suspension) * 0.4;
        this.adjustAngry(Math.max(0.06, bumpAngry));
        this.speed *= 0.65;
        this.sound.bump();
        this.ui.onToast('Sidewalk bump! Watch the stroller suspension.', 'danger');
      }
    }
  }

  private interpolateRemotes(dt: number): void {
    const alpha = Math.min(1, dt * 8);
    for (const [id, target] of this.remoteTargets.entries()) {
      const current = this.remotes.get(id);
      if (!current) continue;
      current.lng += (target.lng - current.lng) * alpha;
      current.lat += (target.lat - current.lat) * alpha;
      let hDiff = ((target.heading - current.heading + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      current.heading += hDiff * alpha;
      current.speed = target.speed;
      current.score = target.score;
      current.angryStars = target.angryStars;
      current.gearId = target.gearId;
      current.statusText = target.statusText;
      current.inVenueId = target.inVenueId;
      current.name = target.name;
    }
  }

  private findNearestVenue(): void {
    let best: Venue | null = null;
    let bestDist = VENUE_TRIGGER_METERS;
    for (const v of VENUES) {
      const d = distanceMeters(this.lng, this.lat, v.lng, v.lat);
      if (d < bestDist) {
        bestDist = d;
        best = v;
      }
    }
    this.nearestVenue = best;
  }

  private pushHud(): void {
    let wakeProgress = 0;
    if (this.wakePhase === 'nap') {
      wakeProgress = Math.max(0, Math.min(1, this.napTimer / 16));
    } else {
      wakeProgress = Math.max(0, Math.min(1, this.wakeElapsed / 80));
    }

    let nearbyRemoteAtVenue: string | null = null;
    if (this.nearestVenue) {
      for (const rp of this.remotes.values()) {
        if (
          rp.inVenueId === this.nearestVenue.id ||
          distanceMeters(rp.lng, rp.lat, this.nearestVenue.lng, this.nearestVenue.lat) < 70
        ) {
          nearbyRemoteAtVenue = rp.name;
          break;
        }
      }
    }

    const activeHotSpot = this.getActiveHotSpot();
    const hotSpotVenueIds = this.getHotSpotVenueIds();
    const hsVenue = VENUE_BY_ID[activeHotSpot.venueId];
    let hotSpotDistMeters = 0;
    let hotSpotArrowDeg = 0;
    if (hsVenue) {
      hotSpotDistMeters = Math.round(distanceMeters(this.lng, this.lat, hsVenue.lng, hsVenue.lat));
      const dEast = (hsVenue.lng - this.lng) * METERS_PER_DEG_LNG;
      const dNorth = (hsVenue.lat - this.lat) * METERS_PER_DEG_LAT;
      const targetBearingRad = Math.atan2(dEast, dNorth);
      const relRad = targetBearingRad - this.heading;
      hotSpotArrowDeg = ((relRad * 180) / Math.PI + 360) % 360;
    }
    const errandDistances: Record<string, number> = {};
    for (const item of this.errandList.items) {
      const v = VENUE_BY_ID[item.venueId];
      errandDistances[item.id] = v ? Math.round(distanceMeters(this.lng, this.lat, v.lng, v.lat)) : 0;
    }
    const trackedErrand = this.getTrackedErrandItem();
    let trackedErrandDistMeters = 0;
    let trackedErrandArrowDeg = 0;
    if (trackedErrand) {
      const ev = VENUE_BY_ID[trackedErrand.venueId];
      if (ev) {
        trackedErrandDistMeters = errandDistances[trackedErrand.id] ?? 0;
        const dEast = (ev.lng - this.lng) * METERS_PER_DEG_LNG;
        const dNorth = (ev.lat - this.lat) * METERS_PER_DEG_LAT;
        const targetBearingRad = Math.atan2(dEast, dNorth);
        const relRad = targetBearingRad - this.heading;
        trackedErrandArrowDeg = ((relRad * 180) / Math.PI + 360) % 360;
      }
    }

    const elevationM = Math.round(this.currentGroundY);
    const onPromenade = this.elevationField.isOnPromenadeDeck(this.lng, this.lat);
    const onStairName = this.elevationField.getPromenadeStairName(
      this.lng,
      this.lat,
      GEAR_BY_ID[this.gearId].canClimbStairs,
    );
    const wfZone =
      this.neighborhood === 'brooklyn-heights'
        ? getWaterfrontSubZone(this.lng, this.lat)
        : null;
    const fgZone =
      this.neighborhood === 'fort-greene'
        ? getFortGreeneSubZone(this.lng, this.lat)
        : null;
    const mcZone =
      this.neighborhood === 'williamsburg'
        ? getMcCarrenSubZone(this.lng, this.lat)
        : null;
    const subZone = wfZone?.label ?? fgZone ?? mcZone ?? null;
    const onPierLabel = wfZone?.onPier ? wfZone.label : null;
    this.updateNearestChangingVenue();
    const diaperProgress =
      this.diaperStatus === 'clean'
        ? 1
        : Math.max(0, Math.min(1, (this.diaperTimer ?? 0) / DIAPER_TIME_LIMIT_SEC));

    this.ui.onHudUpdate({
      name: this.playerName,
      neighborhood: this.neighborhood,
      subZone,
      onPierLabel,
      gearId: this.gearId,
      score: this.score,
      combo: this.combo,
      angryLevel: this.angryLevel,
      angryStars: Math.floor(this.angryLevel),
      wakePhase: this.wakePhase,
      wakeProgress,
      energy: this.energy,
      jogging: this.isJogging,
      outOfCoffee: this.outOfCoffee,
      jogWorkoutSec: this.jogWorkoutSec,
      jogWorkoutTargetSec: JOG_WORKOUT_TARGET_SEC,
      speedMph: Math.round(Math.abs(this.speed) * 0.72),
      onlineCount: this.remotes.size + 1,
      wsConnected: this.wsConnected,
      hotSpot: activeHotSpot,
      hotSpotVenueIds,
      hotSpotDistMeters,
      hotSpotArrowDeg,
      errandList: this.errandList,
      errandDistances,
      trackedErrandArrowDeg,
      trackedErrandDistMeters,
      elevationM,
      onPromenade,
      onStairName,
      nearestVenue: this.nearestVenue,
      burpReadyTimer: this.burpReadyTimer,
      meltdownTimer: this.meltdownCountdown,
      diaperStatus: this.diaperStatus,
      diaperTimer: this.diaperTimer,
      diaperMaxSec: DIAPER_TIME_LIMIT_SEC,
      diaperProgress,
      nearestChangingVenueName: this.nearestChangingVenue?.name ?? null,
      nearestChangingDistM: this.nearestChangingDistM,
      nearestChangingArrowDeg: this.nearestChangingArrowDeg,
      diapersChanged: this.diapersChanged,
      show3D: this.map.show3DBuildings,
      cameraMode: this.map.cameraMode,
      lookAngle: this.map.lookAngle,
      groundMode: this.map.groundMode,
      feedCooldownSec: this.getFeedCooldownRemainingSec(),
      burpCooldownSec: this.getBurpCooldownRemainingSec(),
      venueCooldownSec: this.nearestVenue
        ? this.getVenueCooldownRemainingSec(this.nearestVenue.id)
        : 0,
      muted: this.sound.muted,
      paused: this.tabPaused,
      gameOver: this.gameOver,
      inVenueId: this.inVenueId,
      nearbyRemoteAtVenue,
      activeMinigame: this.activeMinigame,
      feedState: {
        cursor: this.feedCursor,
        progress: this.feedProgress,
        zoneStart: this.feedZoneStart,
        zoneWidth: this.feedZoneWidth,
      },
      burpState: {
        cursor: this.burpCursor,
        hits: this.burpHits,
        attempts: [...this.burpAttempts],
        feedback: this.burpFeedback,
        inSweetZone:
          this.burpCursor >= GameEngine.BURP_ZONE_MIN &&
          this.burpCursor <= GameEngine.BURP_ZONE_MAX,
        triesLeft: Math.max(0, GameEngine.BURP_MAX_TRIES - this.burpTriesUsed),
      },
    });
  }

  public enterReplayMode(
    track: StoredTrackDetail,
    options?: {
      startMs?: number;
      autoplay?: boolean;
      speed?: number;
      onTick?: (snap: ReplaySnapshot) => void;
    },
  ): void {
    this.running = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.recorder.stop('manual');
    this.mp.disconnect();
    this.exitReplayMode();

    this.replayMode = true;
    this.replayTrack = track;
    this.replaySpeed = options?.speed && options.speed > 0 ? options.speed : 1;
    this.replayPlaying = options?.autoplay ?? true;
    this.replayFreeCamera = false;
    this.replayOnTick = options?.onTick ?? null;
    this.replayLastZoneKey = '';
    this.replayLastTickPush = 0;

    const duration = Math.max(0, track.payload.durationMs || track.durationMs);
    this.replayTimeMs = Math.max(0, Math.min(duration, options?.startMs ?? 0));
    this.gearId = track.payload.gearId;
    this.neighborhood = track.payload.neighborhood;
    this.map.setReplayFreeInspect(false);

    // Preload building tiles around the track's starting neighborhood & bounding center
    this.buildingStore.loadStaticZone(this.neighborhood);
    const startFrame = track.payload.frames[0];
    if (startFrame) {
      this.buildingStore.ensureLoadedAround(startFrame[1], startFrame[2]);
    }

    (
      window as unknown as {
        __gtsReplay?: {
          ready: boolean;
          getState: () => ReplaySnapshot | null;
          seek: (ms: number) => void;
          setPlaying: (p: boolean) => void;
          setSpeed: (s: number) => void;
          setFreeCamera: (f: boolean) => void;
        };
      }
    ).__gtsReplay = {
      ready: true,
      getState: () => this.getReplaySnapshot(),
      seek: (ms: number) => this.seekReplay(ms),
      setPlaying: (p: boolean) => this.setReplayPlaying(p),
      setSpeed: (s: number) => this.setReplaySpeed(s),
      setFreeCamera: (f: boolean) => this.setReplayFreeCamera(f),
    };

    this.renderReplayFrame(0.016, true);
    this.replayLastTs = performance.now();
    this.replayRafId = window.requestAnimationFrame(this.replayLoop);
  }

  public exitReplayMode(): void {
    this.replayMode = false;
    this.replayPlaying = false;
    this.replayTrack = null;
    this.replayOnTick = null;
    this.replayFreeCamera = false;
    if (this.replayRafId !== null) {
      window.cancelAnimationFrame(this.replayRafId);
      this.replayRafId = null;
    }
    this.map.setReplayFreeInspect(false);
    delete (window as unknown as { __gtsReplay?: unknown }).__gtsReplay;
  }

  public setReplayPlaying(playing: boolean): void {
    if (!this.replayMode || !this.replayTrack) return;
    if (playing && this.replayTimeMs >= this.getReplayDurationMs()) {
      this.replayTimeMs = 0;
    }
    this.replayPlaying = playing;
    this.replayLastTs = performance.now();
    const snap = this.getReplaySnapshot();
    if (snap) this.replayOnTick?.(snap);
  }

  public seekReplay(timeMs: number): void {
    if (!this.replayMode || !this.replayTrack) return;
    const dur = this.getReplayDurationMs();
    this.replayTimeMs = Math.max(0, Math.min(dur, timeMs));
    this.renderReplayFrame(0.016, true);
  }

  public setReplaySpeed(speed: number): void {
    this.replaySpeed = Math.max(0.25, Math.min(8, speed));
    const snap = this.getReplaySnapshot();
    if (snap) this.replayOnTick?.(snap);
  }

  public setReplayFreeCamera(free: boolean): void {
    this.replayFreeCamera = free;
    this.map.setReplayFreeInspect(free);
    if (!free) {
      this.renderReplayFrame(0.016, true);
    } else {
      const snap = this.getReplaySnapshot();
      if (snap) this.replayOnTick?.(snap);
    }
  }

  private getReplayDurationMs(): number {
    if (!this.replayTrack) return 0;
    const frames = this.replayTrack.payload.frames;
    const lastT = frames.length > 0 ? frames[frames.length - 1][0] : 0;
    return Math.max(this.replayTrack.payload.durationMs, lastT);
  }

  private sampleInterpolatedReplayFrame(tMs: number): {
    frame: TrackFrame;
    view: DecodedViewMask;
    neighborhood: NeighborhoodId;
  } | null {
    const frames = this.replayTrack?.payload.frames;
    if (!frames || frames.length === 0) return null;
    if (frames.length === 1 || tMs <= frames[0][0]) {
      const f = frames[0];
      return {
        frame: f,
        view: decodeViewMask(f[11]),
        neighborhood: getNearestNeighborhood(f[1], f[2]),
      };
    }
    const last = frames[frames.length - 1];
    if (tMs >= last[0]) {
      return {
        frame: last,
        view: decodeViewMask(last[11]),
        neighborhood: getNearestNeighborhood(last[1], last[2]),
      };
    }

    // Binary search for bracketing frames
    let lo = 0;
    let hi = frames.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid][0] <= tMs) lo = mid;
      else hi = mid;
    }
    const a = frames[lo];
    const b = frames[hi];
    const span = b[0] - a[0];
    const stepM = distanceMeters(a[1], a[2], b[1], b[2]);
    // Do not smear camera across fast-travel teleports (> 40m between samples)
    if (span <= 0 || stepM > 40) {
      return {
        frame: a,
        view: decodeViewMask(a[11]),
        neighborhood: getNearestNeighborhood(a[1], a[2]),
      };
    }
    const u = Math.max(0, Math.min(1, (tMs - a[0]) / span));
    const lerp = (x: number, y: number) => x + (y - x) * u;
    const lerpAngleRad = (x: number, y: number) => {
      const d = ((y - x + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      return x + d * u;
    };
    const lerpAngleDeg = (x: number, y: number) => {
      const d = ((y - x + 540) % 360) - 180;
      return x + d * u;
    };

    const interp: TrackFrame = [
      tMs,
      lerp(a[1], b[1]),
      lerp(a[2], b[2]),
      lerpAngleRad(a[3], b[3]),
      lerp(a[4], b[4]),
      lerp(a[5], b[5]),
      lerp(a[6], b[6]),
      lerp(a[7], b[7]),
      lerpAngleDeg(a[8], b[8]),
      lerp(a[9], b[9]),
      lerp(a[10], b[10]),
      a[11],
      a[12],
      lerp(a[13], b[13]),
      lerp(a[14], b[14]),
      a[15],
      a[16],
    ];
    return {
      frame: interp,
      view: decodeViewMask(a[11]),
      neighborhood: getNearestNeighborhood(interp[1], interp[2]),
    };
  }

  public getReplaySnapshot(): ReplaySnapshot | null {
    if (!this.replayMode || !this.replayTrack) return null;
    const sampled = this.sampleInterpolatedReplayFrame(this.replayTimeMs);
    if (!sampled) return null;
    const f = sampled.frame;
    const activeEvents = this.replayTrack.payload.events.filter(
      (e) => e.t <= this.replayTimeMs && e.t >= this.replayTimeMs - 4500,
    );
    return {
      trackId: this.replayTrack.id,
      deviceType: this.replayTrack.deviceType,
      playing: this.replayPlaying,
      timeMs: this.replayTimeMs,
      durationMs: this.getReplayDurationMs(),
      speed: this.replaySpeed,
      freeCamera: this.replayFreeCamera,
      lng: f[1],
      lat: f[2],
      heading: f[3],
      speedMps: f[4],
      groundY: f[5],
      flags: f[12],
      view: sampled.view,
      angryLevel: f[13] / 10,
      energy: f[14],
      score: f[15],
      fps: f[16],
      neighborhood: sampled.neighborhood,
      activeEvents,
    };
  }

  private renderReplayFrame(dt: number, forceTick = false): void {
    if (!this.replayMode || !this.replayTrack) return;
    const sampled = this.sampleInterpolatedReplayFrame(this.replayTimeMs);
    if (!sampled) return;
    const f = sampled.frame;
    const view = sampled.view;
    const lng = f[1];
    const lat = f[2];
    const heading = f[3];
    const speed = f[4];
    const groundY = f[5];
    const camDxM = f[6];
    const camDzM = f[7];
    const camBearing = f[8];
    const camPitch = f[9];
    const camZoom = f[10];
    const flags = f[12];
    const angryLevel = f[13] / 10;

    this.lng = lng;
    this.lat = lat;
    this.heading = heading;
    this.speed = speed;
    this.currentGroundY = groundY;
    this.neighborhood = sampled.neighborhood;

    if (this.replayLastZoneKey !== sampled.neighborhood) {
      this.replayLastZoneKey = sampled.neighborhood;
      this.buildingStore.loadStaticZone(sampled.neighborhood);
    }
    this.buildingStore.ensureLoadedAround(lng, lat);

    this.map.applyReplayState({
      playerLng: lng,
      playerLat: lat,
      camDxM,
      camDzM,
      bearing: camBearing,
      pitch: camPitch,
      zoom: camZoom,
      groundY,
      cameraMode: view.cameraMode,
      lookAngle: view.lookAngle,
      groundMode: view.groundMode,
      show3D: view.show3D,
      occluded: (flags & FrameFlags.STATE_CAM_OCCLUDED) !== 0,
      freeInspect: this.replayFreeCamera,
    });

    const slope = this.elevationField.getForwardSlope(lng, lat, heading);
    const syncPlayer = this.playerSyncScratch;
    syncPlayer.lng = lng;
    syncPlayer.lat = lat;
    syncPlayer.heading = heading;
    syncPlayer.speed = speed;
    syncPlayer.gearId = this.replayTrack.payload.gearId;
    syncPlayer.groundY = groundY;
    syncPlayer.pitchRad = slope.pitchRad;

    this.hotSpotIdSet.clear();
    this.errandVenueIdSet.clear();
    this.remoteArr.length = 0;

    this.layer3D.syncFrame(
      dt,
      syncPlayer,
      this.remoteArr,
      [],
      this.hotSpotIdSet,
      this.map.getCameraLocalPos(groundY),
      (flags & FrameFlags.STATE_CAM_OCCLUDED) !== 0,
      this.map.cameraMode,
      this.errandVenueIdSet,
    );

    const localRender = this.localRenderScratch;
    localRender.lng = lng;
    localRender.lat = lat;
    localRender.heading = heading;
    localRender.speed = speed;
    localRender.gearId = this.replayTrack.payload.gearId;
    localRender.name = this.replayTrack.deviceType === 'mobile' ? 'MOBILE' : 'DESKTOP';
    localRender.angryLevel = angryLevel;
    localRender.boosting = (flags & FrameFlags.INPUT_BOOST) !== 0;
    localRender.wakePhase = view.wakePhase;
    localRender.hotSpotVenueId = null;
    localRender.hotSpotVenueIds = this.hotSpotIdSet;
    localRender.errandVenueIds = this.errandVenueIdSet;
    localRender.trackedErrandVenueId = null;
    localRender.nearestVenueId = null;
    localRender.inVenueId = null;
    localRender.pointerSteer = null;

    this.renderer.render(
      dt,
      this.map,
      localRender,
      this.remoteArr,
      this.buildingStore,
      this.fastProjectWorldToScreen,
    );

    const now = performance.now();
    if (forceTick || now - this.replayLastTickPush >= 65) {
      this.replayLastTickPush = now;
      const snap = this.getReplaySnapshot();
      if (snap) this.replayOnTick?.(snap);
    }
  }

  private replayLoop = (ts: number): void => {
    if (!this.replayMode || !this.replayTrack) return;
    const rawDt = Math.min(0.1, Math.max(0.001, (ts - this.replayLastTs) / 1000));
    this.replayLastTs = ts;

    if (this.replayPlaying) {
      const dur = this.getReplayDurationMs();
      this.replayTimeMs += rawDt * 1000 * this.replaySpeed;
      if (this.replayTimeMs >= dur) {
        this.replayTimeMs = dur;
        this.replayPlaying = false;
        this.renderReplayFrame(rawDt, true);
      } else {
        this.renderReplayFrame(rawDt, false);
      }
    } else if (this.replayFreeCamera) {
      this.renderReplayFrame(rawDt, false);
    }

    this.replayRafId = window.requestAnimationFrame(this.replayLoop);
  };

  public destroy(): void {
    this.running = false;
    this.recorder.stop('manual');
    this.exitReplayMode();
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    if (this.burpCloseTimer !== null) {
      window.clearTimeout(this.burpCloseTimer);
      this.burpCloseTimer = null;
    }
    if (this.nextListTimer !== null) {
      window.clearTimeout(this.nextListTimer);
      this.nextListTimer = null;
    }
    this.map.map.off('idle', this.handleMapIdle);
    window.removeEventListener('resize', this.handleResize);
    window.visualViewport?.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleWindowBlur);
    window.removeEventListener('focus', this.handleWindowFocus);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.mapContainer.removeEventListener('pointerdown', this.handlePointerDown);
    this.mapContainer.removeEventListener('pointermove', this.handlePointerMove);
    this.mapContainer.removeEventListener('pointerup', this.handlePointerUp);
    this.mapContainer.removeEventListener('pointercancel', this.handlePointerUp);
    this.mapContainer.removeEventListener('lostpointercapture', this.handlePointerUp);
    this.mapContainer.removeEventListener('contextmenu', this.handleContextMenu);
    this.mp.disconnect();
  }
}

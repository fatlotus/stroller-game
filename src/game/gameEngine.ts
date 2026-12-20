import {
  BROOKLYN_BOUNDS,
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LNG,
  NEIGHBORHOOD_BY_ID,
  VENUES,
  VENUE_BY_ID,
  distanceMeters,
  getNearestNeighborhood,
} from '../../shared/brooklynData';
import { GEAR_BY_ID } from '../../shared/gear';
import type {
  FeedEvent,
  GearId,
  HotspotState,
  LeaderboardEntry,
  NeighborhoodId,
  RemotePlayer,
  Venue,
  VenueAction,
  VenueCategory,
  WakePhase,
} from '../../shared/types';
import { SoundEngine } from '../audio/soundEngine';
import { Brooklyn3DLayer } from '../map/brooklyn3DLayer';
import { BrooklynMap, type CameraMode, type GroundMode, type LookAngle } from '../map/brooklynMap';
import { getWaterfrontSubZone } from '../map/brooklynWaterfront';
import { MultiplayerClient } from '../network/multiplayerClient';
import { BuildingStore } from './buildingStore';
import { ElevationField } from './elevationField';
import { EntityRenderer, type AmbientNpc } from './entityRenderer';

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
  speedMph: number;
  onlineCount: number;
  wsConnected: boolean;
  hotSpot: HotspotState;
  hotSpotVenueIds: string[];
  hotSpotDistMeters: number;
  hotSpotArrowDeg: number;
  elevationM: number;
  onPromenade: boolean;
  nearestVenue: Venue | null;
  burpReadyTimer: number;
  meltdownTimer: number | null;
  show3D: boolean;
  cameraMode: CameraMode;
  lookAngle: LookAngle;
  groundMode: GroundMode;
  feedCooldownSec: number;
  burpCooldownSec: number;
  venueCooldownSec: number;
  muted: boolean;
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
  onBanner: (title: string, subtitle: string, kind: 'nap' | 'meltdown') => void;
  onOpenVenue: (venue: Venue) => void;
  onCloseModals: () => void;
  onLeaderboard: (entries: LeaderboardEntry[]) => void;
}

const VENUE_TRIGGER_METERS = 52;
const HOTSPOT_DURATION_MS = 120_000;
const ALL_NEIGHBORHOODS: NeighborhoodId[] = ['brooklyn-heights', 'park-slope', 'williamsburg'];
const SOCIAL_COOLDOWN_MS = 45_000;
const CARE_COOLDOWN_MS = 15_000;
const CARE_MINIGAME_COOLDOWN_MS = 20_000;
const NPC_COLORS = ['#c48a5a', '#5d8a66', '#d95d39', '#d6c3a5', '#7b8fa1', '#a66d5e'];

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

  private rafId: number | null = null;
  private lastTs = 0;
  private avgFrameMs = 16.7;
  private lastHudPush = 0;
  private running = false;
  private idleRegroundCount = 0;
  private lastIdleRegroundAt = 0;
  private pendingTeleportAnchor: { lng: number; lat: number; setAt: number } | null = null;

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
  private combo = 1.0;
  private comboTimer = 0;
  private lastVenueCategory: VenueCategory | null = null;
  private statusText = 'Cruising';
  private inVenueId: string | null = null;

  // Baby & Care loop
  private angryLevel = 0.0; // 0.0 .. 4.0
  private lastReportedStar = 0;
  private energy = 100;
  private wakePhase: WakePhase = 'fresh';
  private wakeElapsed = 0;
  private fedInWindow = false;
  private burpReadyTimer = 0;
  private napTimer = 0;
  private meltdownCountdown: number | null = null;

  // Mini-games
  private activeMinigame: 'none' | 'feed' | 'burp' = 'none';
  private feedHolding = false;
  private feedCursor = 0.12;
  private feedProgress = 0;
  private feedZoneStart = 0.34;
  private feedZoneWidth = 0.28;

  private static readonly BURP_ZONE_MIN = 0.31;
  private static readonly BURP_ZONE_MAX = 0.69;
  private static readonly BURP_MAX_TRIES = 5;

  private burpCursor = 0.14;
  private burpDir = 1;
  private burpAttempts: Array<'pending' | 'hit' | 'miss'> = ['pending', 'pending', 'pending'];
  private burpTriesUsed = 0;
  private burpMisses = 0;
  private burpHits = 0;
  private burpFinished = false;
  private burpCloseTimer: number | null = null;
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
  private remoteArr: RemotePlayer[] = [];
  private npcSimFrame = 0;

  // Input state
  private keys = new Set<string>();
  private touchDirs = new Set<string>();

  constructor(
    mapContainer: HTMLElement,
    gameCanvas: HTMLCanvasElement,
    radarCanvas: HTMLCanvasElement,
    initialNeighborhood: NeighborhoodId,
    private readonly ui: GameUiCallbacks,
  ) {
    this.neighborhood = initialNeighborhood;
    const hood = NEIGHBORHOOD_BY_ID[initialNeighborhood];
    this.lng = hood.lng;
    this.lat = hood.lat;
    this.heading = (hood.bearing * Math.PI) / 180;

    this.buildingStore = new BuildingStore((tileKey, buildings) => {
      this.layer3D.buildTile(tileKey, buildings);
      const radius = this.getGearRadius();
      if (
        this.pendingTeleportAnchor !== null &&
        performance.now() - this.pendingTeleportAnchor.setAt < 10_000
      ) {
        if (this.buildingStore.getClearanceMeters(this.lng, this.lat, radius + 1.5) < radius + 1.0) {
          const spawn = this.buildingStore.findOpenStreetSpawn(
            this.pendingTeleportAnchor.lng,
            this.pendingTeleportAnchor.lat,
            radius,
          );
          this.lng = spawn.lng;
          this.lat = spawn.lat;
          if (spawn.heading !== null) {
            this.heading = spawn.heading;
          }
          if (this.map.isFlying()) {
            this.map.retargetFly(
              this.neighborhood,
              this.lng,
              this.lat,
              (this.heading * 180) / Math.PI,
            );
          }
        }
      } else {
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
    this.map = new BrooklynMap(mapContainer, initialNeighborhood, this.layer3D);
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
        this.ui.onToast(`2x HOT SPOT moved to ${venueName}!`, 'gold');
        this.sound.venueChime();
      },
      onLeaderboard: (leaderboard) => {
        this.leaderboard = leaderboard;
        this.ui.onLeaderboard(leaderboard);
      },
      onPlaydateBonus: (partnerName, _venueId, bonus) => {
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
    return 1.55;
  }

  public start(name: string, neighborhood: NeighborhoodId, gearId: GearId): void {
    this.sound.unlock();
    this.playerName = name.trim() || 'Brooklyn_Parent';
    this.gearId = gearId;
    this.neighborhood = neighborhood;

    const hood = NEIGHBORHOOD_BY_ID[neighborhood];
    const nearVenue = VENUES.find((v) => v.neighborhood === neighborhood);
    const anchorLng = nearVenue ? nearVenue.lng : hood.lng;
    const anchorLat = nearVenue ? nearVenue.lat : hood.lat;
    this.teleportToStreetNear(neighborhood, anchorLng, anchorLat);

    this.running = true;
    (window as unknown as { __gtsPerf?: () => unknown }).__gtsPerf = () => ({
      ...this.layer3D.getPerfStats(),
      frameMs: Math.round(this.avgFrameMs * 10) / 10,
      fps: Math.round(1000 / Math.max(1, this.avgFrameMs)),
    });
    this.lastTs = performance.now();
    this.mp.connect(this.playerName, this.gearId, this.neighborhood, this.lng, this.lat, this.heading);
    this.sound.venueChime();
    this.ui.onToast(`Rolled out in ${hood.name} on ${GEAR_BY_ID[gearId].shortName}!`, 'gold');

    this.loop(this.lastTs);
  }

  public setModalOpen(open: boolean): void {
    this.modalOpen = open;
    if (!open) {
      this.inVenueId = null;
    }
  }

  public setTouchDir(dir: string, active: boolean): void {
    if (active) this.touchDirs.add(dir);
    else this.touchDirs.delete(dir);
  }

  public setFeedHold(holding: boolean): void {
    this.feedHolding = holding;
  }

  public setGear(gearId: GearId): void {
    this.gearId = gearId;
    const gear = GEAR_BY_ID[gearId];
    this.statusText = `Rolling ${gear.shortName}`;
    this.sound.tick();
    this.ui.onToast(`Equipped ${gear.name}!`, 'gold');
    this.mp.sendActionEvent('social', `${this.playerName} upgraded to the ${gear.name}`);
  }

  private teleportToStreetNear(
    neighborhood: NeighborhoodId,
    anchorLng: number,
    anchorLat: number,
    onArrive?: () => void,
  ): void {
    this.neighborhood = neighborhood;
    const hood = NEIGHBORHOOD_BY_ID[neighborhood];
    const spawn = this.buildingStore.findOpenStreetSpawn(
      anchorLng,
      anchorLat,
      this.getGearRadius(),
    );
    this.lng = spawn.lng;
    this.lat = spawn.lat;
    this.speed = 0;
    this.heading = spawn.heading ?? (hood.bearing * Math.PI) / 180;
    this.pendingTeleportAnchor = {
      lng: anchorLng,
      lat: anchorLat,
      setAt: performance.now(),
    };
    this.buildingStore.loadStaticZone(neighborhood);
    this.buildingStore.ensureLoadedAround(this.lng, this.lat);
    this.idleRegroundCount = 0;
    this.spawnNpcsAround(this.lng, this.lat);
    this.map.flyToNeighborhood(
      neighborhood,
      this.lng,
      this.lat,
      onArrive,
      (this.heading * 180) / Math.PI,
    );
  }

  public flyToNeighborhood(id: NeighborhoodId): void {
    this.sound.unlock();
    this.sound.tick();
    const hood = NEIGHBORHOOD_BY_ID[id];
    const nearVenue = VENUES.find((v) => v.neighborhood === id);
    const anchorLng = nearVenue ? nearVenue.lng : hood.lng;
    const anchorLat = nearVenue ? nearVenue.lat : hood.lat;
    this.teleportToStreetNear(id, anchorLng, anchorLat, () => {
      this.ui.onToast(`Arrived in ${hood.name}`, 'neutral');
    });
  }

  public flyToHotSpot(): void {
    const venue = VENUE_BY_ID[this.getActiveHotSpot().venueId];
    if (!venue) return;
    this.sound.tick();
    this.teleportToStreetNear(venue.neighborhood, venue.lng, venue.lat, () => {
      this.ui.onToast(`Heading to Hot Spot: ${venue.name}!`, 'gold');
    });
  }

  public toggle3D(): boolean {
    const on = this.map.toggle3DBuildings();
    this.sound.tick();
    this.ui.onToast(on ? 'Detailed 3D Brooklyn Buildings ON' : 'Pure Satellite Photography ON', 'neutral');
    return on;
  }

  public toggleLookAngle(): LookAngle {
    const angle = this.map.toggleLookAngle();
    this.sound.tick();
    this.ui.onToast(
      angle === 'forward' ? 'Looking Ahead (Street View)' : 'Looking Down (Sidewalk View)',
      'neutral',
    );
    return angle;
  }

  public toggleGroundStyle(): GroundMode {
    const mode = this.map.toggleGroundStyle();
    this.sound.tick();
    this.ui.onToast(
      mode === 'stylized' ? 'Stylized 3D Brooklyn World ON' : 'Esri Satellite Ground ON',
      'neutral',
    );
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

  public toggleCam(): CameraMode {
    const mode = this.map.cycleCameraMode();
    this.sound.tick();
    const label =
      mode === 'third-person'
        ? 'Third-Person Street View'
        : mode === 'chase'
          ? 'GTA Chase Camera'
          : 'Overhead Map View';
    this.ui.onToast(label, 'neutral');
    return mode;
  }

  public toggleMute(): boolean {
    return this.sound.toggleMute();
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

  public openNearestVenue(): void {
    if (!this.nearestVenue || this.activeMinigame !== 'none') return;
    this.inVenueId = this.nearestVenue.id;
    this.statusText = `At ${this.nearestVenue.name}`;
    this.speed = 0;
    this.sound.venueChime();
    this.ui.onOpenVenue(this.nearestVenue);
    this.mp.sendState(this.buildStatePayload(), false);
  }

  public executeVenueAction(venue: Venue, action: VenueAction): { ok: boolean; reason?: string } {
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
    this.lastVenueCategory = venue.category;
    this.comboTimer = 45;

    const rawPts = action.socialPoints * gear.socialBonus * this.combo * (isHotSpot ? 2 : 1);
    const earned = Math.round(rawPts);
    this.addScore(earned);
    this.venuesVisited += 1;

    this.energy = Math.max(0, Math.min(100, this.energy + action.energyDelta));
    this.adjustAngry(action.angryDelta * (action.angryDelta > 0 ? gear.calmFactor : 1));

    const cdMs = action.isCare ? CARE_COOLDOWN_MS : SOCIAL_COOLDOWN_MS;
    this.actionCooldowns.set(`${venue.id}:${action.id}`, Date.now() + cdMs);

    this.sound.venueChime();
    const tagParts = [`+${earned} pts`];
    if (isHotSpot) tagParts.push('2× HOT SPOT');
    if (action.energyDelta > 0) tagParts.push(`+${action.energyDelta} Espresso`);
    if (action.angryDelta < 0) tagParts.push('Baby Soothed');

    this.ui.onToast(`${action.label} — ${tagParts.join(' · ')}`, action.isCare ? 'sage' : 'gold');
    this.mp.sendActionEvent(
      action.isCare ? 'care' : 'social',
      `${this.playerName}: ${action.label} at ${venue.name} (+${earned})`,
      venue.id,
    );

    this.submitScoreSnapshot();
    return { ok: true };
  }

  public startFeedMinigame(): void {
    if (this.modalOpen || this.activeMinigame === 'feed') return;
    const cdSec = this.getFeedCooldownRemainingSec();
    if (cdSec > 0) {
      this.sound.tick();
      this.ui.onToast(`Feeding on cooldown (${formatMmSs(cdSec)}) — keep strolling!`, 'neutral');
      return;
    }
    this.sound.unlock();
    this.activeMinigame = 'feed';
    this.feedCursor = 0.14;
    this.feedProgress = 0;
    this.feedHolding = false;
    this.feedZoneStart = 0.34;
    this.feedZoneWidth = 0.28;
    this.speed = 0;
    this.statusText = 'Feeding baby';
    this.sound.tick();
  }

  public startBurpMinigame(): void {
    if (this.modalOpen || this.activeMinigame === 'burp') return;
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
    this.feedCooldownUntil = Date.now() + CARE_MINIGAME_COOLDOWN_MS;
    const isHungry = this.wakePhase === 'hungry' || this.wakePhase === 'witching';
    const pts = Math.round((isHungry ? 280 : 140) * GEAR_BY_ID[this.gearId].socialBonus);
    this.addScore(pts);
    this.adjustAngry(-0.95);
    this.fedInWindow = true;
    this.burpReadyTimer = 18;
    this.statusText = 'Baby fed!';
    this.sound.feedCoo();
    this.ui.onToast(`FED! +${pts} pts — Hit [B] to Burp!`, 'gold');
    this.mp.sendActionEvent('care', `${this.playerName} fed baby mid-stroll (+${pts})`);
    this.submitScoreSnapshot();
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
      this.ui.onToast(`Burp missed (${hits}/3). Try again!`, 'danger');
      this.adjustAngry(0.25);
    }
    this.burpReadyTimer = 0;
  }

  private triggerGoldenNap(): void {
    this.fedInWindow = false;
    this.wakePhase = 'nap';
    this.napTimer = 16;
    this.wakeElapsed = 0;
    this.angryLevel = 0;
    this.lastReportedStar = 0;
    this.meltdownCountdown = null;
    this.addScore(400);
    this.sound.napAchieved();
    this.ui.onBanner('NAP ACHIEVED', '+400 GOLDEN WAKE WINDOW BONUS', 'nap');
    this.mp.sendActionEvent('care', `${this.playerName} achieved GOLDEN NAP (+400)!`);
  }

  private triggerMeltdown(): void {
    this.sound.meltdownBoom();
    this.ui.onBanner('MELTDOWN', 'RESPAWNING AT BROWNSTONE STOOP', 'meltdown');
    this.mp.sendActionEvent('meltdown', `${this.playerName} hit 4★ BABY MELTDOWN!`);

    this.combo = 1.0;
    this.comboTimer = 0;
    this.angryLevel = 0.2;
    this.lastReportedStar = 0;
    this.meltdownCountdown = null;
    this.wakePhase = 'fresh';
    this.wakeElapsed = 0;
    this.fedInWindow = false;
    this.burpReadyTimer = 0;
    this.speed = 0;

    const hood = NEIGHBORHOOD_BY_ID[this.neighborhood];
    const spawn = this.buildingStore.findOpenStreetSpawn(hood.lng, hood.lat, this.getGearRadius());
    this.lng = spawn.lng;
    this.lat = spawn.lat;
    this.heading = spawn.heading ?? (hood.bearing * Math.PI) / 180;
    this.pendingTeleportAnchor = {
      lng: hood.lng,
      lat: hood.lat,
      setAt: performance.now(),
    };
    this.map.flyToNeighborhood(
      this.neighborhood,
      this.lng,
      this.lat,
      undefined,
      (this.heading * 180) / Math.PI,
    );
    this.submitScoreSnapshot();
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
    });
  }

  private buildStatePayload() {
    return {
      lng: this.lng,
      lat: this.lat,
      heading: this.heading,
      speed: this.speed,
      score: this.score,
      angryStars: Math.floor(this.angryLevel),
      gearId: this.gearId,
      statusText: this.statusText,
      inVenueId: this.inVenueId,
      neighborhood: this.neighborhood,
    };
  }

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
  }

  private handleResize = (): void => {
    this.map.resize();
    this.renderer.resize();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (!this.running) return;

    const code = e.code;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault();
    }

    this.keys.add(code);

    if (code === 'Space') {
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

    if (code === 'KeyE' && !this.modalOpen) this.openNearestVenue();
    else if (code === 'KeyF' && !this.modalOpen) this.startFeedMinigame();
    else if (code === 'KeyB' && !this.modalOpen) this.startBurpMinigame();
    else if (code === 'KeyV') this.toggleGroundStyle();
    else if (code === 'KeyQ') this.toggleLookAngle();
    else if (code === 'KeyC') this.toggleCam();
    else if (code === 'Digit1') this.flyToNeighborhood('brooklyn-heights');
    else if (code === 'Digit2') this.flyToNeighborhood('park-slope');
    else if (code === 'Digit3') this.flyToNeighborhood('williamsburg');
    else if (code === 'Escape') {
      if (this.activeMinigame !== 'none') this.cancelMinigame();
      this.ui.onCloseModals();
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    if (e.code === 'Space' && this.activeMinigame === 'feed') {
      this.feedHolding = false;
    }
  };

  private loop = (ts: number): void => {
    if (!this.running) return;
    const rawDelta = ts - this.lastTs;
    if (rawDelta > 0) {
      const clampedMs = Math.min(2000, rawDelta);
      this.avgFrameMs = this.avgFrameMs * 0.9 + clampedMs * 0.1;
    }
    const dt = Math.min(0.05, Math.max(0.001, rawDelta / 1000));
    this.lastTs = ts;

    this.updatePhysics(dt);
    this.updateWakeLoop(dt);
    this.updateMinigames(dt);
    this.updateNpcs(dt);
    this.interpolateRemotes(dt);
    this.findNearestVenue();

    this.map.followPlayer(this.lng, this.lat, this.heading, dt, this.buildingStore);
    this.buildingStore.ensureLoadedAround(this.lng, this.lat);

    const boosting =
      (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) &&
      this.energy > 4 &&
      Math.abs(this.speed) > 2;

    this.currentGroundY = this.elevationField.getPlayerGroundY(this.lng, this.lat);
    const activeHotSpot = this.getActiveHotSpot();
    this.hotSpotIdSet.clear();
    for (let i = 0; i < ALL_NEIGHBORHOODS.length; i++) {
      this.hotSpotIdSet.add(this.hotspots[ALL_NEIGHBORHOODS[i]].venueId);
    }

    this.remoteArr.length = 0;
    for (const rp of this.remotes.values()) {
      this.remoteArr.push(rp);
    }
    this.layer3D.syncFrame(
      dt,
      {
        lng: this.lng,
        lat: this.lat,
        heading: this.heading,
        speed: this.speed,
        gearId: this.gearId,
        groundY: this.currentGroundY,
        pitchRad: this.currentPitchRad,
      },
      this.remoteArr,
      this.npcs,
      this.hotSpotIdSet,
      this.map.getCameraLocalPos(this.currentGroundY),
      this.map.cameraMode === 'third-person',
      this.map.cameraMode,
    );

    this.renderer.render(
      dt,
      this.map,
      {
        lng: this.lng,
        lat: this.lat,
        heading: this.heading,
        speed: this.speed,
        gearId: this.gearId,
        name: this.playerName,
        angryLevel: this.angryLevel,
        boosting,
        wakePhase: this.wakePhase,
        hotSpotVenueId: activeHotSpot.venueId,
        hotSpotVenueIds: this.hotSpotIdSet,
        nearestVenueId: this.nearestVenue?.id ?? null,
        inVenueId: this.inVenueId,
      },
      this.remoteArr,
      this.buildingStore,
    );

    this.mp.sendState(this.buildStatePayload(), Math.abs(this.speed) > 0.5);

    if (this.activeMinigame !== 'none' || ts - this.lastHudPush >= 90) {
      this.lastHudPush = ts;
      this.pushHud();
    }

    this.rafId = window.requestAnimationFrame(this.loop);
  };

  private updatePhysics(dt: number): void {
    const slope = this.elevationField.getForwardSlope(this.lng, this.lat, this.heading);
    const pitchLerp = Math.min(1, dt * 8);
    this.currentPitchRad += (slope.pitchRad - this.currentPitchRad) * pitchLerp;

    if (this.modalOpen || this.activeMinigame !== 'none' || this.map.isFlying()) {
      this.speed *= Math.max(0, 1 - dt * 6);
      return;
    }

    const gear = GEAR_BY_ID[this.gearId];
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchDirs.has('up');
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchDirs.has('down');
    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchDirs.has('left');
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchDirs.has('right');
    const shift = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchDirs.has('boost');

    if (up || down || left || right) {
      this.pendingTeleportAnchor = null;
    }

    const boosting = shift && this.energy > 3 && up;
    if (boosting) {
      this.energy = Math.max(0, this.energy - dt * 22);
    } else {
      this.energy = Math.min(100, this.energy + dt * 2.4);
    }

    // Street-level tuned speed scale so third-person cruising feels natural & controllable
    const angryDampen = this.angryLevel >= 3 ? 0.8 : 1.0;
    const streetScale = 0.68;
    const gradeFactor = Math.max(0.68, Math.min(1.22, 1 - slope.grade * 1.4));
    const baseMaxSpd = gear.maxSpeed * streetScale * (boosting ? 1.48 : 1.0) * angryDampen;
    const maxSpd = baseMaxSpd * gradeFactor;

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
      const col = this.buildingStore.resolveCollision(nextLng, nextLat, this.getGearRadius());
      this.lng = col.lng;
      this.lat = col.lat;

      if (col.collided) {
        const dotIntoWall = vxEast * col.normalX + vzSouth * col.normalZ;
        if (dotIntoWall < 0) {
          const slideX = vxEast - dotIntoWall * col.normalX;
          const slideZ = vzSouth - dotIntoWall * col.normalZ;
          const slideSpeed = Math.hypot(slideX, slideZ);
          const impactSpeed = -dotIntoWall;

          // Keep gliding along the wall tangent instead of dead-stopping
          this.speed = Math.sign(this.speed) * Math.min(Math.abs(this.speed) * 0.85, slideSpeed * 0.9);

          const now = performance.now();
          if (impactSpeed > 7.5 && now - this.lastWallToastAt > 2400) {
            this.lastWallToastAt = now;
            this.sound.bump();
            const wallAngry = Math.max(0.05, (1.1 - gear.suspension) * 0.25);
            this.adjustAngry(wallAngry);
            this.ui.onToast('Watch the brownstone!', 'danger');
          }
        }
      }

      this.neighborhood = getNearestNeighborhood(this.lng, this.lat);
      this.statusText = boosting ? 'Espresso Boost!' : `Rolling ${gear.shortName}`;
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

    if (this.wakePhase === 'nap') {
      this.napTimer -= dt;
      if (this.napTimer <= 0) {
        this.wakePhase = 'fresh';
        this.wakeElapsed = 0;
        this.ui.onToast('Baby woke up! Fresh wake window started.', 'neutral');
      }
      return;
    }

    if (this.activeMinigame === 'none' && !this.modalOpen) {
      this.wakeElapsed += dt;
    }

    if (this.wakeElapsed < 22) {
      this.wakePhase = 'fresh';
      // Smooth strolling slightly calms baby
      if (Math.abs(this.speed) > 4 && Math.abs(this.speed) < 20) {
        this.adjustAngry(-dt * 0.03 * (2 - gear.calmFactor));
      }
    } else if (this.wakeElapsed < 58) {
      this.wakePhase = 'hungry';
      this.adjustAngry(dt * 0.036 * gear.calmFactor);
    } else {
      this.wakePhase = 'witching';
      this.adjustAngry(dt * 0.088 * gear.calmFactor);
    }

    if (this.meltdownCountdown !== null) {
      this.meltdownCountdown -= dt;
      if (this.meltdownCountdown <= 0) {
        this.triggerMeltdown();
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
    const frameMod = this.npcSimFrame & 3;
    const farDistSq = 150 * 150;
    const wrapDistSq = 220 * 220;
    const bumpDistSq = 4.5 * 4.5;

    for (let i = 0; i < this.npcs.length; i++) {
      const npc = this.npcs[i];
      const dx = (npc.lng - this.lng) * METERS_PER_DEG_LNG;
      const dy = (npc.lat - this.lat) * METERS_PER_DEG_LAT;
      const distSq = dx * dx + dy * dy;

      let stepDt = dt;
      if (distSq > farDistSq) {
        if ((npc.id & 3) !== frameMod) continue;
        stepDt = dt * 4;
      }

      const nextLng = npc.lng + (Math.sin(npc.heading) * npc.speed * stepDt) / METERS_PER_DEG_LNG;
      const nextLat = npc.lat + (Math.cos(npc.heading) * npc.speed * stepDt) / METERS_PER_DEG_LAT;
      const col = this.buildingStore.resolveCollision(nextLng, nextLat, 0.9);
      npc.lng = col.lng;
      npc.lat = col.lat;
      if (col.collided) {
        npc.heading += (npc.id % 2 === 0 ? 1 : -1) * (Math.PI * 0.52);
      } else if (Math.random() < stepDt * 0.16) {
        npc.heading += (Math.random() - 0.5) * 0.55;
      }

      // Wrap far NPCs back around player
      const ndx = (npc.lng - this.lng) * METERS_PER_DEG_LNG;
      const ndy = (npc.lat - this.lat) * METERS_PER_DEG_LAT;
      const nextDistSq = ndx * ndx + ndy * ndy;
      if (nextDistSq > wrapDistSq) {
        const angle = Math.random() * Math.PI * 2;
        const wrapDist = 140 + Math.random() * 25;
        const safe = this.buildingStore.findSafeStreetPoint(
          this.lng + (Math.cos(angle) * wrapDist) / METERS_PER_DEG_LNG,
          this.lat + (Math.sin(angle) * wrapDist) / METERS_PER_DEG_LAT,
          1.2,
        );
        npc.lng = safe.lng;
        npc.lat = safe.lat;
        npc.heading = Math.random() * Math.PI * 2;
      }

      // Slight jostle if local stroller bumps fast into an NPC
      if (nextDistSq < bumpDistSq && Math.abs(this.speed) > 6.5 && now - this.lastBumpAt > 1800) {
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
    const elevationM = Math.round(this.currentGroundY);
    const onPromenade = this.elevationField.isOnPromenadeDeck(this.lng, this.lat);
    const wfZone =
      this.neighborhood === 'brooklyn-heights'
        ? getWaterfrontSubZone(this.lng, this.lat)
        : null;
    const subZone = wfZone?.label ?? null;
    const onPierLabel = wfZone?.onPier ? wfZone.label : null;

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
      speedMph: Math.round(Math.abs(this.speed) * 0.72),
      onlineCount: this.remotes.size + 1,
      wsConnected: this.wsConnected,
      hotSpot: activeHotSpot,
      hotSpotVenueIds,
      hotSpotDistMeters,
      hotSpotArrowDeg,
      elevationM,
      onPromenade,
      nearestVenue: this.nearestVenue,
      burpReadyTimer: this.burpReadyTimer,
      meltdownTimer: this.meltdownCountdown,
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

  public destroy(): void {
    this.running = false;
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    if (this.burpCloseTimer !== null) {
      window.clearTimeout(this.burpCloseTimer);
      this.burpCloseTimer = null;
    }
    this.map.map.off('idle', this.handleMapIdle);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.mp.disconnect();
  }
}

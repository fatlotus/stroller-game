export type NeighborhoodId = 'brooklyn-heights' | 'park-slope' | 'williamsburg' | 'fort-greene';

export type VenueCategory =
  | 'cafe'
  | 'library'
  | 'gallery'
  | 'restaurant'
  | 'playground'
  | 'grocery'
  | 'post_office'
  | 'barber'
  | 'pharmacy'
  | 'cleaners'
  | 'gym';

export type GearId =
  | 'uppababy'
  | 'bugaboo'
  | 'doona'
  | 'thule'
  | 'artipoppe'
  | 'wonderfold';

export type BuildingStyle =
  | 'brownstone'
  | 'limestone'
  | 'federal_brick'
  | 'clapboard'
  | 'prewar_apt'
  | 'industrial'
  | 'civic'
  | 'modern'
  | 'glass_tower'
  | 'white_precast'
  | 'loft_brick'
  | 'concrete_loft';

export type RoofShape = 'flat' | 'gabled' | 'mansard' | 'setback' | 'spire';

export interface BuildingRecord {
  id: string;
  height: number; // meters
  groundElev?: number; // surveyed ground elevation in meters
  year: number;
  floors: number; // exact real PLUTO numfloors (or height / 3.4 fallback)
  style: BuildingStyle;
  roofShape: RoofShape;
  storefront: boolean; // real PLUTO commercial ground floor
  name: string | null;
  rings: number[][][]; // [outerRing, ...holes] of [lng, lat]
}

export type BakedTreeTuple = [number, number, number, number]; // [lng, lat, scale, colorIdx]

export type WakePhase = 'fresh' | 'hungry' | 'witching' | 'nap';

export type DiaperStatus = 'clean' | 'needed' | 'urgent';

export type GameOverReason = 'meltdown' | 'diaper';

export interface NeighborhoodSpawnPoint {
  id: string;
  label: string;
  lng: number;
  lat: number;
  bearing: number;
}

export interface NeighborhoodDef {
  id: NeighborhoodId;
  name: string;
  shortName: string;
  tagline: string;
  lng: number;
  lat: number;
  bearing: number;
  pitch: number;
  zoom: number;
  accent: string;
  hotkey: string;
  spawnPoints: NeighborhoodSpawnPoint[];
}

export type GearType = 'stroller' | 'jogger' | 'carrier' | 'wagon';

export interface GearModel {
  id: GearId;
  name: string;
  shortName: string;
  tagline: string;
  type: GearType;
  modeLabel: string;
  perkSummary: string;
  tradeoffSummary: string;
  msrp: string;
  neighborhoodTag: string;
  image: string;
  accentColor: string;
  primaryColor: string;
  secondaryColor: string;
  maxSpeed: number; // scaled m/s for arcade traversal across Brooklyn
  accel: number;
  turnRate: number; // rad/s
  suspension: number; // 0.5 - 1.0 (higher absorbs bumps better)
  calmFactor: number; // multiplier on angry baby gain (lower = calmer)
  socialBonus: number; // multiplier on venue social points
  canClimbStairs: boolean; // harness/carrier can climb bluff stairs & breeze up walk-ups
  jogCoffeeDrain: number; // espresso/sec drained while cruising forward (jogger)
  cafeEnergyBonus: number; // multiplier on positive energy restored at venues
  wakeDecayMult: number; // multiplier on wake window speed (lower = calmer longer)
  hillDragMult: number; // multiplier on uphill slope slowdown
  crowdSlip: boolean; // slips past sidewalk pedestrians without bump penalty
  speedStat: number; // 1-100 display bar
  comfortStat: number; // 1-100 display bar
  bougieStat: number; // 1-100 display bar
}

export interface VenueAction {
  id: string;
  label: string;
  subtitle: string;
  socialPoints: number;
  energyDelta: number; // caffeine delta
  angryDelta: number; // positive adds fussiness, negative calms baby
  maxStarsAllowed: number; // 0..4
  durationSec: number;
  isCare?: boolean;
  isDiaperChange?: boolean;
}

export interface Venue {
  id: string;
  name: string;
  category: VenueCategory;
  neighborhood: NeighborhoodId;
  address: string;
  lng: number;
  lat: number;
  vibe: string;
  image: string;
  hasStairs?: boolean; // classic Brooklyn walk-up stoop or stair entry
  hasChangingTable?: boolean; // real-life venue with restroom changing table
  actions: VenueAction[];
}

export interface ErrandItem {
  id: string;
  taskLabel: string;
  venueId: string;
  venueName: string;
  neighborhood: NeighborhoodId;
  category: VenueCategory;
  rewardPts: number;
  completed: boolean;
}

export interface ErrandListState {
  listNumber: number;
  listTitle: string;
  neighborhood: NeighborhoodId;
  items: ErrandItem[];
  trackedItemId: string | null;
  completionBonusPts: number;
  completedCount: number;
  totalCount: number;
  listsCleared: number;
  totalErrandsDone: number;
  nextListPending: boolean;
}

export interface RemotePlayer {
  id: string;
  name: string;
  gearId: GearId;
  lng: number;
  lat: number;
  heading: number;
  speed: number;
  score: number;
  angryStars: number;
  statusText: string;
  inVenueId: string | null;
  neighborhood: NeighborhoodId;
  lastSeen: number;
}

export type FeedEventKind =
  | 'social'
  | 'care'
  | 'meltdown'
  | 'hotspot'
  | 'join'
  | 'playdate'
  | 'errand';

export interface FeedEvent {
  id: string;
  text: string;
  kind: FeedEventKind;
  timestamp: number;
}

export interface LeaderboardEntry {
  name: string;
  score: number;
  gearId: GearId;
  neighborhood: NeighborhoodId;
  venuesVisited: number;
  burpsLanded: number;
  errandsDone?: number;
  updatedAt: number;
}

export interface HotspotState {
  venueId: string;
  expiresAt: number;
}

export interface PlayerStatePayload {
  lng: number;
  lat: number;
  heading: number;
  speed: number;
  score: number;
  angryStars: number;
  gearId: GearId;
  statusText: string;
  inVenueId: string | null;
  neighborhood: NeighborhoodId;
}

export type ClientMessage =
  | {
      type: 'join';
      name: string;
      gearId: GearId;
      neighborhood: NeighborhoodId;
      lng: number;
      lat: number;
      heading: number;
    }
  | ({
      type: 'state';
    } & PlayerStatePayload)
  | {
      type: 'action_event';
      kind: FeedEventKind;
      text: string;
      venueId?: string | null;
    }
  | {
      type: 'score_submit';
      entry: Omit<LeaderboardEntry, 'updatedAt'>;
    };

export type ServerMessage =
  | {
      type: 'welcome';
      playerId: string;
      players: RemotePlayer[];
      hotspot: HotspotState;
      hotspots?: Record<NeighborhoodId, HotspotState>;
      leaderboard: LeaderboardEntry[];
      feed: FeedEvent[];
    }
  | {
      type: 'snapshot';
      players: RemotePlayer[];
      serverTime: number;
    }
  | {
      type: 'event';
      event: FeedEvent;
    }
  | {
      type: 'hotspot';
      hotspot: HotspotState;
      hotspots?: Record<NeighborhoodId, HotspotState>;
      neighborhood?: NeighborhoodId;
      venueName: string;
    }
  | {
      type: 'leaderboard';
      leaderboard: LeaderboardEntry[];
    }
  | {
      type: 'playdate_bonus';
      partnerName: string;
      venueId: string;
      bonus: number;
    };

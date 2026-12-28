import { DurableObject } from 'cloudflare:workers';
import { VENUES, VENUE_BY_ID, distanceMeters } from '../../shared/brooklynData';
import type {
  ClientMessage,
  FeedEvent,
  GearId,
  HotspotState,
  LeaderboardEntry,
  NeighborhoodId,
  RemotePlayer,
  ServerMessage,
} from '../../shared/types';
import type { TelemetryStore } from './TelemetryStore';

export interface Env {
  BROOKLYN_ROOM: DurableObjectNamespace<BrooklynRoom>;
  TELEMETRY_STORE: DurableObjectNamespace<TelemetryStore>;
  ASSETS?: Fetcher;
}

interface SocketAttachment {
  playerId: string;
  name: string;
  gearId: GearId;
  neighborhood: NeighborhoodId;
  joinedAt: number;
}

const HOTSPOT_DURATION_MS = 120_000;
const NEIGHBORHOOD_IDS: NeighborhoodId[] = [
  'brooklyn-heights',
  'park-slope',
  'williamsburg',
  'fort-greene',
];
const PLAYER_STALE_MS = 25_000;
const MAX_FEED_ITEMS = 12;
const MAX_LEADERBOARD = 100;
const PLAYDATE_BONUS = 150;
const PLAYDATE_COOLDOWN_MS = 30_000;
const PLAYDATE_RADIUS_METERS = 70;

const DEFAULT_SEED_LEADERBOARD: LeaderboardEntry[] = [
  {
    name: 'Chloe_Heights',
    score: 2840,
    gearId: 'uppababy',
    neighborhood: 'brooklyn-heights',
    venuesVisited: 7,
    burpsLanded: 6,
    updatedAt: Date.now() - 1000 * 60 * 12,
  },
  {
    name: 'SlopeDad_Theo',
    score: 2390,
    gearId: 'bugaboo',
    neighborhood: 'park-slope',
    venuesVisited: 6,
    burpsLanded: 5,
    updatedAt: Date.now() - 1000 * 60 * 24,
  },
  {
    name: 'Maya_DeKalb',
    score: 2180,
    gearId: 'thule',
    neighborhood: 'fort-greene',
    venuesVisited: 6,
    burpsLanded: 5,
    updatedAt: Date.now() - 1000 * 60 * 31,
  },
  {
    name: 'Miso_Wythe',
    score: 1960,
    gearId: 'artipoppe',
    neighborhood: 'williamsburg',
    venuesVisited: 5,
    burpsLanded: 4,
    updatedAt: Date.now() - 1000 * 60 * 39,
  },
];

function sanitizeName(raw: string): string {
  const cleaned = raw.replace(/[^\w\s-]/g, '').trim().slice(0, 20);
  return cleaned || `Parent_${Math.floor(100 + Math.random() * 899)}`;
}

function makeEvent(kind: FeedEvent['kind'], text: string): FeedEvent {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    kind,
    text,
    timestamp: Date.now(),
  };
}

function createInitialHotspots(): Record<NeighborhoodId, HotspotState> {
  const pickFirst = (nid: NeighborhoodId): HotspotState => ({
    venueId: VENUES.find((v) => v.neighborhood === nid)?.id ?? VENUES[0].id,
    expiresAt: 0,
  });
  return {
    'brooklyn-heights': pickFirst('brooklyn-heights'),
    'park-slope': pickFirst('park-slope'),
    williamsburg: pickFirst('williamsburg'),
    'fort-greene': pickFirst('fort-greene'),
  };
}

export class BrooklynRoom extends DurableObject<Env> {
  private players = new Map<string, RemotePlayer>();
  private feed: FeedEvent[] = [];
  private hotspots: Record<NeighborhoodId, HotspotState> = createInitialHotspots();
  private hotspot: HotspotState = this.hotspots['brooklyn-heights'];
  private leaderboard: LeaderboardEntry[] = [];
  private initialized = false;
  private lastBroadcastAt = 0;
  private playdateCooldowns = new Map<string, number>();

  private areHotspotsValid(
    stored: Partial<Record<NeighborhoodId, HotspotState>> | undefined,
  ): stored is Record<NeighborhoodId, HotspotState> {
    if (!stored) return false;
    const now = Date.now();
    return NEIGHBORHOOD_IDS.every((nid) => {
      const entry = stored[nid];
      return Boolean(
        entry &&
          entry.expiresAt > now &&
          VENUE_BY_ID[entry.venueId]?.neighborhood === nid,
      );
    });
  }

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    const storedBoard = await this.ctx.storage.get<LeaderboardEntry[]>('leaderboard');
    this.leaderboard =
      storedBoard && storedBoard.length > 0 ? storedBoard : [...DEFAULT_SEED_LEADERBOARD];

    const storedHotspots = await this.ctx.storage.get<Record<NeighborhoodId, HotspotState>>('hotspots');
    if (this.areHotspotsValid(storedHotspots)) {
      this.hotspots = storedHotspots;
      this.hotspot = this.hotspots['brooklyn-heights'];
    } else {
      await this.rotateHotspots(false);
    }

    // Rehydrate active sockets after hibernation wakeup
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (att && !this.players.has(att.playerId)) {
        this.players.set(att.playerId, {
          id: att.playerId,
          name: att.name,
          gearId: att.gearId,
          lng: -73.9936,
          lat: 40.6958,
          heading: 0,
          speed: 0,
          score: 0,
          angryStars: 0,
          statusText: 'Cruising',
          inVenueId: null,
          neighborhood: att.neighborhood,
          lastSeen: Date.now(),
        });
      }
    }

    this.initialized = true;
    await this.scheduleAlarm();
  }

  private async scheduleAlarm(): Promise<void> {
    try {
      const next = Math.max(Date.now() + 5_000, this.hotspot.expiresAt);
      await this.ctx.storage.setAlarm(next);
    } catch {
      // Alarms may be disabled in constrained dev contexts; lazy check still rotates hotspots.
    }
  }

  private async rotateHotspots(broadcast = true): Promise<void> {
    const expiresAt = Date.now() + HOTSPOT_DURATION_MS;
    const nextHotspots = {} as Record<NeighborhoodId, HotspotState>;

    for (const nid of NEIGHBORHOOD_IDS) {
      const currentId = this.hotspots[nid]?.venueId;
      const pool = VENUES.filter((v) => v.neighborhood === nid && v.id !== currentId);
      const fallback = VENUES.filter((v) => v.neighborhood === nid);
      const candidates = pool.length > 0 ? pool : fallback;
      const pick = candidates[Math.floor(Math.random() * candidates.length)] ?? VENUES[0];
      nextHotspots[nid] = {
        venueId: pick.id,
        expiresAt,
      };
    }

    this.hotspots = nextHotspots;
    this.hotspot = this.hotspots['brooklyn-heights'];
    await this.ctx.storage.put('hotspots', this.hotspots);
    await this.ctx.storage.put('hotspot', this.hotspot);

    const evt = makeEvent('hotspot', '2x HOT SPOTS refreshed across Brooklyn!');
    this.pushFeed(evt);

    if (broadcast) {
      for (const ws of this.ctx.getWebSockets()) {
        const att = this.readAttachment(ws);
        const nid: NeighborhoodId =
          att?.neighborhood && this.hotspots[att.neighborhood]
            ? att.neighborhood
            : 'brooklyn-heights';
        const localHotspot = this.hotspots[nid];
        this.send(ws, {
          type: 'hotspot',
          hotspot: localHotspot,
          hotspots: this.hotspots,
          neighborhood: nid,
          venueName: VENUE_BY_ID[localHotspot.venueId]?.name ?? 'Brooklyn Hot Spot',
        });
      }
      this.broadcast({ type: 'event', event: evt });
      await this.scheduleAlarm();
    }
  }

  private readAttachment(ws: WebSocket): SocketAttachment | null {
    try {
      const data = ws.deserializeAttachment();
      if (data && typeof data === 'object' && 'playerId' in data) {
        return data as SocketAttachment;
      }
    } catch {
      return null;
    }
    return null;
  }

  private pushFeed(evt: FeedEvent): void {
    this.feed.unshift(evt);
    if (this.feed.length > MAX_FEED_ITEMS) {
      this.feed.length = MAX_FEED_ITEMS;
    }
  }

  private pruneStalePlayers(): void {
    const cutoff = Date.now() - PLAYER_STALE_MS;
    for (const [id, p] of this.players.entries()) {
      if (p.lastSeen < cutoff) {
        this.players.delete(id);
      }
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Socket closed between lookup and send
    }
  }

  private broadcast(msg: ServerMessage, excludePlayerId?: string): void {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (excludePlayerId && att?.playerId === excludePlayerId) continue;
      try {
        ws.send(payload);
      } catch {
        // Ignore dead sockets; webSocketClose/Error handles cleanup
      }
    }
  }

  private sendToPlayer(playerId: string, msg: ServerMessage): void {
    const payload = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      const att = this.readAttachment(ws);
      if (att?.playerId === playerId) {
        try {
          ws.send(payload);
        } catch {
          // Ignore
        }
      }
    }
  }

  private async upsertLeaderboard(entry: Omit<LeaderboardEntry, 'updatedAt'>): Promise<LeaderboardEntry[]> {
    const cleanName = sanitizeName(entry.name);
    const nextEntry: LeaderboardEntry = {
      name: cleanName,
      score: Math.max(0, Math.min(999_999, Math.round(entry.score))),
      gearId: entry.gearId,
      neighborhood: entry.neighborhood,
      venuesVisited: Math.max(0, Math.round(entry.venuesVisited || 0)),
      burpsLanded: Math.max(0, Math.round(entry.burpsLanded || 0)),
      errandsDone: Math.max(0, Math.round(entry.errandsDone || 0)),
      updatedAt: Date.now(),
    };

    const existingIdx = this.leaderboard.findIndex(
      (item) => item.name.toLowerCase() === cleanName.toLowerCase(),
    );
    if (existingIdx >= 0) {
      if (nextEntry.score >= this.leaderboard[existingIdx].score) {
        this.leaderboard[existingIdx] = nextEntry;
      } else {
        this.leaderboard[existingIdx] = {
          ...this.leaderboard[existingIdx],
          venuesVisited: Math.max(this.leaderboard[existingIdx].venuesVisited, nextEntry.venuesVisited),
          burpsLanded: Math.max(this.leaderboard[existingIdx].burpsLanded, nextEntry.burpsLanded),
          errandsDone: Math.max(this.leaderboard[existingIdx].errandsDone ?? 0, nextEntry.errandsDone ?? 0),
        };
      }
    } else {
      this.leaderboard.push(nextEntry);
    }

    this.leaderboard.sort((a, b) => b.score - a.score);
    this.leaderboard = this.leaderboard.slice(0, MAX_LEADERBOARD);
    await this.ctx.storage.put('leaderboard', this.leaderboard);
    return this.leaderboard;
  }

  async alarm(): Promise<void> {
    await this.ensureInitialized();
    if (Date.now() >= this.hotspot.expiresAt) {
      await this.rotateHotspots(true);
    } else {
      await this.scheduleAlarm();
    }
  }

  async fetch(request: Request): Promise<Response> {
    await this.ensureInitialized();
    if (Date.now() >= this.hotspot.expiresAt) {
      await this.rotateHotspots(true);
    }
    this.pruneStalePlayers();

    const url = new URL(request.url);

    if (request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);

      const playerId = crypto.randomUUID().slice(0, 8);
      const name = sanitizeName(url.searchParams.get('name') ?? 'BrooklynParent');
      const gearParam = (url.searchParams.get('gear') ?? 'uppababy') as GearId;
      const nbParam = (url.searchParams.get('neighborhood') ?? 'brooklyn-heights') as NeighborhoodId;

      const att: SocketAttachment = {
        playerId,
        name,
        gearId: gearParam,
        neighborhood: nbParam,
        joinedAt: Date.now(),
      };

      this.ctx.acceptWebSocket(server);
      server.serializeAttachment(att);

      const welcome: ServerMessage = {
        type: 'welcome',
        playerId,
        players: Array.from(this.players.values()),
        hotspot: this.hotspots[nbParam] ?? this.hotspots['brooklyn-heights'],
        hotspots: this.hotspots,
        leaderboard: this.leaderboard,
        feed: this.feed,
      };
      this.send(server, welcome);

      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/internal/stats') {
      return Response.json({
        playersOnline: this.players.size,
        hotSpotVenueId: this.hotspot.venueId,
        hotSpotExpiresAt: this.hotspot.expiresAt,
      });
    }

    if (url.pathname === '/internal/leaderboard') {
      return Response.json({ leaderboard: this.leaderboard });
    }

    if (url.pathname === '/internal/score' && request.method === 'POST') {
      const body = (await request.json()) as Omit<LeaderboardEntry, 'updatedAt'>;
      const leaderboard = await this.upsertLeaderboard(body);
      this.broadcast({ type: 'leaderboard', leaderboard });
      return Response.json({ ok: true, leaderboard });
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    await this.ensureInitialized();
    if (Date.now() >= this.hotspot.expiresAt) {
      await this.rotateHotspots(true);
    }

    if (typeof rawMessage !== 'string') return;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(rawMessage) as ClientMessage;
    } catch {
      return;
    }

    const att = this.readAttachment(ws);
    if (!att) return;

    if (msg.type === 'join') {
      const cleanName = sanitizeName(msg.name || att.name);
      const updatedAtt: SocketAttachment = {
        ...att,
        name: cleanName,
        gearId: msg.gearId,
        neighborhood: msg.neighborhood,
      };
      ws.serializeAttachment(updatedAtt);

      const player: RemotePlayer = {
        id: att.playerId,
        name: cleanName,
        gearId: msg.gearId,
        lng: msg.lng,
        lat: msg.lat,
        heading: msg.heading,
        speed: 0,
        score: 0,
        angryStars: 0,
        statusText: 'Out for a stroll',
        inVenueId: null,
        neighborhood: msg.neighborhood,
        lastSeen: Date.now(),
      };
      this.players.set(att.playerId, player);

      const joinEvt = makeEvent('join', `${cleanName} rolled into Brooklyn!`);
      this.pushFeed(joinEvt);
      this.broadcast({ type: 'event', event: joinEvt });
      this.broadcast({
        type: 'snapshot',
        players: Array.from(this.players.values()),
        serverTime: Date.now(),
      });
      return;
    }

    if (msg.type === 'state') {
      const existing = this.players.get(att.playerId);
      const player: RemotePlayer = {
        id: att.playerId,
        name: att.name,
        gearId: msg.gearId,
        lng: msg.lng,
        lat: msg.lat,
        heading: msg.heading,
        speed: msg.speed,
        score: Math.max(0, Math.round(msg.score)),
        angryStars: Math.max(0, Math.min(4, Math.round(msg.angryStars))),
        statusText: String(msg.statusText || '').slice(0, 32),
        inVenueId: msg.inVenueId,
        neighborhood: msg.neighborhood,
        lastSeen: Date.now(),
      };
      this.players.set(att.playerId, player);

      if (att.gearId !== msg.gearId || att.neighborhood !== msg.neighborhood) {
        ws.serializeAttachment({
          ...att,
          gearId: msg.gearId,
          neighborhood: msg.neighborhood,
        });
      }

      // Check Playdate Bonus if sharing a venue (or within 70m) with another online parent
      const venueChanged = existing?.inVenueId !== msg.inVenueId;
      if (msg.inVenueId && venueChanged) {
        this.checkPlaydateBonus(player, msg.inVenueId);
      }

      const now = Date.now();
      if (venueChanged || now - this.lastBroadcastAt >= 75) {
        this.lastBroadcastAt = now;
        this.pruneStalePlayers();
        this.broadcast({
          type: 'snapshot',
          players: Array.from(this.players.values()),
          serverTime: now,
        });
      }
      return;
    }

    if (msg.type === 'action_event') {
      const text = String(msg.text || '').trim().slice(0, 110);
      if (!text) return;
      const evt = makeEvent(msg.kind, text);
      this.pushFeed(evt);
      this.broadcast({ type: 'event', event: evt });

      const actor = this.players.get(att.playerId);
      if (actor && msg.venueId) {
        this.checkPlaydateBonus(actor, msg.venueId);
      }
      return;
    }

    if (msg.type === 'score_submit') {
      const leaderboard = await this.upsertLeaderboard({
        ...msg.entry,
        name: att.name,
      });
      this.broadcast({ type: 'leaderboard', leaderboard });
    }
  }

  private checkPlaydateBonus(actor: RemotePlayer, venueId: string): void {
    const venue = VENUE_BY_ID[venueId];
    if (!venue) return;
    const now = Date.now();

    for (const other of this.players.values()) {
      if (other.id === actor.id) continue;
      if (now - other.lastSeen > PLAYER_STALE_MS) continue;
      const atOrNearVenue =
        other.inVenueId === venueId ||
        distanceMeters(other.lng, other.lat, venue.lng, venue.lat) < PLAYDATE_RADIUS_METERS;
      if (!atOrNearVenue) continue;

      const pairKey = [actor.id, other.id].sort().join(':') + `:${venueId}`;
      const last = this.playdateCooldowns.get(pairKey) ?? 0;
      if (now - last < PLAYDATE_COOLDOWN_MS) continue;

      this.playdateCooldowns.set(pairKey, now);

      this.sendToPlayer(actor.id, {
        type: 'playdate_bonus',
        partnerName: other.name,
        venueId,
        bonus: PLAYDATE_BONUS,
      });
      this.sendToPlayer(other.id, {
        type: 'playdate_bonus',
        partnerName: actor.name,
        venueId,
        bonus: PLAYDATE_BONUS,
      });

      const evt = makeEvent(
        'playdate',
        `PLAYDATE: ${actor.name} & ${other.name} met at ${venue.name} (+${PLAYDATE_BONUS})!`,
      );
      this.pushFeed(evt);
      this.broadcast({ type: 'event', event: evt });
      break;
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = this.readAttachment(ws);
    if (att) {
      this.players.delete(att.playerId);
      this.broadcast({
        type: 'snapshot',
        players: Array.from(this.players.values()),
        serverTime: Date.now(),
      });
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}

import type {
  ClientMessage,
  FeedEvent,
  GearId,
  HotspotState,
  LeaderboardEntry,
  NeighborhoodId,
  PlayerStatePayload,
  RemotePlayer,
  ServerMessage,
} from '../../shared/types';

export interface MultiplayerCallbacks {
  onStatus: (connected: boolean) => void;
  onWelcome: (
    playerId: string,
    players: RemotePlayer[],
    hotspot: HotspotState,
    leaderboard: LeaderboardEntry[],
    feed: FeedEvent[],
    hotspots?: Record<NeighborhoodId, HotspotState>,
  ) => void;
  onSnapshot: (players: RemotePlayer[]) => void;
  onEvent: (event: FeedEvent) => void;
  onHotspot: (
    hotspot: HotspotState,
    venueName: string,
    hotspots?: Record<NeighborhoodId, HotspotState>,
  ) => void;
  onLeaderboard: (leaderboard: LeaderboardEntry[]) => void;
  onPlaydateBonus: (partnerName: string, venueId: string, bonus: number) => void;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private retryDelay = 1200;
  private closedByClient = false;
  private lastSendAt = 0;

  private room = 'brooklyn-main';
  private name = 'Brooklyn_Parent';
  private gearId: GearId = 'uppababy';
  private neighborhood: NeighborhoodId = 'brooklyn-heights';
  private startCoords: { lng: number; lat: number; heading: number } = {
    lng: -73.9936,
    lat: 40.6958,
    heading: 0,
  };

  constructor(private readonly callbacks: MultiplayerCallbacks) {}

  public connect(
    name: string,
    gearId: GearId,
    neighborhood: NeighborhoodId,
    lng: number,
    lat: number,
    heading: number,
  ): void {
    this.disconnect();
    this.closedByClient = false;
    this.name = name;
    this.gearId = gearId;
    this.neighborhood = neighborhood;
    this.startCoords = { lng, lat, heading };
    this.openSocket();
  }

  private openSocket(): void {
    if (this.closedByClient) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      room: this.room,
      name: this.name,
      gear: this.gearId,
      neighborhood: this.neighborhood,
    });
    const url = `${proto}//${window.location.host}/api/ws?${params.toString()}`;

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.addEventListener('open', () => {
        if (this.ws !== ws) return;
        this.retryDelay = 1200;
        this.callbacks.onStatus(true);
        this.send({
          type: 'join',
          name: this.name,
          gearId: this.gearId,
          neighborhood: this.neighborhood,
          lng: this.startCoords.lng,
          lat: this.startCoords.lat,
          heading: this.startCoords.heading,
        });
      });

      ws.addEventListener('message', (evt) => {
        if (this.ws !== ws) return;
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(evt.data)) as ServerMessage;
        } catch {
          return;
        }
        switch (msg.type) {
          case 'welcome':
            this.callbacks.onWelcome(
              msg.playerId,
              msg.players,
              msg.hotspot,
              msg.leaderboard,
              msg.feed,
              msg.hotspots,
            );
            break;
          case 'snapshot':
            this.callbacks.onSnapshot(msg.players);
            break;
          case 'event':
            this.callbacks.onEvent(msg.event);
            break;
          case 'hotspot':
            this.callbacks.onHotspot(msg.hotspot, msg.venueName, msg.hotspots);
            break;
          case 'leaderboard':
            this.callbacks.onLeaderboard(msg.leaderboard);
            break;
          case 'playdate_bonus':
            this.callbacks.onPlaydateBonus(msg.partnerName, msg.venueId, msg.bonus);
            break;
        }
      });

      ws.addEventListener('close', () => {
        if (this.ws !== ws) return;
        this.callbacks.onStatus(false);
        this.ws = null;
        this.scheduleReconnect();
      });

      ws.addEventListener('error', () => {
        if (this.ws !== ws) return;
        this.callbacks.onStatus(false);
      });
    } catch {
      this.callbacks.onStatus(false);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.closedByClient || this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.retryDelay = Math.min(8000, this.retryDelay * 1.5);
      this.openSocket();
    }, this.retryDelay);
  }

  private send(msg: ClientMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      // Ignore send races
    }
  }

  public sendState(payload: PlayerStatePayload, moving: boolean, force = false): void {
    const now = performance.now();
    const minInterval = moving ? 85 : 500;
    if (!force && now - this.lastSendAt < minInterval) return;
    this.lastSendAt = now;
    this.startCoords = { lng: payload.lng, lat: payload.lat, heading: payload.heading };
    this.gearId = payload.gearId;
    this.neighborhood = payload.neighborhood;
    this.send({ type: 'state', ...payload });
  }

  public sendActionEvent(
    kind: FeedEvent['kind'],
    text: string,
    venueId?: string | null,
  ): void {
    this.send({ type: 'action_event', kind, text, venueId });
  }

  public submitScore(entry: Omit<LeaderboardEntry, 'updatedAt'>): void {
    this.send({ type: 'score_submit', entry });
  }

  public async submitScoreAndFetchLeaderboard(
    entry: Omit<LeaderboardEntry, 'updatedAt'>,
  ): Promise<LeaderboardEntry[] | null> {
    try {
      const res = await fetch(`/api/score?room=${encodeURIComponent(this.room)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { leaderboard?: LeaderboardEntry[] };
      return data.leaderboard ?? null;
    } catch {
      return null;
    }
  }

  public async fetchLeaderboard(): Promise<LeaderboardEntry[] | null> {
    try {
      const res = await fetch(`/api/leaderboard?room=${encodeURIComponent(this.room)}`);
      if (!res.ok) return null;
      const data = (await res.json()) as { leaderboard: LeaderboardEntry[] };
      return data.leaderboard ?? null;
    } catch {
      return null;
    }
  }

  public disconnect(): void {
    this.closedByClient = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}

import './style.css';
import type { NeighborhoodId } from '../shared/types';
import { GameEngine } from './game/gameEngine';
import { ReplayViewer } from './replay/replayViewer';
import { HudController } from './ui/hudController';

const mapContainer = document.getElementById('map-container') as HTMLElement;
const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const radarCanvas = document.getElementById('radar-canvas') as HTMLCanvasElement;
const splashScreen = document.getElementById('splash-screen') as HTMLElement | null;
const hudRoot = document.getElementById('hud-root') as HTMLElement | null;

let engine: GameEngine | null = null;
let viewer: ReplayViewer | null = null;
let latestHotSpotVenueId = 'wb-devocion';
let latestAngryStars = 0;
let latestNearbyRemote: string | null = null;

function ensureEngine(neighborhood: NeighborhoodId): GameEngine {
  if (!engine) {
    engine = new GameEngine(mapContainer, gameCanvas, radarCanvas, neighborhood, {
      onHudUpdate: (snap) => {
        latestHotSpotVenueId = snap.hotSpot.venueId;
        latestAngryStars = snap.angryStars;
        latestNearbyRemote = snap.nearbyRemoteAtVenue;
        hud.updateHud(snap);
      },
      onFeedEvent: (evt) => hud.addFeedEvent(evt),
      onToast: (text, tone) => hud.showToast(text, tone),
      onBanner: (title, sub, kind) => hud.showBanner(title, sub, kind),
      onOpenVenue: (venue) =>
        hud.openVenueModal(venue, latestHotSpotVenueId, latestAngryStars, latestNearbyRemote),
      onCloseModals: () => hud.closeModals(),
      onLeaderboard: (entries) => hud.renderLeaderboard(entries),
      onGameOver: (summary) => hud.showGameOver(summary),
    });
    hud.attachEngine(engine);
  }
  return engine;
}

const hud = new HudController((name, neighborhood, gearId) => {
  if (viewer) {
    viewer.destroy();
    viewer = null;
  }
  const eng = ensureEngine(neighborhood);
  eng.start(name, neighborhood, gearId);
});

function openReplayViewer(opts?: {
  trackId?: string | null;
  startMs?: number;
  autoplay?: boolean;
  speed?: number;
}): void {
  if (viewer) return;
  splashScreen?.classList.add('hidden');
  hudRoot?.classList.add('hidden');

  viewer = new ReplayViewer({
    initialTrackId: opts?.trackId ?? null,
    initialStartMs: opts?.startMs,
    initialAutoplay: opts?.autoplay,
    initialSpeed: opts?.speed,
    ensureEngine,
    onExit: () => {
      viewer = null;
      splashScreen?.classList.remove('hidden');
      if (window.location.pathname === '/replay') {
        window.history.replaceState({}, '', '/');
      }
    },
  });
}

document.getElementById('open-replay-btn')?.addEventListener('click', () => {
  openReplayViewer();
});

// Auto-launch minimal Replay Viewer for /replay, ?view=replay, or ?track=<id>
const params = new URLSearchParams(window.location.search);
const trackParam = params.get('track');

if (window.location.pathname === '/replay' || params.get('view') === 'replay' || trackParam) {
  const startMs = Number(params.get('t') || '0');
  const speed = Number(params.get('speed') || '1');
  const autoplay = params.get('autoplay') !== '0';
  openReplayViewer({
    trackId: trackParam,
    startMs: Number.isFinite(startMs) ? startMs : 0,
    autoplay,
    speed: Number.isFinite(speed) && speed > 0 ? speed : 1,
  });
}

if (mapContainer && gameCanvas && radarCanvas) {
  window.addEventListener('beforeunload', () => {
    viewer?.destroy();
    engine?.destroy();
  });
}
